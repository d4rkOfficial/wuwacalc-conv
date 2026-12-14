/**
 * 主路由 `GET /` —— 鸣算屋工程广场展示页（v1 / v2 双广场）。
 *
 * 服务端直接渲染 HTML：没有前端框架、没有外部字体/CDN 请求，整页自包含。
 * 页面分两个广场：
 * - **v1 鸣算屋**：`wuwacalc.cn` 主站，`/api/public-schemes` 列表；
 * - **v2 鸣算屋**：`wuwacalc.cn/v2`，`/v2/api/library/catalog.json` 列表。
 *
 * 每张卡片的作者统一标注为 `v1@作者` / `v2@作者`；广场不使用任何「椰果工具箱
 * 怎么使用」的截图，只保留文字说明与接口。
 */

import {
    buildWuwaCalcListQuery,
    convertWuwaCalcProjectListToCoconutProjectList,
    pickListConfigVariant,
} from "./convert-project-list.ts"
import { v2TierKey } from "./convert-v2-list.ts"
import { fetchV2Catalog } from "./wuwacalc-v2.ts"
import { fetchUpstream, LIST_TIMEOUT_MS, readUpstreamJson } from "./http.ts"
import type { Bindings } from "./http.ts"
import { TOOLBOX_URL } from "./toolbox.ts"
import type {
    WuwaCalcSchemeListItem,
    WuwaCalcSchemeListResponse,
} from "./types.ts"
import type { WuwaV2Catalog } from "./wuwacalc-v2-types.ts"
import {
    ART_CSS,
    ART_PAINT_SCRIPT,
    artFigure,
    avatarUrl,
    paletteAttr,
    portraitNames,
    randomPortraitNames,
} from "./portrait-art.ts"

/** 每个广场展示的卡片数 */
const HOME_PAGE_SIZE = 11
/** 展示页的浏览器缓存时长（秒） */
const HOME_CACHE_SECONDS = 60

const WUWACALC_V1_URL = "https://wuwacalc.cn"
const WUWACALC_V2_URL = "https://wuwacalc.cn/v2"

// ── 格式化 ────────────────────────────────────────────────────────────────────

const HTML_ESCAPES: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
}

/** 所有插入模板的文本都要过这里：标题/作者/标签全是上游来的自由文本 */
export const escapeHtml = (value: unknown): string =>
    String(value ?? "").replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch])

const decimal = new Intl.NumberFormat("zh-CN")
const oneDecimal = new Intl.NumberFormat("zh-CN", {
    maximumFractionDigits: 1,
    minimumFractionDigits: 1,
})

/** 大数字压缩成「万 / 亿」 */
export const formatCompact = (value: number): string => {
    if (!Number.isFinite(value) || value <= 0) return "—"
    if (value >= 100_000_000) {
        return `${oneDecimal.format(value / 100_000_000)} 亿`
    }
    if (value >= 10_000) return `${oneDecimal.format(value / 10_000)} 万`
    return decimal.format(Math.round(value))
}

