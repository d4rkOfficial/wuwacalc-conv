/**
 * 统一报告视图：v1 与 v2 报告页共用同一套数据模型、同一段渲染逻辑和同一份样式，
 * 保证「v1 / v2 详情页列出的数据类型一模一样」。
 *
 * 详情页统一为三张卡片，两边字段完全相同：
 * - 卡片 01「编队详情」：队伍三行，每行 角色头像 + 角色名 + 武器/配装；
 * - 卡片 02「鸣潮屋和椰果工具箱对比」：总伤结论 + 转换结果（Buff / 参考线 / 操作块 各多少个）；
 * - 卡片 03「作者备注」：原方案作者写的备注（空备注用统一占位文案），立绘取三号位角色，位于左侧。
 *
 * 约定：整页不出现「官方」一词，来源统一写作「鸣潮屋」（wuwacalc），
 * 目标写作「椰果工具箱」。报告头共用，三张卡片立绘左 / 右 / 左，文字贴对侧，
 * 卡片配色由该角色立绘运行时取色（--p1/--p2/--p3）驱动，不含下载链接。
 */

import { ART_CSS, ART_PAINT_SCRIPT, artFigure, avatarUrl, paletteAttr } from "./portrait-art.ts"

export interface ReportTeamMember {
    name: string
    weapon?: string
    detail?: string
}

/** 对比卡里的一行：Buff 实例 / 参考线 / 操作块 */
export interface ReportCompareRow {
    label: string
    value: string
    note?: string
}

export interface ReportViewData {
    version: "v1" | "v2"
    kicker: string
    title: string
    code: string
    meta: string[]
    team: ReportTeamMember[]
    /** 总伤结论徽章，例如「总伤一致」 */
    verdictLabel: string
    verdictOk: boolean
    /** 总伤结论说明（对比卡顶部一行） */
    verdictHeadline: string
    /** 转换结果统计，v1 / v2 字段与顺序完全一致 */
    compare: ReportCompareRow[]
    /** 两张卡片的角色，分别对应左 / 右（第三张「作者备注」用三号位角色） */
    cardNames: [string, string]
    /** 原方案作者备注；空 / 缺省时显示占位文案 */
    authorNote?: string
}

/** 作者没写备注时的占位文案 */
export const EMPTY_AUTHOR_NOTE = "作者很懒，没写备注。"

/** 兼容旧签名：报告行模型仍对外导出，供 endpoint 组装明细使用 */
export interface ReportRow {
    label: string
    value: string
    note?: string
    ok?: boolean
}

