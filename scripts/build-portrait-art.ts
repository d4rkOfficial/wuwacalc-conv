/// <reference lib="deno.ns" />
/**
 * 生成 `src/portrait-data.ts`：从 wuwa-afyg-share 的公开接口拉取角色立绘与头像映射。
 *
 * ```sh
 * deno run -A scripts/build-portrait-art.ts
 * ```
 *
 * 两个上游接口（都带 CORS，`static.nanoka.cc` 资源可直接跨域画到 canvas）：
 * - `/api/game/batch-images?entity=character-portrait` → 角色 → 立绘 URL（696×960 透明 WebP）
 * - `/api/game/batch-images?entity=character`           → 角色 → 头像 URL（256×256）
 *
 * 主色不在这里写死：页面加载后由前端 canvas 对立绘取色（见 portrait-art.ts），
 * 立绘更新时配色自动跟着变，无需重新生成此文件。
 */

const SHARE_BASE = Deno.env.get("WUWA_SHARE_BASE") ??
    "https://wuwa-afyg-share.200503.xyz"
const OUTPUT = "src/portrait-data.ts"

interface ImageMapResponse {
    version?: string
    images?: Record<string, Record<string, string>>
}

const fetchMap = async (entity: string): Promise<Record<string, string>> => {
    const url = `${SHARE_BASE}/api/game/batch-images?entity=${entity}`
    const res = await fetch(url, { signal: AbortSignal.timeout(30_000) })
    if (!res.ok) throw new Error(`${entity}: HTTP ${res.status}`)
    const body = await res.json() as ImageMapResponse
    const maps = body.images ?? {}
    // 响应形如 { images: { "character-portrait": { 角色: url } } }
    const merged: Record<string, string> = {}
    for (const group of Object.values(maps)) {
        Object.assign(merged, group)
    }
    return merged
}

const [portraits, heads] = await Promise.all([
    fetchMap("character-portrait"),
    fetchMap("character"),
])

const headId = (url: string): number => {
    const m = /IconRoleHead256_(\d+)_UI/.exec(url)
    return m ? Number(m[1]) : 0
}
const portraitFile = (url: string): string =>
    url.slice(url.lastIndexOf("/") + 1)

const tsString = (s: string): string =>
    JSON.stringify(s).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029")

const lines: string[] = [
    "// 角色 → 立绘/头像 URL 映射。由 scripts/build-portrait-art.ts 从 wuwa-afyg-share",
    "// 的 /api/game/batch-images 生成。注意：主色不在此写死，由前端 canvas 运行时从立绘计算。",
    "export interface PortraitArt {",
    "    /** 立绘文件名（拼在 IconRolePile base 之后） */",
    "    p: string",
    "    /** 头像编号 */",
    "    h: number",
    "}",
    "",
    "export const PORTRAITS: Record<string, PortraitArt> = {",
]

for (const name of Object.keys(portraits).sort((a, b) => a.localeCompare(b, "zh"))) {
    lines.push(
        `  ${tsString(name)}: { p: ${tsString(portraitFile(portraits[name]))}, h: ${headId(heads[name] ?? "")} },`,
    )
}
lines.push("}")

await Deno.writeTextFile(OUTPUT, lines.join("\n") + "\n")
console.log(`已生成 ${OUTPUT}：${Object.keys(portraits).length} 个角色`)