/** ISO 时间 → 日期；非法时间退回占位符 */
export const formatDate = (iso: string): string => {
    const date = new Date(iso)
    if (Number.isNaN(date.getTime()) || date.getTime() === 0) return "—"
    const pad = (n: number) => String(n).padStart(2, "0")
    return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${
        pad(date.getUTCDate())
    }`
}

// ── 视图模型 ──────────────────────────────────────────────────────────────────

/** 广场版本号：决定作者标注前缀与卡片链接 */
export type PlazaVersion = "v1" | "v2"

interface HomeProject {
    /** 杂志式序号（01、02…） */
    order: string
    title: string
    author: string
    /** 下载/报告定位键：v1 是分享码，v2 是 `code__tier` */
    code: string
    /** 报告页路径（v1 `/share/{code}`，v2 `/share/v2/{code}__{tier}`） */
    reportHref: string
    version: PlazaVersion
    names: string[]
    tags: string[]
    downloads: number
    createdAt: string
    dps: number
    duration: number
    level: number
    res: number
    config: string
    description: string
}

/** v1 列表项 → 卡片视图模型 */
export const toHomeProject = (
    item: WuwaCalcSchemeListItem,
    index: number,
): HomeProject => {
    const [project] = convertWuwaCalcProjectListToCoconutProjectList({
        items: [item],
    }).projects
    const summary = item.summary ?? {}
    const number = (value: unknown): number => {
        const n = Number(value)
        return Number.isFinite(n) && n > 0 ? n : 0
    }
    const names = project.teamPreview?.names ?? []
    const picked = pickListConfigVariant(summary, names.length)

    return {
        order: String(index + 1).padStart(2, "0"),
        title: project.title || "（未命名方案）",
        author: project.authorName,
        code: project.code,
        reportHref: `/share/${encodeURIComponent(project.code)}`,
        version: "v1",
        names,
        tags: project.tags,
        downloads: project.downloads,
        createdAt: project.createdAt,
        dps: picked.teamDps,
        duration: picked.axisDuration,
        level: number(summary.monsterLevel),
        res: Number(summary.monsterRes) || 0,
        config: picked.memberConfigs.join(" / "),
        description: typeof item.description === "string"
            ? item.description
            : "",
    }
}

/** v2 catalog tier → 卡片视图模型 */
export const toV2HomeProject = (
    scheme: import("./wuwacalc-v2-types.ts").WuwaV2CatalogScheme,
    tier: import("./wuwacalc-v2-types.ts").WuwaV2CatalogTier,
    index: number,
): HomeProject => {
    const code = scheme.code ?? ""
    const tierKey = (tier.key ?? `${code}/base`).split("/").slice(1).join("/") ||
        "base"
    const key = v2TierKey(code, tierKey)
    const number = (value: unknown): number => {
        const n = Number(value)
        return Number.isFinite(n) && n > 0 ? n : 0
    }
    const names = (tier.team ?? [])
        .map((member) => member.name)
        .filter((name): name is string => typeof name === "string" && !!name)
    const duration = number(tier.duration)
    const total = number(tier.total)
    const configs = (tier.team ?? []).map((member) =>
        `${member.chain ?? 0}+${member.refinement ?? 0}`
    )

    return {
        order: String(index + 1).padStart(2, "0"),
        title: tier.title || scheme.title || "（未命名方案）",
        author: scheme.author || "匿名",
        code: key,
        reportHref: `/share/v2/${encodeURIComponent(key)}`,
        version: "v2",
        names,
        tags: [
            scheme.ranking?.axisKind === "global" ? "全局轴" :
                scheme.ranking?.axisKind === "loop" ? "循环轴" : "",
            tier.ranking?.entryType ?? "",
        ].filter(Boolean),
        downloads: 0,
        createdAt: scheme.ranking?.sourceUpdatedAt ?? "",
        dps: duration > 0 ? total / duration : 0,
        duration,
        level: 0,
        res: 0,
        config: configs.join(" / "),
        description: typeof scheme.description === "string"
            ? scheme.description
            : "",
    }
}

// ── 片段 ──────────────────────────────────────────────────────────────────────

const renderChips = (values: string[], className: string): string =>
    values.length
        ? `<ul class="${className}">${
            values.map((value) => `<li>${escapeHtml(value)}</li>`).join("")
        }</ul>`
        : ""

/** 作者标注：`v1@作者` / `v2@作者` */
export const authorLabel = (version: PlazaVersion, author: string): string =>
    `${version}@${author}`

const renderCard = (project: HomeProject): string => {
    const stats = [
        project.dps
            ? `<div class="stat"><span class="stat-label">DPS</span><span class="stat-value">${
                formatCompact(project.dps)
            }</span></div>`
            : "",
        project.duration
            ? `<div class="stat"><span class="stat-label">轴长</span><span class="stat-value">${
                decimal.format(project.duration)
            }<i>s</i></span></div>`
            : "",
        project.level
            ? `<div class="stat"><span class="stat-label">目标</span><span class="stat-value">Lv${
                decimal.format(project.level)
            }<i>·${project.res}%</i></span></div>`
            : "",
    ].filter(Boolean).join("")

    const memberAvatars = portraitNames(project.names, 3)
    const avatars = memberAvatars.length
        ? `<span class="card-avatars" aria-hidden="true">${
            memberAvatars.map((name) =>
                `<img class="card-avatar" src="${avatarUrl(name)}" alt="" loading="lazy">`
            ).join("")
        }</span>`
        : ""
    return `<a class="card pop" href="${project.reportHref}"${
        paletteAttr(project.names)
    } aria-label="打开 ${
        escapeHtml(project.title)
    } 的转换报告">
  ${avatars}
  <span class="card-art-edge" aria-hidden="true"></span>
  <header class="card-head">
    <span class="card-order">${escapeHtml(project.order)}</span>
    <span class="card-date">${escapeHtml(formatDate(project.createdAt))}</span>
  </header>
  <h3 class="card-title">${escapeHtml(project.title)}</h3>
  ${
        project.description
            ? `<p class="card-desc">${escapeHtml(project.description)}</p>`
            : ""
    }
  ${renderChips(project.names, "card-team")}
  ${renderChips(project.tags, "card-tags")}
  ${stats ? `<div class="card-stats">${stats}</div>` : ""}
  <footer class="card-foot">
    <span class="card-author">${
        escapeHtml(authorLabel(project.version, project.author))
    }${
        project.config ? ` · ${escapeHtml(project.config)}` : ""
    }</span>
    <span class="card-open">查看报告 →</span>
  </footer>
