/**
 * v2 鸣算屋的工坊「工程广场」列表（已并入 GET /api/public/projects）。
 *
 * 上游：`GET /v2/api/library/catalog.json`（静态目录，~390KB）。
 *
 * **一个方案 = 一个工程**：同一 scheme 的多档配置（共鸣链 / 精炼 / 武器）合成为
 * 一张卡、一个分享码 `v2-{code}`，不再逐 tier 展开。卡片数据取方案主档（base 优先，
 * 否则第一档）；下载时再按同一主档定位官方 project.json。
 */

import {
    V2_CATALOG_CACHE_SECONDS,
    fetchV2Catalog,
} from "./wuwacalc-v2.ts"
import { json } from "./http.ts"
import { encodeShareCode } from "./share-code.ts"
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

/** 从 `MC-XXXX/base` 这样的 key 里取纯 tier 段（无斜杠时原样返回） */
export const tierSegment = (key: string): string =>
    key && key.includes("/") ? key.slice(key.indexOf("/") + 1) : "base"

/**
 * 方案的合成代表档：取配置最高的档（共鸣链 + 精炼总和最大，并列时总伤高者优先）。
 *
 * 一个方案的多档配置用条件 buff 表达：高配档的 buff 带 `chain`/`refinement` 门槛，
 * 取最高档作为唯一工程即可覆盖全部档位——导入后用户调低链阶，高链 buff 自动失效。
 * 因此代表档必须是 buff 最全的那一档（通常就是满链满精）。
 */
export const primaryTierOf = (
    scheme: WuwaV2CatalogScheme,
): WuwaV2CatalogTier | undefined => {
    const tiers = scheme.tiers ?? []
    if (!tiers.length) return undefined
    const gear = (t: WuwaV2CatalogTier) =>
        (t.team ?? []).reduce(
            (sum, m) => sum + (toInt(m.chain, 0) + toInt(m.refinement, 0)),
            0,
        )
    return [...tiers].sort((a, b) => {
        const d = gear(b) - gear(a)
        return d !== 0 ? d : (toInt(b.total, 0) - toInt(a.total, 0))
    })[0]
}

/** 从 catalog 按方案码反查 → 代表档定位 { ref, tier, title }，供下载/报告共用 */
export const resolveV2Scheme = (
    catalog: WuwaV2Catalog,
    code: string,
): { code: string; tier: string; title: string; tierMeta?: WuwaV2CatalogTier } | null => {
    const scheme = (catalog.schemes ?? []).find((s) => s.code === code)
    if (!scheme) return null
    const tier = primaryTierOf(scheme)
    const tierKey = tierSegment(tier?.key ?? "")
    return {
        code,
        tier: tierKey,
        title: tier?.title || scheme.title || code,
        tierMeta: tier,
    }
}

const toIso = (value: unknown): string => {
    if (typeof value === "string" && value) {
        const date = new Date(value)
        if (!Number.isNaN(date.getTime())) return date.toISOString()
        return value
    }
    return new Date(0).toISOString()
}

/** 单个方案（取主档代表）→ 工坊列表卡片 */
export const convertV2SchemeToProject = (
    scheme: WuwaV2CatalogScheme,
): CoconutProject => {
    const code = optionalString(scheme.code) ?? ""
    const shareCode = encodeShareCode("v2", code)
    const tier = primaryTierOf(scheme)
    const names = (tier?.team ?? [])
        .map((member) => optionalString(member?.name))
        .filter((name): name is string => !!name)

    const slots: CoconutTeamPreviewSlot[] = (tier?.team ?? []).map((member) => ({
        character: optionalString(member?.name) ?? null,
        weapon: optionalString(member?.weapon) ?? null,
        triggerSets: [],
        echoes: [],
        chain: Math.max(0, toInt(member?.chain, 0)),
        refinement: Math.max(0, toInt(member?.refinement, 0)),
    }))

    return {
        id: shareCode,
        code: shareCode,
        title: optionalString(tier?.title) || optionalString(scheme.title) || "（未命名方案）",
        // v2 作者标注前缀，由前端/列表两者都可见（列表侧是 v2@，报告侧另加）
        authorName: "v2@" + (optionalString(scheme.author) || "匿名"),
        tags: [
            optionalString(scheme.ranking?.axisKind) === "global" ? "全局轴" :
                optionalString(scheme.ranking?.axisKind) === "loop" ? "循环轴" : "",
            optionalString(tier?.ranking?.entryType) || "",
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

/** catalog → 工坊列表响应体（一个 scheme 一张卡） */
export const convertV2CatalogToProjectList = (
    catalog: WuwaV2Catalog | null | undefined,
    options: { page?: number; perPage?: number } = {},
): CoconutProjectListResponse => {
    const schemes = Array.isArray(catalog?.schemes) ? catalog!.schemes! : []

    const page = Math.max(1, options.page ?? 1)
    const perPage = Math.max(1, options.perPage ?? 12)
    const start = (page - 1) * perPage
    const projects = schemes.slice(start, start + perPage)
        .map(convertV2SchemeToProject)

    return { projects, total: schemes.length, page, perPage }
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
