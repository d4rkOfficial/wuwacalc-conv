/**
 * 端点：`GET /api/public/projects` —— 工坊「工程广场」列表（**聚合 v1 + v2**）。
 *
 * 上游：
 * - v1：`GET /api/public-schemes?page&pageSize&sort&q…`
 * - v2：`GET /v2/api/library/catalog.json`（静态目录，每个方案合成一个工程）
 *
 * 两个来源各自转成工坊列表口径后合并成一条列表，统一分页返回。
 * 客户端只认这一个端点。单侧上游失败不影响另一侧。
 *
 * ## 字段对齐说明
 *
 * 下游（椰果工具箱 / 工坊）实际消费的列表字段只有：
 * `id` `code` `title` `authorName` `tags` `gameVersion` `downloads` `teamPreview.names` `createdAt`。
 * 其中 `teamPreview.names` 是社区工程卡片渲染角色角标与头像的唯一来源。
 *
 * `teamPreview.slots` 是工坊列表响应里的附加预览，两侧口径如下：
 *
 * | 字段 | 列表接口可得性 |
 * | --- | --- |
 * | `character` | ✅ `summary.memberNames` |
 * | `chain` / `refinement` | ✅ `summary.configVariants` 里的**全队 0+1** 变体优先，没有该档时用 `summary.memberConfigs`（`"3+1"`） |
 * | `weapon` | ⚠️ 仅 `summary.members[].weaponName`（服务端重算过轴伤的条目才有）；其余条目只有 `memberWeaponIds` 纯 ID |
 * | `echoes` | ❌ 列表接口完全没有，需方案详情接口 `payload.data.members[].echoConfig.slots[].name` |
 * | `triggerSets` | ❌ 同上，需 `echoConfig.setLoadout[].setId` 再配合套装 ID→名称表 |
 */

import { errorResponse, fetchUpstream, json, LIST_TIMEOUT_MS } from "./http.ts"
import type { Bindings } from "./http.ts"
import {
    convertV2CatalogToProjectList,
    filterV2Catalog,
} from "./convert-v2-list.ts"
import { fetchV2Catalog } from "./wuwacalc-v2.ts"
import type { CoconutProject } from "./types.ts"
import type {
    CoconutProjectListResponse,
    CoconutTeamPreviewSlot,
    WuwaCalcListQuery,
    WuwaCalcSchemeListItem,
    WuwaCalcSchemeListResponse,
    WuwaCalcSchemeSummary,
} from "./types.ts"
import { clamp, optionalString, toInt } from "./utils.ts"

// ── 常量 ──────────────────────────────────────────────────────────────────────

/** 工坊列表默认每页条数（工具箱前端固定 12） */
export const COCONUT_LIST_DEFAULT_PER_PAGE = 12
/** 工坊列表每页条数上限（工坊服务端实测超过 50 也只返回 50） */
export const COCONUT_LIST_MAX_PER_PAGE = 50
/** 鸣算屋列表 `pageSize` 上限：实测 30 可用、31 起返回 400「无效页码」 */
export const WUWACALC_LIST_MAX_PAGE_SIZE = 30

/** 列表结果的浏览器/CDN 缓存时长（秒），与工坊前端 30s 缓存对齐 */
const LIST_CACHE_SECONDS = 30

/** 工坊排序 → 鸣算屋排序（`heat`/`hot` 无对应口径，取 DPS 降序近似） */
const SORT_MAP: Record<string, "time" | "dps" | "total"> = {
    newest: "time",
    time: "time",
    hot: "dps",
    heat: "dps",
    dps: "dps",
    total: "total",
}

/** 仅鸣算屋支持的筛选条件，原样透传（工坊自身参数不在此列） */
const PASS_THROUGH_KEYS = [
    "zone",
    "kind",
    "characters",
    "difficulty",
    "performance",
    "configs",
    "configAll",
    "match",
] as const

// ── 查询串转换 ────────────────────────────────────────────────────────────────

/**
 * 把工坊 `/api/public/projects` 的查询串归一化为鸣算屋 `/api/public-schemes` 的查询串。
 *
 * - `perPage` 夹在 `1..50`，再按上游上限换算成 `pageSize`；
 * - `sort`：`newest`→`time`、`hot`/`heat`→`dps`，其余回落 `time`；
 * - `excludeAnon` 在本上游没有对应概念，直接忽略。
 */