</a>`
}

const layout = (title: string, body: string, bodyAttrs = ""): string =>
    `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="椰果工坊 · 鸣算屋转接器：把鸣算屋 v1 / v2 的方案列表与完整工程翻译成椰果工具箱认得的格式。">
<title>${escapeHtml(title)}</title>
<style>${STYLES}\n${ART_CSS}</style>
</head>
<body id="top"${bodyAttrs}>
${body}
</body>
</html>`

/** 一个广场 */
const renderPlaza = (
    version: PlazaVersion,
    projects: HomeProject[],
    total: number | null,
    error?: string,
): string => {
    const title = version === "v1" ? "v1 鸣算屋" : "v2 鸣算屋"
    const label = version === "v1" ? "WuwaCalc v1" : "WuwaCalc v2"
    const href = version === "v1" ? WUWACALC_V1_URL : WUWACALC_V2_URL
    const list = projects.length
        ? `<div class="grid">${projects.map(renderCard).join("\n")}</div>`
        : `<p class="empty">${
            error ? "上游没有返回可展示的方案。" : "这一页没有方案。"
        }</p>`
    const notice = error
        ? `<p class="notice pop"><strong>上游暂时不可用</strong>${
            escapeHtml(error)
        } —— 稍后刷新即可。</p>`
        : ""
    return `<section class="plaza plaza-${version}" id="plaza-${version}">
  <div class="plaza-head"><div class="plaza-head-surface"><div class="plaza-head-inner pop">
    <div class="plaza-title">
      <span class="plaza-badge ${version}">${version}</span>
      <h2>${title}</h2>
      <a class="plaza-site" href="${href}" target="_blank" rel="noopener">访问主站 ↗</a>
    </div>
    <span class="section-label">${label}${
        total !== null ? ` · ${decimal.format(total)} 方案` : ""
    }</span>
  </div></div></div>
  ${notice}
  ${list}
</section>`
}

// ── 页面 ──────────────────────────────────────────────────────────────────────

export interface RenderHomeInput {
    /** v1 广场卡片（旧参数 projects 也接受，作为 v1） */
    projects?: HomeProject[]
    v1Projects?: HomeProject[]
    v2Projects?: HomeProject[]
    v1Total?: number | null
    v2Total?: number | null
    total?: number | null
    error?: string
    v2Error?: string
    /** 首页背景叠底的两个随机角色；不传则每次渲染随机抽取 */
    bgNames?: string[]
}

/** 渲染首页：v1 / v2 两个广场，无使用截图 */
export const renderHomePage = (input: RenderHomeInput): string => {
    const v1Projects = input.v1Projects ?? input.projects ?? []
    const v2Projects = input.v2Projects ?? []
    const v1Total = input.v1Total ?? input.total ?? null
    const v2Total = input.v2Total ?? null

    // 背景两个角色：每次渲染从全部角色里随机抽两个（测试可用 bgNames 固定），
    // 主题色 --p1/--p2 由前端 canvas 从这两张立绘实时算出，按钮/标题自动跟随。
    const bgPair = input.bgNames?.length ? input.bgNames : randomPortraitNames(2)
    const bgLeft = bgPair[0] ?? ""
    const bgRight = bgPair[1] ?? bgLeft
    const canvas = `<div class="canvas-art"${paletteAttr([bgLeft, bgRight], 2)} aria-hidden="true">
  ${artFigure(bgLeft, "bottom-left")}
  ${artFigure(bgRight, "bottom-right")}
  <span class="canvas-wash"></span>
  <span class="canvas-grid"></span>
