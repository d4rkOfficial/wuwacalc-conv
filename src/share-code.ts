/**
 * 统一分享码：v1 与 v2 共用一条 `/share/{code}` 地址空间。
 *
 * 对齐 wuwa-afyg-share 的最小集契约（见其 docs/api.md / api/projects.md）：
 * - 工程广场：`GET /api/public/projects`（v1 + v2 聚合）
 * - 下载工程：`GET /share/{code}/download`
 *
 * 工具箱把 `{code}` 当不透明字符串处理（见 wuwa-afyg-tool `share.utils.ts`
 * 的 `shareDownloadUrlOf`：只在末尾追加 `/download`，不解析 code 结构），
 * 所以版本信息只能编码进分享码本身：
 * - v1：`v1-{鸣算屋分享码}`，如 `v1-MC-U5UNZC`
 * - v2：`v2-{鸣算屋方案码}`，如 `v2-MC-23GLXE`
 *
 * v2 不再把 tier 暴露到分享码里：同一方案的多档配置（共鸣链 / 精炼 / 武器）
 * 合成为**一个工程**，下载时按主档（base 优先，否则第一档）定位官方 project.json。
 * 这样「一个方案 = 一个分享码 = 一个工程」，同一方案在广场里只有一张卡。
 */

export type ShareVersion = "v1" | "v2"

export interface DecodedShareCode {
    version: ShareVersion
    /** 剥离版本前缀后的原始码：v1 是鸣算屋分享码，v2 是方案 code */
    raw: string
}

export const V1_PREFIX = "v1-"
export const V2_PREFIX = "v2-"

/** 编码为带版本前缀的分享码；已是带前缀的原样返回（幂等） */
export const encodeShareCode = (version: ShareVersion, raw: string): string => {
    const clean = String(raw ?? "").trim()
    if (!clean) return ""
    if (clean.startsWith(V1_PREFIX) || clean.startsWith(V2_PREFIX)) return clean
    return (version === "v1" ? V1_PREFIX : V2_PREFIX) + clean
}

/** 解析分享码版本前缀；无前缀按 v1 兼容（历史链接） */
export const decodeShareCode = (code: string): DecodedShareCode => {
    const raw = String(code ?? "").trim()
    if (raw.startsWith(V2_PREFIX)) return { version: "v2", raw: raw.slice(V2_PREFIX.length) }
    if (raw.startsWith(V1_PREFIX)) return { version: "v1", raw: raw.slice(V1_PREFIX.length) }
    return { version: "v1", raw }
}

/** 是否为 v2 分享码 */
export const isV2Code = (code: string): boolean =>
    String(code ?? "").startsWith(V2_PREFIX)
