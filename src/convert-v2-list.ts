/**
 * 端点：`/api/v2/projects` —— v2 鸣算屋的工坊「工程广场」列表。
 *
 * 上游：`GET /v2/api/library/catalog.json`（静态目录，~390KB）。
 * 目录里每个 scheme 可能有多档 tier，这里把**每档 tier 展开成一张卡**（与工坊列表口径一致），
 * 因为每档的队伍 / 总伤 / 轴长都不同，下载时也要按 tier key 定位工程文件。
 */

import {
    V2_CATALOG_CACHE_SECONDS,
    fetchV2Catalog,
} from "./wuwacalc-v2.ts"
import { json } from "./http.ts"
import type {
    CoconutProject,
    CoconutProjectListResponse,
    CoconutTeamPreviewSlot,
} from "./types.ts"
import type {
    WuwaV2Catalog,
    WuwaV2CatalogScheme,
    WuwaV2CatalogTier,
} from "./wuwacalc-v2-types.ts"
import { optionalString, toInt } from "./utils.ts"

/** 编码 tier 到下载链接用的 key：`{code}__{tier}` */
export const v2TierKey = (code: string, tierKey: string): string => {
    const tier = tierKey.includes("/") ? tierKey.split("/").slice(1).join("/") : tierKey
    return `${code}__${tier || "base"}`
}

/** 从 `MC-XXXX/base` 这样的 key 里取纯 tier 段 */
const tierSegment = (key: string): string =>
    key.includes("/") ? key.slice(key.indexOf("/") + 1) : "base"

/** v2 列表面试：主档优先，其次按 total 降序 */
const tierOrder = (tier: WuwaV2CatalogTier): number =>
    tier.key?.endsWith("/base") ? 0 : 1

const toIso = (value: unknown): string => {
    if (typeof value === "string" && value) {
        const date = new Date(value)
        if (!Number.isNaN(date.getTime())) return date.toISOString()
        return value
    }
    return new Date(0).toISOString()
}

/** 单个 tier → 工坊列表卡片 */
export const convertV2TierToProject = (
    scheme: WuwaV2CatalogScheme,
    tier: WuwaV2CatalogTier,
): CoconutProject => {
    const code = optionalString(scheme.code) ?? ""
    const tierKey = optionalString(tier.key) ?? `${code}/base`
    const names = (tier.team ?? [])
        .map((member) => optionalString(member?.name))
        .filter((name): name is string => !!name)

    const slots: CoconutTeamPreviewSlot[] = (tier.team ?? []).map((member) => ({
        character: optionalString(member?.name) ?? null,
        weapon: optionalString(member?.weapon) ?? null,
        triggerSets: [],
        echoes: [],
        chain: Math.max(0, toInt(member?.chain, 0)),
        refinement: Math.max(0, toInt(member?.refinement, 0)),
    }))

    return {
        // id 用 code__tier 保证多档卡的 id 唯一
        id: v2TierKey(code, tierKey),
        code: v2TierKey(code, tierKey),
        title: optionalString(tier.title) || optionalString(scheme.title) || "（未命名方案）",
        // v2 作者标注前缀，由前端/列表两者都可见（列表侧是 v2@，报告侧另加）
        authorName: "v2@" + (optionalString(scheme.author) || "匿名"),
        tags: [
            optionalString(scheme.ranking?.axisKind) === "global" ? "全局轴" :
                optionalString(scheme.ranking?.axisKind) === "loop" ? "循环轴" : "",
            optionalString(tier.ranking?.entryType) || "",
        ].filter(Boolean),
        gameVersion: null,
        teamPreview: {
            names,
            slots,
            locked: { team: true, config: true, timeline: true, calculation: true },
            version: null,
        },
        downloads: 0,
        createdAt: toIso(scheme.ranking?.sourceUpdatedAt),
    }
}

/** catalog → 工坊列表响应体 */
export const convertV2CatalogToProjectList = (
    catalog: WuwaV2Catalog | null | undefined,
    options: { page?: number; perPage?: number } = {},
): CoconutProjectListResponse => {
    const schemes = Array.isArray(catalog?.schemes) ? catalog!.schemes! : []
    // 展开所有 tier，主档在前
    const all: { scheme: WuwaV2CatalogScheme; tier: WuwaV2CatalogTier }[] = []
    for (const scheme of schemes) {
        const tiers = [...(scheme.tiers ?? [])].sort((a, b) => {
            const d = tierOrder(a) - tierOrder(b)
            return d !== 0 ? d : (toInt(b.total, 0) - toInt(a.total, 0))
        })
        for (const tier of tiers) all.push({ scheme, tier })
    }

    const page = Math.max(1, options.page ?? 1)
    const perPage = Math.max(1, options.perPage ?? 12)
    const start = (page - 1) * perPage
    const projects = all.slice(start, start + perPage)
        .map(({ scheme, tier }) => convertV2TierToProject(scheme, tier))

    return { projects, total: all.length, page, perPage }
}

/** 把搜索串归一化为 v2 分页参数 */
export const v2ListParams = (params: URLSearchParams) => ({
    page: Math.max(1, toInt(params.get("page"), 1)),
    perPage: Math.min(50, Math.max(1, toInt(params.get("perPage"), 12))),
    q: (optionalString(params.get("q")) ?? "").trim().toLowerCase(),
})

/** 按关键词过滤 catalog（标题 / 作者 / 角色名） */
export const filterV2Catalog = (
    catalog: { schemes?: WuwaV2CatalogScheme[] } | null,
    q: string,
): { schemes?: WuwaV2CatalogScheme[] } => {
    if (!q || !catalog) return catalog ?? { schemes: [] }
    return {
        schemes: (catalog.schemes ?? []).filter((scheme) => {
            const haystack = [
                scheme.title,
                scheme.author,
                scheme.code,
                ...(scheme.tiers ?? []).flatMap((tier) => [
                    tier.title ?? "",
                    ...(tier.team ?? []).map((member) => member.name ?? ""),
                ]),
            ].join(" ").toLowerCase()
            return haystack.includes(q)
        }),
    }
}

/** 端点：拉 v2 目录 → 转成工坊列表口径 */
export const handleV2ListProjects = async (
    url: URL,
    env: import("./http.ts").Bindings,
): Promise<Response> => {
    const { page, perPage, q } = v2ListParams(url.searchParams)
    const upstream = await fetchV2Catalog(env)
    if (!upstream.ok) return upstream.response
    const filtered = filterV2Catalog(upstream.data, q)
    const body = convertV2CatalogToProjectList(filtered, { page, perPage })
    return json(body, 200, {
        "cache-control": `public, max-age=${V2_CATALOG_CACHE_SECONDS}`,
    })
}

export { tierSegment }