</div>`
    const hero = `<header class="nav">
  <a class="brand" href="/">
    <span class="brand-mark" aria-hidden="true"></span>
    鸣算屋转接器
  </a>
  <a class="nav-top" href="#top" aria-label="返回顶部">
    <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 19V5" />
      <path d="M5 12l7-7 7 7" />
    </svg>
    <span>返回顶部</span>
  </a>
</header>

${canvas}
<section class="hero">
  <p class="hero-eyebrow pop-hero">WuwaCalc v1 + v2 ⇄ Coconut Workshop</p>
  <h1 class="pop-hero">椰果工坊<span class="dot">·</span><span class="accent">鸣算屋转接器</span></h1>
  <p class="hero-tagline pop-hero">
    把鸣算屋 v1 / v2 的方案列表与完整工程翻译成椰果工具箱认得的格式
  </p>
  <div class="hero-actions">
    <a class="btn btn-toolbox pop-hero" href="${TOOLBOX_URL}" target="_blank" rel="noopener">
      <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
        <path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
      </svg>
      椰果工具箱
    </a>
    <a class="btn btn-wuwacalc pop-hero" href="${WUWACALC_V1_URL}" target="_blank" rel="noopener">
      <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
        <path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
      </svg>
      鸣算屋 v1
    </a>
    <a class="btn btn-wuwacalc pop-hero" href="${WUWACALC_V2_URL}" target="_blank" rel="noopener">
      <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
        <path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
      </svg>
      鸣算屋 v2
    </a>
  </div>
</section>`

    const body = `${hero}
<main class="page">
${renderPlaza("v1", v1Projects, v1Total, input.error)}
${renderPlaza("v2", v2Projects, v2Total, input.v2Error)}

<section class="plaza" id="endpoints">
  <div class="plaza-head"><div class="plaza-head-surface"><div class="plaza-head-inner pop">
    <h2>接口</h2>
    <span class="section-label">Endpoints</span>
  </div></div></div>
  <div class="endpoint-grid">
    <article class="endpoint-card pop">
      <h3 class="endpoint-name"><span class="endpoint-method">GET</span>/api/public/projects</h3>
      <p>聚合 v1 + v2 两个广场的工程：转发到鸣算屋对应目录并转成工坊字段，统一分页返回。旧 <code>/api/v2/projects</code> 已移除。</p>
    </article>
    <article class="endpoint-card pop">
      <h3 class="endpoint-name"><span class="endpoint-method">GET</span>/share/{code}/download</h3>
      <p>v1 走四阶段转换；v2 走 <code>/share/v2/{code}__{tier}/download</code>，把鸣潮屋工程适配成最新版椰果工程并把时序排轴转成操作块。</p>
    </article>
  </div>
</section>
</main>

<footer class="foot">
  <span>椰果工坊 · 鸣算屋转接器（v1 / v2）</span>
  <span>数据来自 <a href="${WUWACALC_V1_URL}" target="_blank" rel="noopener">鸣算屋</a>，仅供学习交流</span>