const esc = (value: unknown): string =>
    String(value ?? "").replace(/[&<>"']/g, (c) =>
        (({
            "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
        }) as Record<string, string>)[c] ?? c
    )

type CardSide = "left" | "right"

const renderCard = (
    index: string,
    label: string,
    name: string,
    side: CardSide,
    inner: string,
): string => {
    const figure = artFigure(name, side === "left" ? "card-left" : "card-right")
    return `<section class="rv-card rv-${side} pop"${paletteAttr([name], 3)}>
  ${figure}
  <div class="rv-card-body">
    <header class="rv-card-head">
      <span class="rv-card-index">${esc(index)}</span>
      <span class="rv-card-label">${esc(label)}</span>
    </header>
    ${inner}
  </div>
</section>`
}

/** 编队详情：三行，每行角色头像 + 名字 + 武器/配装 */
const renderTeam = (team: ReportTeamMember[]): string => {
    const rows = team.slice(0, 3).map((member) => {
        const avatar = avatarUrl(member.name)
        const img = avatar
            ? `<img class="rv-avatar" src="${esc(avatar)}" alt="" loading="lazy" aria-hidden="true">`
            : `<span class="rv-avatar rv-avatar-ph" aria-hidden="true"></span>`
        const gear = [
            member.weapon,
            member.detail,
        ].filter(Boolean).map((part) => esc(part)).join(" · ")
        return `<li class="rv-member">
      ${img}
      <span class="rv-member-text">
        <span class="rv-member-name">${esc(member.name)}</span>
        ${gear ? `<span class="rv-member-gear">${gear}</span>` : ""}
      </span>
    </li>`
    }).join("")
    return rows
        ? `<ul class="rv-team">${rows}</ul>`
        : `<p class="rv-empty">无编队数据</p>`
}

/** 转换结果：Buff / 参考线 / 操作块，两边字段与顺序完全一致 */
const renderCompare = (data: ReportViewData): string => {
    const rows = data.compare.slice(0, 3).map((row) =>
        `<li class="rv-row">
      <span class="rv-row-label">${esc(row.label)}</span>
      <span class="rv-row-value">${esc(row.value)}</span>
      ${row.note ? `<span class="rv-row-note">${esc(row.note)}</span>` : ""}
    </li>`
    ).join("")
    const verdictInner = `<div class="rv-verdict ${
        data.verdictOk ? "is-ok" : "is-bad"
    }">
    <span class="rv-verdict-pill">${esc(data.verdictLabel)}</span>
    <p class="rv-verdict-headline">${esc(data.verdictHeadline)}</p>
  </div>
  <ul class="rv-rows">${rows}</ul>`
    return verdictInner
}

/** 作者备注：保留换行，空备注落占位文案 */
const renderAuthorNote = (note: unknown): string => {
    const text = String(note ?? "").trim()
    return `<blockquote class="rv-note${text ? "" : " is-empty"}">
    <p class="rv-note-text">${esc(text || EMPTY_AUTHOR_NOTE)}</p>
  </blockquote>`
}

export const renderReportView = (data: ReportViewData): string => {
    const [leftName, rightName] = data.cardNames
    // 第三张卡片的叠底立绘固定取三号位角色（缺位时由页面调色板兜底）
    const thirdName = data.team[2]?.name ?? ""
    const cards = [
        renderCard("01", "编队详情", leftName, "left", renderTeam(data.team)),
        renderCard(
            "02",
            "鸣潮屋和椰果工具箱对比",
            rightName,
            "right",
            renderCompare(data),
        ),
        renderCard("03", "作者备注", thirdName, "left", renderAuthorNote(data.authorNote)),
    ].join("\n")

    const meta = data.meta.map((item) => `<span>${item}</span>`).join("")
    const paintNames = [leftName, rightName, data.team[0]?.name ?? ""].filter(Boolean)

    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(data.title)} · 转换报告</title>
<style>${STYLES}\n${ART_CSS}</style>
</head>
<body>
<div class="rv-page"${paletteAttr(paintNames, 3)}>
  <header class="rv-head pop">
    <p class="rv-kicker">${esc(data.kicker)}</p>
    <h1 class="rv-title">${esc(data.title)}</h1>
    <div class="rv-meta">${meta}</div>
    <span class="rv-head-rule" aria-hidden="true"></span>
  </header>
  <main class="rv-cards">
${cards}
  </main>
  <footer class="rv-foot"><span>鸣算屋 → 椰果工具箱 · 转换报告</span><span>${esc(
        data.code
    )}</span></footer>
</div>
<script>${ART_PAINT_SCRIPT}</script>
</body>
</html>`
}

const STYLES = `
:root{color-scheme:light dark;--rv-bg:#f4f1ea;--rv-card:#fffdf8;--rv-ink:#1c1b19;--rv-ink2:#6b6459;--rv-ink3:#9a9184;--rv-rule:#e6dfd2;--rv-ok:#1f7249;--rv-bad:#a5372d;--rv-sans:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;}
@media(prefers-color-scheme:dark){:root{--rv-bg:#111214;--rv-card:#1b1c20;--rv-ink:#efeae2;--rv-ink2:#b3aa9d;--rv-ink3:#847c72;--rv-rule:#31333a;--rv-ok:#7ccf9a;--rv-bad:#f08a80;}}
*{box-sizing:border-box}
body{margin:0;background:var(--rv-bg);color:var(--rv-ink);font-family:var(--rv-sans);font-size:16px;line-height:1.6;-webkit-font-smoothing:antialiased}
.rv-page{max-width:1000px;margin:0 auto;padding:clamp(24px,5vw,56px) clamp(16px,4vw,32px) 72px;position:relative}
code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.86em;background:color-mix(in srgb,var(--rv-ink) 7%,transparent);padding:.1em .38em;border-radius:4px}

.rv-head{position:relative;padding:clamp(26px,4vw,44px) clamp(22px,4vw,40px);border-radius:22px;overflow:hidden;isolation:isolate;background:linear-gradient(135deg,color-mix(in srgb,var(--p1) 16%,var(--rv-card)),var(--rv-card) 70%);border:1px solid var(--rv-rule);box-shadow:0 18px 44px -28px color-mix(in srgb,var(--p1) 70%,transparent)}
.rv-head::after{content:"";position:absolute;inset:0;z-index:-1;background:radial-gradient(120% 140% at 92% -10%,color-mix(in srgb,var(--p2) 42%,transparent),transparent 55%),radial-gradient(90% 120% at 4% 110%,color-mix(in srgb,var(--p1) 34%,transparent),transparent 55%)}
.rv-kicker{margin:0 0 12px;font-size:11px;font-weight:700;letter-spacing:.2em;text-transform:uppercase;color:var(--p1)}
.rv-title{margin:0;font-size:clamp(30px,5vw,52px);line-height:1.12;font-weight:750;letter-spacing:-.02em;background:linear-gradient(115deg,var(--p1),var(--p2));-webkit-background-clip:text;background-clip:text;color:transparent}
.rv-meta{display:flex;flex-wrap:wrap;gap:8px 18px;margin-top:18px;font-size:13px;color:var(--rv-ink2)}
.rv-meta span+span::before{content:"·";color:var(--rv-ink3);margin-right:18px}
.rv-head-rule{display:block;width:76px;height:4px;margin-top:22px;border-radius:4px;background:linear-gradient(90deg,var(--p1),var(--p2),var(--p3))}

.rv-cards{display:flex;flex-direction:column;gap:24px;margin-top:26px}
.rv-card{position:relative;isolation:isolate;overflow:hidden;border-radius:22px;min-height:210px;background:linear-gradient(135deg,color-mix(in srgb,var(--p1) 10%,var(--rv-card)),var(--rv-card) 62%);border:1px solid var(--rv-rule);box-shadow:0 16px 40px -30px color-mix(in srgb,var(--p1) 80%,transparent)}
.rv-card::before{content:"";position:absolute;inset:0 auto 0 0;width:5px;background:linear-gradient(180deg,var(--p1),var(--p2),var(--p3));z-index:3}
.rv-right::before{inset:0 0 0 auto}
.rv-card-body{position:relative;z-index:2;padding:clamp(22px,3vw,34px)}
.rv-left .rv-card-body{margin-left:40%;text-align:right}
.rv-right .rv-card-body{margin-right:40%;text-align:left}
.rv-card-head{display:flex;align-items:center;gap:12px;margin-bottom:16px}
.rv-left .rv-card-head{justify-content:flex-end}
.rv-card-index{font:700 12px ui-monospace,Menlo,monospace;color:var(--rv-card);background:linear-gradient(135deg,var(--p1),var(--p2));border-radius:7px;padding:3px 8px}
.rv-card-label{font-size:14px;font-weight:700;letter-spacing:.04em;color:var(--p1)}

.rv-team{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:10px}
.rv-member{display:flex;align-items:center;gap:12px;padding:9px 13px;border-radius:13px;background:color-mix(in srgb,var(--rv-ink) 3%,transparent);border:1px solid var(--rv-rule)}
.rv-left .rv-member{flex-direction:row-reverse;text-align:right}
.rv-avatar{width:46px;height:46px;flex:none;border-radius:50%;object-fit:cover;object-position:center 14%;background:color-mix(in srgb,var(--p1) 18%,var(--rv-card));border:2px solid color-mix(in srgb,var(--p1) 55%,var(--rv-rule))}
.rv-avatar-ph{border-radius:50%}
.rv-member-text{display:flex;flex-direction:column;min-width:0}
.rv-member-name{font-size:16px;font-weight:650;color:var(--p1)}
.rv-member-gear{font-size:12px;color:var(--rv-ink2);margin-top:2px}

.rv-verdict{margin-bottom:14px;padding:15px 18px;border-radius:14px;border:1px solid var(--rv-rule);border-left:5px solid var(--rv-ok)}
.rv-verdict.is-bad{border-left-color:var(--rv-bad)}
.rv-verdict-pill{display:inline-block;font-size:12px;font-weight:750;letter-spacing:.05em;padding:4px 11px;border-radius:999px;background:var(--rv-ok);color:#fff}
.rv-verdict.is-bad .rv-verdict-pill{background:var(--rv-bad)}
.rv-verdict-headline{margin:9px 0 0;font-size:14px;color:var(--rv-ink2)}

.rv-rows{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
.rv-row{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px;padding:10px 0;border-bottom:1px solid var(--rv-rule)}
.rv-row:last-child{border-bottom:0}
.rv-row-label{font-size:13px;color:var(--rv-ink2);min-width:96px}
.rv-row-value{font-size:21px;font-weight:750;font-variant-numeric:tabular-nums;color:var(--p1)}
.rv-row-note{font-size:12px;color:var(--rv-ink3)}
.rv-empty{color:var(--rv-ink3);font-size:14px}

.rv-note{position:relative;margin:0;padding:12px 20px 20px;border-radius:16px;background:linear-gradient(135deg,color-mix(in srgb,var(--p1) 8%,var(--rv-card)),var(--rv-card) 72%);border:1px solid var(--rv-rule);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--p1) 8%,transparent);overflow:hidden}
.rv-note::before{content:"“";display:block;height:26px;font:700 52px/0.8 Georgia,"Times New Roman",serif;color:color-mix(in srgb,var(--p1) 42%,transparent);text-align:right;pointer-events:none;user-select:none}
.rv-note::after{content:"";position:absolute;right:0;bottom:0;width:42%;height:3px;background:linear-gradient(90deg,transparent,var(--p1),var(--p2));opacity:.65}
.rv-note-text{position:relative;z-index:1;margin:4px 0 0;font-size:15px;line-height:1.85;color:var(--rv-ink);white-space:pre-wrap;overflow-wrap:anywhere;text-align:left}
.rv-note.is-empty .rv-note-text{color:var(--rv-ink3);font-size:14px}

.rv-foot{display:flex;justify-content:space-between;gap:12px;margin-top:34px;padding-top:20px;border-top:1px solid var(--rv-rule);font-size:12px;color:var(--rv-ink3)}

.pop{animation:rv-pop .5s cubic-bezier(.22,1,.36,1) both}
@keyframes rv-pop{from{opacity:0;transform:translateY(18px)}to{opacity:1;transform:none}}
@media(prefers-reduced-motion:reduce){.pop{animation:none}}
@media(max-width:640px){
  .rv-left .rv-card-body,.rv-right .rv-card-body{margin-left:0;margin-right:0;text-align:left}
  .rv-left .rv-card-head{justify-content:flex-start}
  .rv-left .rv-member{flex-direction:row;text-align:left}
  .rv-card .art-figure{opacity:.26;width:60%}
}
`
