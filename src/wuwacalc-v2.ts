/**
 * 鸣算屋 v2 数据源：只读公开静态资源。
 *
 * | 内容 | 路径 |
 * | --- | --- |
 * | 方案目录 | `/v2/api/library/catalog.json` |
 * | 官方椰果工程 | `/v2/timeline-lab/configuration/native/library/{code}__{tier}/project.json` |
 * | 计算 seed | `/v2/timeline-lab/configuration/native/library/{code}__{tier}/inputs.json` |
 *
 * 这些都是静态 JSON（不像 v1 详情要服务端按需重算 27~66s），但仍按 v2 基址拼装，
 * 并支持 `WUWACALC_V2_BASE` 覆盖（本地联调 / 镜像）。
 */

import { errorResponse, isAbortError } from "./http.ts"
import type { Bindings } from "./http.ts"
import type {
    WuwaV2Catalog,
    WuwaV2InputsFile,
    WuwaV2ProjectFile,
    WuwaV2TierRef,
} from "./wuwacalc-v2-types.ts"

/** v2 站点基址（可用环境变量覆盖） */
export const DEFAULT_V2_BASE = "https://wuwacalc.cn"

/** v2 静态资源超时：目录 ~390KB、工程 ~74KB，很快 */
export const V2_TIMEOUT_MS = 30_000

/** 目录缓存时长（秒）：v2 目录是构建期生成的静态文件，缓存稍长无妨 */
export const V2_CATALOG_CACHE_SECONDS = 120
/** 工程缓存时长（秒） */
export const V2_PROJECT_CACHE_SECONDS = 300

const baseOf = (env: Bindings): string =>
    (env.WUWACALC_V2_BASE || DEFAULT_V2_BASE).replace(/\/+$/, "")

const fetchJson = async <T>(
    env: Bindings,
    path: string,
): Promise<{ ok: true; data: T } | { ok: false; response: Response }> => {
    let res: Response
    try {
        res = await fetch(baseOf(env) + path, {
            headers: { accept: "application/json" },
            signal: AbortSignal.timeout(V2_TIMEOUT_MS),
        })
    } catch (err) {
        const timedOut = isAbortError(err)
        return {
            ok: false,
            response: errorResponse(
                timedOut ? 504 : 502,
                timedOut ? "v2 上游请求超时" : "v2 上游访问失败",
            ),
        }
    }
    if (!res.ok) {
        return {
            ok: false,
            response: errorResponse(res.status, `v2 上游返回 ${res.status}`),
        }
    }
    try {
        return { ok: true, data: await res.json() as T }
    } catch {
        return {
            ok: false,
            response: errorResponse(502, "v2 上游返回内容不是合法 JSON"),
        }
    }
}

/** 拉 v2 方案目录 */
export const fetchV2Catalog = (env: Bindings) =>
    fetchJson<WuwaV2Catalog>(env, "/v2/api/library/catalog.json")

/** v2 官方工程路径（tier 缺省为 base） */
export const v2ProjectPath = (ref: WuwaV2TierRef, kind: "project" | "inputs"): string => {
    const tier = ref.tier || "base"
    return `/v2/timeline-lab/configuration/native/library/${
        encodeURIComponent(ref.code)
    }__${encodeURIComponent(tier)}/${kind}.json`
}

/** 拉 v2 官方工程（已是椰果工程格式） */
export const fetchV2Project = (env: Bindings, ref: WuwaV2TierRef) =>
    fetchJson<WuwaV2ProjectFile>(env, v2ProjectPath(ref, "project"))

/** 拉 v2 计算 seed（角色 / 武器模板、伤害类型等） */
export const fetchV2Inputs = (env: Bindings, ref: WuwaV2TierRef) =>
    fetchJson<WuwaV2InputsFile>(env, v2ProjectPath(ref, "inputs"))