</footer>
<script>${ART_PAINT_SCRIPT}</script>`

    // body 也挂上随机角色的取色作用域，使 hero 标题/按钮继承 --p1/--p2（不再用兜底色）
    return layout(
        "椰果工坊 · 鸣算屋转接器",
        body,
        paletteAttr(bgPair, 2),
    )
}

/** 报告页路径：`/share/v2/{code}__{tier}` / `/share/{code}` */
export const reportHrefOf = (version: PlazaVersion, key: string): string =>
    version === "v2"
        ? `/share/v2/${encodeURIComponent(key)}`
        : `/share/${encodeURIComponent(key)}`

// ── 端点 ──────────────────────────────────────────────────────────────────────

/** 首页端点：并行拉 v1 列表 + v2 目录，渲染两个广场。 */
export const handleHome = async (
    url: URL,
    env: Bindings,
): Promise<Response> => {
    const params = new URLSearchParams(url.searchParams)
    params.set("page", "1")
    params.set("perPage", String(HOME_PAGE_SIZE))
    const { pageSize, search } = buildWuwaCalcListQuery(params)

    const html = (body: string) =>
        new Response(body, {
            status: 200,
            headers: {
                "content-type": "text/html; charset=utf-8",
                "cache-control": `public, max-age=${HOME_CACHE_SECONDS}`,
            },
        })

    const reasonOf = async (response: Response): Promise<string> => {
        try {
            const body = await response.json() as { error?: unknown }
            if (typeof body?.error === "string" && body.error) return body.error
        } catch {
            // 不是 JSON，用状态码文案
        }
        return `上游返回 ${response.status}`
    }

    // 两侧独立抓取：一侧失败不影响另一侧
    const [v1Upstream, v2Upstream] = await Promise.all([
        fetchUpstream(env, `/api/public-schemes?${search}`, LIST_TIMEOUT_MS),
        fetchV2Catalog(env),
    ])

    let v1Projects: HomeProject[] = []
    let v1Total: number | null = null
    let v1Error: string | undefined
    if (v1Upstream.ok) {
        const parsed = await readUpstreamJson<WuwaCalcSchemeListResponse>(
            v1Upstream.res,
        )
        if (parsed.ok) {
            const items = (Array.isArray(parsed.data?.items)
                ? parsed.data.items
                : []).slice(0, pageSize)
            v1Projects = items.map(toHomeProject)
            const total = Number(parsed.data?.total)
            v1Total = Number.isFinite(total) && total >= 0
                ? total
                : items.length
        } else {
            v1Error = await reasonOf(parsed.response)
        }
    } else {
        v1Error = await reasonOf(v1Upstream.response)
    }

    let v2Projects: HomeProject[] = []
    let v2Total: number | null = null
    let v2Error: string | undefined
    if (v2Upstream.ok) {
        const catalog: WuwaV2Catalog = v2Upstream.data
        const all = (catalog.schemes ?? []).flatMap((scheme) =>
            (scheme.tiers ?? []).map((tier) => ({ scheme, tier }))
        )
        v2Projects = all.slice(0, pageSize).map(({ scheme, tier }, index) =>
            toV2HomeProject(scheme, tier, index)
        )
        v2Total = all.length
    } else {
        v2Error = await reasonOf(v2Upstream.response)
    }

    return html(renderHomePage({
        v1Projects,
        v1Total,
        v2Projects,
        v2Total,
        error: v1Error,
        v2Error,
    }))
}

// ── 样式 ──────────────────────────────────────────────────────────────────────

/** 保留附图导出以兼容旧路由测试，但首页不再使用截图 */
export { USAGE_IMAGE_PATHS, USAGE_IMAGES } from "./usage-images.ts"
export { USAGE_IMAGE_ROUTE, handleUsageImage } from "./home-usage.ts"

const STYLES = `
:root {
  --serif: "Iowan Old Style", "Palatino Linotype", Palatino, Georgia,
    "Songti SC", "Noto Serif CJK SC", "Source Han Serif SC", "SimSun", serif;
  --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC",
    "Microsoft YaHei", sans-serif;
  --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  --paper: #fbf9f4;
  --paper-2: #ffffff;
  --ink: #1c1917;
  --ink-2: #57534e;
  --ink-3: #8b827c;
  --rule: #e4ded3;
  --accent: #0f766e;
  --accent-strong: #0b5f59;
  --accent-2: #b45309;
  --on-accent: #fdfcf9;
  --nav-h: 56px;
  --shadow: 0 1px 2px rgba(28, 25, 23, .04), 0 12px 32px -18px rgba(28, 25, 23, .28);
}
@media (prefers-color-scheme: dark) {
  :root {
    --paper: #131315;
    --paper-2: #1a1a1d;
    --ink: #ece9e4;
    --ink-2: #b3aea7;
    --ink-3: #857f78;
    --rule: #2c2c31;
    --accent: #5eead4;
    --accent-strong: #2dd4bf;
    --accent-2: #fbbf24;
    --on-accent: #06231f;
    --shadow: 0 1px 2px rgba(0, 0, 0, .3), 0 16px 40px -22px rgba(0, 0, 0, .8);
  }
}
* { box-sizing: border-box; }
.icon { fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
html { scroll-behavior: smooth; scrollbar-width: none; -ms-overflow-style: none; }
html::-webkit-scrollbar { width: 0; height: 0; display: none; }
body { margin: 0; background: var(--paper); color: var(--ink); font-family: var(--serif); font-size: 16px; line-height: 1.7; -webkit-font-smoothing: antialiased; }
a { color: inherit; text-decoration: none; }
code { font-family: var(--mono); font-size: .86em; background: color-mix(in srgb, var(--ink) 6%, transparent); padding: .1em .38em; border-radius: 4px; }

.nav { position: fixed; inset: 0 0 auto; z-index: 30; display: flex; align-items: center; justify-content: space-between; gap: 24px; height: var(--nav-h); padding: 0 clamp(20px, 6vw, 64px); background: var(--paper); box-shadow: 0 6px 24px -18px rgba(0, 0, 0, .4); border-bottom: 1px solid var(--rule); }
@supports (animation-timeline: scroll()) { .nav { animation: nav-flip 1ms steps(1, end) both; animation-timeline: scroll(root block); animation-range: 0 80px; } }
@keyframes nav-flip { from { opacity: 0; pointer-events: none; } to { opacity: 1; pointer-events: auto; } }
.brand { display: inline-flex; align-items: center; gap: 10px; font-size: 15px; letter-spacing: .04em; font-weight: 600; }
.brand-mark { width: 10px; height: 10px; background: var(--accent); transform: rotate(45deg); }
.nav-top { display: inline-flex; align-items: center; gap: 7px; padding: 7px 14px 7px 11px; border: 1px solid var(--rule); border-radius: 999px; background: color-mix(in srgb, var(--ink) 5%, transparent); font-family: var(--sans); font-size: 13px; color: var(--ink-2); transition: .18s ease; }
.nav-top .icon { width: 15px; height: 15px; }
.nav-top:hover { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 55%, var(--rule)); transform: translateY(-1px); }
@media (max-width: 560px) { .nav-top span { display: none; } }

