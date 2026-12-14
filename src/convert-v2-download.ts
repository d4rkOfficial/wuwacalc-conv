/**
 * 端点：`GET /share/v2/{code}__{tier}/download` —— v2 鸣算屋工程下载并导入。
 *
 * 契约与 v1 的 `/share/{code}/download` 相同：返回椰果工程 JSON 附件，工具箱
 * `parseProjectFile()` 可直接导入。数据来自 v2 官方 `project.json`（天然总伤一致），
 * 本层做「格式适配 + 时序排轴转操作块」增强（见 convert-v2-project.ts）。
 */

import { fetchAndConvertV2 } from "./convert-v2-project.ts"
import { fetchV2Catalog } from "./wuwacalc-v2.ts"
import { v2TierKey } from "./convert-v2-list.ts"
import type { WuwaV2Catalog } from "./wuwacalc-v2-types.ts"
import { V2_PROJECT_CACHE_SECONDS } from "./wuwacalc-v2.ts"
import { errorResponse, json } from "./http.ts"
import type { Bindings } from "./http.ts"
import { projectCache } from "./project-cache.ts"

/** v2 下载路由：`/share/v2/{code}__{tier}/download`，tier 省略时按 base */
export const V2_SHARE_DOWNLOAD_PATTERN = /^\/share\/v2\/([^/]+)\/download$/

/** 分享 key 白名单（防越界），形如 `MC-XXXXXX__base` */
const V2_TIER_KEY_PATTERN = /^[A-Za-z0-9_-]{1,64}(?:__[A-Za-z0-9_-]{1,64})?$/

/** 解析 key → { code, tier } */
export const parseV2TierKey = (key: string): { code: string; tier: string } => {
    const at = key.indexOf("__")
    return at >= 0
        ? { code: key.slice(0, at), tier: key.slice(at + 2) }
        : { code: key, tier: "base" }
}

/** 从 catalog 里反查标题（用于文件名与报告） */
const findTitle = (catalog: WuwaV2Catalog, code: string, tier: string): string => {
    for (const scheme of catalog.schemes ?? []) {
        if (scheme.code !== code) continue
        const key = `${code}/${tier || "base"}`
        const found = (scheme.tiers ?? []).find((t) => t.key === key)
        return found?.title || scheme.title || code
    }
    return code
}

const encodeFilenameValue = (value: string): string =>
    encodeURIComponent(value).replace(
        /['()*]/g,
        (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
    )

const attachmentResponse = (
    body: unknown,
    title: string,
    extra: Record<string, string> = {},
) => json(body, 200, {
    "content-disposition":
        `attachment; filename="project.json"; filename*=UTF-8''${
            encodeFilenameValue((title || "project").slice(0, 80) + ".json")
        }`,
    "cache-control": "no-store",
    ...extra,
})

/** 端点实现 */
export const handleV2DownloadProject = async (
    key: string,
    env: Bindings,
    baseUrl: string,
): Promise<Response> => {
    if (!V2_TIER_KEY_PATTERN.test(key)) {
        return errorResponse(400, "v2 分享码格式不合法")
    }
    const ref = parseV2TierKey(key)
    const cache = projectCache()
    const cacheKey = "v2:" + key
    const cached = await cache.get(cacheKey, baseUrl)
    if (
        cached && !cached.degraded &&
        Date.now() - cached.convertedAt < V2_PROJECT_CACHE_SECONDS * 1000
    ) {
        return attachmentResponse(cached.file, cached.title, {
            "x-project-cache": "hit",
            "x-wuwacalc-version": "v2",
        })
    }

    // 目录拿到标题即可（失败不影响工程本身）
    const catalogRes = await fetchV2Catalog(env)
    const title = catalogRes.ok
        ? findTitle(catalogRes.data, ref.code, ref.tier)
        : ref.code

    const result = await fetchAndConvertV2(ref, env, title)
    if (!result.ok) return result.response

    await cache.put(cacheKey, baseUrl, {
        file: result.file,
        title: result.title,
        convertedAt: Date.now(),
    })
    return attachmentResponse(result.file, result.title, {
        "x-project-cache": cached ? "refresh" : "miss",
        "x-wuwacalc-version": "v2",
        "x-v2-op-blocks": String(result.stats.opBlocks),
    })
}

export { v2TierKey }
