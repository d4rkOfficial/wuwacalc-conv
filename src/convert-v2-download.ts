/**
 * 端点：`GET /share/{code}/download` 中的 v2 分支 —— v2 鸣算屋工程下载并导入。
 *
 * 契约与 v1 相同（见 wuwa-afyg-share docs/api.md 最小集）：返回椰果工程 JSON 附件，
 * 工具箱 `parseProjectFile()` 可直接导入。数据来自 v2 官方 `project.json`（天然总伤一致），
 * 本层做「格式适配 + 伤害类型回填」增强：伤害块改挂无键位操作块、参考线只留时长
 * （见 convert-v2-project.ts）。
 *
 * **一个方案 = 一个工程**：分享码只带 `v2-{方案码}`，不含 tier。同一方案的多档
 * 配置合成为一个工程，下载时按主档（base 优先，否则第一档）定位官方 project.json。
 */

import { decodeShareCode } from "./share-code.ts"
import { fetchAndConvertV2 } from "./convert-v2-project.ts"
import { comparisonPointsOfTiers } from "./convert-project/comparison.ts"
import { fetchV2Catalog } from "./wuwacalc-v2.ts"
import { resolveV2Scheme } from "./convert-v2-list.ts"
import { V2_PROJECT_CACHE_SECONDS } from "./wuwacalc-v2.ts"
import { errorResponse, json } from "./http.ts"
import type { Bindings } from "./http.ts"
import { projectCache } from "./project-cache.ts"

/** v2 方案码白名单：防越界，形如 `MC-XXXXXX` */
const V2_CODE_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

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

/**
 * 端点实现。入参是**已剥离 `v2-` 前缀**的方案码。
 */
export const handleV2DownloadProject = async (
    code: string,
    env: Bindings,
    baseUrl: string,
): Promise<Response> => {
    const decoded = decodeShareCode(code)
    const raw = decoded.raw
    if (!V2_CODE_PATTERN.test(raw)) {
        return errorResponse(400, "v2 分享码格式不合法")
    }

    const cache = projectCache()
    const cacheKey = "v2:" + raw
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

    const catalogRes = await fetchV2Catalog(env)
    if (!catalogRes.ok) return catalogRes.response
    const resolved = resolveV2Scheme(catalogRes.data, raw)
    if (!resolved) return errorResponse(404, "v2 方案不存在")
    // 方案在目录里有多档链/精炼时，一并带进工程的链/阶对比
    const scheme = (catalogRes.data.schemes ?? []).find((item) =>
        item.code === raw
    )
    const comparison = comparisonPointsOfTiers(scheme?.tiers)

    const result = await fetchAndConvertV2(
        { code: resolved.code, tier: resolved.tier },
        env,
        resolved.title,
        { comparison },
    )
    if (!result.ok) return result.response

    await cache.put(cacheKey, baseUrl, {
        file: result.file,
        title: result.title,
        convertedAt: Date.now(),
    })
    return attachmentResponse(result.file, result.title, {
        "x-project-cache": cached ? "refresh" : "miss",
        "x-wuwacalc-version": "v2",
    })
}