export const buildWuwaCalcListQuery = (
    params: URLSearchParams,
): WuwaCalcListQuery => {
    const page = Math.max(1, toInt(params.get("page"), 1))
    const perPage = clamp(
        toInt(params.get("perPage"), COCONUT_LIST_DEFAULT_PER_PAGE),
        1,
        COCONUT_LIST_MAX_PER_PAGE,
    )
    const pageSize = Math.min(perPage, WUWACALC_LIST_MAX_PAGE_SIZE)

    const search = new URLSearchParams()
    search.set("page", String(page))
    search.set("pageSize", String(pageSize))
    search.set(
        "sort",
        SORT_MAP[optionalString(params.get("sort"))?.toLowerCase() ?? ""] ??
            "time",
    )

    const q = optionalString(params.get("q"))
    if (q) search.set("q", q)
    for (const key of PASS_THROUGH_KEYS) {
        const value = optionalString(params.get(key))
        if (value) search.set(key, value)
    }

    return { page, perPage, pageSize, search }
}

// ── 响应体转换 ────────────────────────────────────────────────────────────────

/** 解析 `3+1` 形式的站位配置（共鸣链 + 武器精炼），无法解析时归零 */
const parseMemberConfig = (
    raw: unknown,
): { chain: number; refinement: number } => {
    const matched = /^(\d+)\s*\+\s*(\d+)$/.exec(String(raw ?? "").trim())
    if (!matched) return { chain: 0, refinement: 0 }
    return { chain: Number(matched[1]), refinement: Number(matched[2]) }
}

/** 该档配置是否「全队 0+1」（0 共鸣链 + 1 武器精炼） */
const isAllZeroOne = (configs: readonly string[]): boolean => {
    if (!configs.length) return false
    return configs.every((raw) => {
        const { chain, refinement } = parseMemberConfig(raw)
        return chain === 0 && refinement === 1
    })
}

/** 列表卡片要展示的配置档位（连同该档的统计值） */
export interface ListConfigVariant {
    /** 各站位的 `链+精炼`，与 `memberNames` 同序 */
    memberConfigs: string[]
    /** 该档的队伍 DPS；没有变体数据时回退 `summary` */
    teamDps: number
    /** 该档的全队总伤；没有变体数据时回退 `summary` */
    teamTotal: number
    /** 该档的轴长（秒）；没有变体数据时回退 `summary` */
    axisDuration: number
    /** 是否命中了「全队 0+1」变体 */
    allZeroOne: boolean
}

/**
 * 列表卡片用哪一档配置。
 *
 * 上游把同一方案的多档配置放在 `summary.configVariants[]`（如 `6+5 · 6+5 · 6+5`
 * 与 `0+1 · 0+1 · 0+1`），主配置 `summary.memberConfigs` 往往是最高的那一档。
 * 列表卡片默认展示**全队 0+1** 那一档（存在时）—— 它是社区里对照成本最低的档位，
 * 与上游列表「全部专区」默认取最低总伤变体的口径一致；没有这一档才回退主配置。
 *
 * 统计值（DPS / 总伤 / 轴长）也一起取该变体的：否则卡片会显示 `0+1` 的配置
 * 却挂着主配置 `6+5` 的伤害数字，自相矛盾。
 */
export const pickListConfigVariant = (
    summary: WuwaCalcSchemeSummary,
    count: number,
): ListConfigVariant => {
    const zeroOne = (summary.configVariants ?? []).find((variant) => {
        const configs = variant?.memberConfigs
        return Array.isArray(configs) && configs.length === count &&
            isAllZeroOne(configs)
    })
    const number = (value: unknown): number => {
        const n = Number(value)
        return Number.isFinite(n) && n > 0 ? n : 0
    }
    return {
        memberConfigs: zeroOne?.memberConfigs ?? summary.memberConfigs ?? [],
        teamDps: number(zeroOne?.teamDps) || number(summary.teamDps),
        teamTotal: number(zeroOne?.teamTotal) || number(summary.teamTotal),
        axisDuration: number(zeroOne?.axisDuration) ||
            number(summary.axisDuration),
        allZeroOne: zeroOne !== undefined,
    }
}