.hero { max-width: 1152px; margin: 0 auto; padding: clamp(56px, 10vw, 104px) 24px clamp(40px, 6vw, 64px); text-align: center; }
.hero-eyebrow { margin: 0 0 18px; font-family: var(--sans); font-size: 12px; letter-spacing: .22em; text-transform: uppercase; color: var(--ink-3); }
.hero h1 { margin: 0; font-size: clamp(38px, 7.2vw, 76px); line-height: 1.08; letter-spacing: -.02em; font-weight: 600; }
.hero h1 .dot { color: var(--ink-3); margin: 0 .06em; }
.hero h1 .accent { background: linear-gradient(120deg, var(--p1, var(--accent)), var(--p2, var(--accent-2))); -webkit-background-clip: text; background-clip: text; color: transparent; }
.hero-tagline { max-width: 640px; margin: 26px auto 0; font-size: clamp(16px, 1.6vw, 19px); color: var(--ink-2); }
.hero-actions { display: flex; flex-wrap: wrap; gap: 14px; justify-content: center; margin-top: 36px; }
.btn { display: inline-flex; align-items: center; gap: 9px; padding: 11px 24px 11px 20px; border: 1px solid transparent; border-radius: 999px; font-family: var(--sans); font-size: 14px; letter-spacing: .02em; transition: background .18s ease, border-color .18s ease, color .18s ease, box-shadow .18s ease, transform .18s ease; }
.btn .icon { width: 17px; height: 17px; flex: none; }
.btn:hover { transform: translateY(-2px); }
.btn-toolbox { color: #fff; background: linear-gradient(120deg, var(--p1, var(--accent)), var(--p2, var(--accent-strong))); box-shadow: 0 6px 18px -10px color-mix(in srgb, var(--p1, var(--accent)) 80%, transparent); }
.btn-wuwacalc { color: var(--ink); background: color-mix(in srgb, var(--p1, var(--accent)) 12%, var(--paper-2)); border-color: color-mix(in srgb, var(--p1, var(--accent)) 30%, transparent); }
.btn-wuwacalc:hover { color: var(--p1, var(--accent-strong)); background: color-mix(in srgb, var(--p1, var(--accent)) 22%, var(--paper-2)); }

.pop { animation: pop-in .5s cubic-bezier(.22, 1, .36, 1) both; }
.pop-hero { animation: pop-in .55s cubic-bezier(.22, 1, .36, 1) both; }
.hero .pop-hero:nth-child(1) { animation-delay: .04s; }
.hero .pop-hero:nth-child(2) { animation-delay: .12s; }
.hero .pop-hero:nth-child(3) { animation-delay: .2s; }
.hero-actions .pop-hero:nth-child(1) { animation-delay: .28s; }
.hero-actions .pop-hero:nth-child(2) { animation-delay: .35s; }
.hero-actions .pop-hero:nth-child(3) { animation-delay: .42s; }
@supports (animation-timeline: view()) { .pop { animation-duration: auto; animation-timeline: view(); animation-range: entry 0% entry 45%; } }
@keyframes pop-in { from { opacity: 0; transform: translateY(20px) scale(.97); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .pop, .pop-hero { animation: none; } }

.page { max-width: 1152px; margin: 0 auto; padding: 0 24px 96px; }
.plaza { margin-bottom: clamp(56px, 8vw, 88px); }
/* 次级标题栏：sticky 容器保持常规宽度（与卡片对齐），并作为 scroll-state 查询容器 */
.plaza-head { position: sticky; top: 0; z-index: 40; margin: 0 0 28px; container-type: scroll-state; }
/* 背景层：未吸顶时与卡片对齐；吸顶时负 margin 通栏铺满视口、盖住导航与背景立绘 */
.plaza-head-surface { background: var(--paper); border-bottom: 1px solid var(--ink); box-shadow: 0 10px 24px -20px rgba(0, 0, 0, .55); transition: margin .2s ease, box-shadow .2s ease; }
.plaza-head-inner { max-width: 1152px; margin: 0 auto; display: flex; align-items: baseline; justify-content: space-between; gap: 16px; padding: 10px 24px 11px; border-bottom: 2px solid transparent; transition: border-color .2s ease; }
.plaza-title { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; }
.plaza-badge { font: 700 11px/1 var(--mono); padding: 4px 8px; border-radius: 4px; color: var(--on-accent); }
.plaza-badge.v1 { background: var(--accent); }
.plaza-badge.v2 { background: var(--accent-2); }
.plaza-head h2 { margin: 0; font-size: clamp(24px, 3vw, 32px); font-weight: 600; letter-spacing: -.01em; }
.plaza-site { font: 12px var(--sans); color: var(--muted, var(--ink-3)); border-bottom: 1px solid var(--rule); }
.section-label { font-family: var(--sans); font-size: 11px; letter-spacing: .22em; text-transform: uppercase; color: var(--ink-3); }
/* 仅当标题栏吸顶（stuck:top）时才通栏铺满视口；未吸顶时保持与卡片对齐的常规宽度 */
@container scroll-state(stuck: top) { .plaza-head-surface { margin: 0 calc(50% - 50vw); border-bottom-color: var(--accent); box-shadow: 0 14px 28px -18px rgba(0, 0, 0, .7); } .plaza-head-inner { border-bottom-color: var(--accent); padding-left: clamp(20px, 6vw, 64px); padding-right: clamp(20px, 6vw, 64px); } .plaza-head h2 { color: var(--accent-strong); } }

.notice { margin: 0 0 24px; padding: 14px 18px; border-left: 3px solid var(--accent-2); background: color-mix(in srgb, var(--accent-2) 8%, transparent); font-size: 15px; color: var(--ink-2); }
.notice strong { color: var(--ink); margin-right: .5em; }
.empty { color: var(--ink-3); text-align: center; padding: 48px 0; }

.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 22px; }
.card { display: flex; flex-direction: column; gap: 12px; padding: 24px 24px 20px; background: var(--paper-2); color: inherit; border: 1px solid var(--rule); box-shadow: var(--shadow); transition: .2s ease; }
.card:hover { border-color: color-mix(in srgb, var(--accent) 55%, var(--rule)); transform: translateY(-2px); }
.card:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
.card-open { color: var(--accent); font-weight: 600; transition: transform .2s ease; }
.card:hover .card-open { transform: translateX(3px); }
@media (min-width: 920px) { .card:first-child { grid-column: span 2; } }
.card-head { display: flex; align-items: baseline; justify-content: space-between; }
.card-order { font-size: 26px; color: var(--accent); font-variant-numeric: tabular-nums; }
.card-date { font-family: var(--sans); font-size: 12px; letter-spacing: .1em; color: var(--ink-3); }
.card-title { margin: 0; font-size: 21px; line-height: 1.35; font-weight: 600; }
.card:first-child .card-title { font-size: 27px; }
.card-desc { margin: 0; font-size: 14px; color: var(--ink-2); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.card-team, .card-tags { display: flex; flex-wrap: wrap; gap: 8px; margin: 0; padding: 0; list-style: none; }
.card-team li { font-size: 15px; }
.card-team li + li::before { content: "·"; color: var(--ink-3); margin-right: 8px; }
.card-tags li { font-family: var(--sans); font-size: 11px; letter-spacing: .08em; color: var(--ink-2); border: 1px solid var(--rule); border-radius: 999px; padding: 2px 10px; }
.card-stats { display: flex; flex-wrap: wrap; gap: 22px; margin-top: auto; padding-top: 14px; border-top: 1px dashed var(--rule); }
.stat-label { display: block; font-family: var(--sans); font-size: 10px; letter-spacing: .16em; text-transform: uppercase; color: var(--ink-3); }
.stat-value { font-size: 20px; font-variant-numeric: tabular-nums; }
.stat-value i { font-style: normal; font-size: 12px; color: var(--ink-3); margin-left: 2px; }
.card-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; font-family: var(--sans); font-size: 12px; color: var(--ink-3); }
.card-author { color: var(--accent-strong); font-weight: 600; }

.endpoint-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 22px; }
.endpoint-card { padding: 24px 24px 22px; background: var(--paper-2); border: 1px solid var(--rule); border-top: 3px solid var(--accent); box-shadow: var(--shadow); }
.endpoint-name { display: flex; flex-wrap: wrap; align-items: baseline; gap: 10px; margin: 0 0 12px; font-family: var(--mono); font-size: 15px; font-weight: 700; color: var(--accent); word-break: break-all; }
.endpoint-method { font-family: var(--sans); font-size: 10px; font-weight: 700; letter-spacing: .14em; color: var(--paper-2); background: var(--accent); border-radius: 4px; padding: 2px 6px; }
.endpoint-card p { margin: 0; color: var(--ink-2); font-size: 15px; }