/** 上游时间统一成 ISO 字符串；缺失或非法时回落到纪元起点（下游要求必填字符串） */
const toIsoString = (value: unknown): string => {
    if (typeof value === "string" && value) {
        const date = new Date(value)
        if (!Number.isNaN(date.getTime())) return date.toISOString()
        return value
    }
    return new Date(0).toISOString()
}

/** 工坊列表预览里每个站位固定 3 个声骸槽（与工坊响应一致） */
const buildEmptyEchoSlots = () =>
    Array.from({ length: 3 }, () => ({ name: null, cost: 0 }))

/**
 * 构造 `teamPreview.slots`。
 *
 * 三路取数：
 * - `character` 来自 `memberNames`；`chain` / `refinement` 优先取
 *   `configVariants` 里「全队 0+1」那一档（见 {@link pickListConfigVariant}），
 *   没有该档时用 `memberConfigs`，**所有**条目都有；
 * - `weapon` 只有服务端重算过轴伤的条目才有（`summary.members[].weaponName`），
 *   其余条目列表接口只给 `memberWeaponIds`（纯 ID），没有 ID→名称映射，只能置空；
 * - 声骸名与套装名**列表接口完全没有**（`members[]` 里也没有），只有方案详情接口的
 *   `payload.data.members[].echoConfig` 才有，故保持空值（详见文件头说明）。
 */
const buildTeamPreviewSlots = (
    summary: WuwaCalcSchemeSummary,
): CoconutTeamPreviewSlot[] => {
    const names = summary.memberNames ?? []
    const configs = pickListConfigVariant(summary, names.length).memberConfigs

    // members 自带 index，按 index 对齐而不是数组下标
    const weaponNameByIndex = new Map<number, string>()
    for (const [position, member] of (summary.members ?? []).entries()) {
        const weaponName = optionalString(member?.weaponName)
        if (weaponName) {
            weaponNameByIndex.set(toInt(member?.index, position), weaponName)
        }
    }

    return names.map((name, index) => {
        const { chain, refinement } = parseMemberConfig(configs[index])
        return {
            character: optionalString(name) ?? null,
            weapon: weaponNameByIndex.get(index) ?? null,
            triggerSets: [],
            echoes: buildEmptyEchoSlots(),
            chain,
            refinement,
        }
    })
}

/** 转换单个方案列表项 */
export const convertWuwaCalcProjectToCoconutProject = (
    item: WuwaCalcSchemeListItem,
): CoconutProject => {
    const raw = optionalString(item.share_code) ??
        optionalString(item.shareCode) ?? ""
    const code = raw ? "v1-" + raw : ""
    const summary = item.summary ?? {}
    const names = (summary.memberNames ?? []).filter((name): name is string =>
        !!optionalString(name)
    )

    return {
        id: optionalString(item.id) ?? code,
        code,
        title: optionalString(item.title) ?? "",
        authorName: optionalString(item.profiles?.display_name) ?? "匿名",
        tags: (item.tags ?? []).filter((tag): tag is string =>
            typeof tag === "string" && !!tag.trim()
        ),
        // 鸣算屋不下发游戏版本号
        gameVersion: null,
        teamPreview: {
            names,
            slots: buildTeamPreviewSlots(summary),
            // 社区方案对导入方是只读快照，四个阶段一律锁定
            locked: {
                team: true,
                config: true,
                timeline: true,
                calculation: true,
            },
            // 工坊预览结构版本，转换产物没有对应版本号
            version: null,
        },
        downloads: Math.max(0, toInt(item.fork_count, 0)),
        createdAt: toIsoString(item.approved_at ?? item.updated_at),
    }
}

/**
 * 把鸣算屋 `/api/public-schemes` 的响应体转换成工坊 `/api/public/projects` 的响应体。
 *
 * @param body 上游响应体（`items` / `total` / `page` / `pageSize`）
 * @param options 客户端实际请求的 `page` / `perPage`；分页拼装时可能一页对应上游多页，
 *                此时用它覆盖回上游的 `page` / `pageSize`
 */
export const convertWuwaCalcProjectListToCoconutProjectList = (
    body: WuwaCalcSchemeListResponse | null | undefined,
    options: {
        page?: number
        perPage?: number
        items?: WuwaCalcSchemeListItem[]
    } = {},
): CoconutProjectListResponse => {
    const items = options.items ??
        (Array.isArray(body?.items) ? body.items! : [])
    const projects = items.map(convertWuwaCalcProjectToCoconutProject)

    return {
        projects,
        total: Math.max(0, toInt(body?.total, projects.length)),
        page: Math.max(1, options.page ?? toInt(body?.page, 1)),
        perPage: Math.max(
            1,
            options.perPage ??
                toInt(
                    body?.pageSize,
                    projects.length || COCONUT_LIST_DEFAULT_PER_PAGE,
                ),
        ),
    }
}

// ── 端点 ──────────────────────────────────────────────────────────────────────

/**
 * 拉取 v1 全量方案并转成工坊列表卡片。
 *
 * 聚合端点要跨 v1/v2 统一分页，因此这里拉全量（鸣算屋 pageSize 上限 30，
 * 逐页累加到 total），而不是只拉客户端请求的那一页。失败返回 null。
 */
const fetchAllV1Projects = async (
    env: Bindings,
    search: URLSearchParams,
): Promise<CoconutProject[] | null> => {
    const collected: WuwaCalcSchemeListItem[] = []
    let total = 0
    for (let upstreamPage = 1;; upstreamPage++) {
        const params = new URLSearchParams(search)
        params.set("page", String(upstreamPage))
        const upstream = await fetchUpstream(
            env,
            `/api/public-schemes?${params}`,
            LIST_TIMEOUT_MS,
        )
        if (!upstream.ok) return null

        let body: WuwaCalcSchemeListResponse
        try {
            body = await upstream.res.json() as WuwaCalcSchemeListResponse
        } catch {
            return null
        }
        const items = Array.isArray(body?.items) ? body.items : []
        collected.push(...items)
        if (upstreamPage === 1) total = Math.max(0, Number(body?.total) || 0)
        // 到底：这一页不足一页，或已经收满声明的总数
        if (items.length < WUWACALC_LIST_MAX_PAGE_SIZE) break
        if (total > 0 && collected.length >= total) break
        // 安全上限，避免异常 total 导致无限翻页
        if (upstreamPage >= 50) break
    }
    return collected.map(convertWuwaCalcProjectToCoconutProject)
}

/**
 * 聚合端点：并行拉 v1 方案 + v2 目录，合并成一条工坊列表后统一分页。
 *
 * - 两个来源都转成 `CoconutProject`（分享码分别带 `v1-` / `v2-` 前缀），按 code 去重；
 * - 单侧上游失败时忽略该侧、另一侧照常返回；两侧都失败才返回错误；
 * - `q` 关键词对 v1 透传给上游、对 v2 用 {@link filterV2Catalog} 过滤；
 * - 合并结果按 `createdAt` 降序（新的在前），再按客户端 `page` / `perPage` 切片。
 */
export const handleListProjects = async (
    url: URL,
    env: Bindings,
): Promise<Response> => {
    const { page, perPage, search } = buildWuwaCalcListQuery(url.searchParams)
    const q = (optionalString(url.searchParams.get("q")) ?? "").trim().toLowerCase()

    const [v1Projects, v2Upstream] = await Promise.all([
        fetchAllV1Projects(env, search),
        fetchV2Catalog(env),
    ])

    let v2Projects: CoconutProject[] = []
    if (v2Upstream.ok) {
        const filtered = q ? filterV2Catalog(v2Upstream.data, q) : v2Upstream.data
        v2Projects = convertV2CatalogToProjectList(filtered, {
            page: 1,
            perPage: Number.MAX_SAFE_INTEGER,
        }).projects
    }

    if (!v1Projects && !v2Upstream.ok) {
        return errorResponse(502, "v1 / v2 上游均不可用")
    }

    // 合并 + 按 code 去重（v1 优先）+ 新方案在前
    const seen = new Set<string>()
    const merged: CoconutProject[] = []
    for (const project of [...(v1Projects ?? []), ...v2Projects]) {
        if (seen.has(project.code)) continue
        seen.add(project.code)
        merged.push(project)
    }
    merged.sort((a, b) => b.createdAt.localeCompare(a.createdAt))

    const start = (page - 1) * perPage
    const projects = merged.slice(start, start + perPage)
    return json(
        { projects, total: merged.length, page, perPage },
        200,
        { "cache-control": `public, max-age=${LIST_CACHE_SECONDS}` },
    )
}