.foot { display: flex; flex-wrap: wrap; gap: 12px; justify-content: space-between; max-width: 1152px; margin: 0 auto; padding: 28px 24px 48px; border-top: 1px solid var(--rule); font-family: var(--sans); font-size: 12px; color: var(--ink-3); }
.foot a { border-bottom: 1px solid var(--rule); }

/* ── 全屏立绘背景：内容层浮在 canvas 之上 ─────────────────────────── */
.nav, .hero, .page, .foot { position: relative; z-index: 1; }
.hero { position: relative; }
/* 主 C 主题色点缀 */
.brand-mark { background: var(--p1, var(--accent)); }
.card-order { color: var(--p1, var(--accent)); }
.card-author { color: var(--p1, var(--accent-strong)); }
.plaza-badge.v1 { background: var(--p1, var(--accent)); }
.plaza-badge.v2 { background: var(--p2, var(--accent-2)); }

/* 卡片：全队取色渐变描边（一号位主色 p1 → 辅色 p2/p3） + 右上角三角色头像 */
.card { position: relative; overflow: hidden; }
.card-art-edge { position: absolute; inset: 0 auto 0 0; width: 4px; background: linear-gradient(180deg, var(--p1, var(--accent)), var(--p2, var(--accent-2)), var(--p3, var(--accent))); opacity: .9; transition: width .2s ease; }
.card:hover .card-art-edge { width: 6px; }
.card-avatars { position: absolute; top: 12px; right: 12px; display: flex; align-items: center; pointer-events: none; z-index: 2; transition: transform .2s ease; }
.card:hover .card-avatars { transform: translateY(-2px); }
.card-avatar { width: 42px; height: 42px; flex: none; border-radius: 50%; object-fit: cover; object-position: center 16%; background: var(--paper-2); border: 2px solid var(--paper-2); box-shadow: 0 2px 9px rgba(0, 0, 0, .22); }
.card-avatar:nth-child(1) { z-index: 3; }
.card-avatar:nth-child(2) { z-index: 2; margin-left: -9px; }
.card-avatar:nth-child(3) { z-index: 1; margin-left: -9px; }
.card-head { padding-right: 126px; }
.card:first-child .card-avatar { width: 54px; height: 54px; }
.card:first-child .card-avatar:nth-child(2),
.card:first-child .card-avatar:nth-child(3) { margin-left: -12px; }
.card:first-child .card-head { padding-right: 158px; }
`
