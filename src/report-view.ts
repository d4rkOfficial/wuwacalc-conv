/**
 * 统一报告视图：v1 与 v2 报告页共用同一套设计与同一段渲染逻辑，
 * 保证「新旧报告页完全一致」——不会再出现两份各自的 HTML/CSS。
 *
 * 版面：
 * - 报告头（两边共通）：kicker / 标题 / 元信息 / 一致性徽章，背景叠三色渐变；
 * - 其下依次三张卡片：编队详情 / 一致性 / 统计明细；
 * - 每张卡片一张角色立绘叠底，位置左 / 右 / 左，正文文字贴对侧；
 * - 卡片配色由该角色立绘运行时取色（--p1/--p2/--p3）驱动；
 * - 不含任何下载链接。
 */

import { ART_CSS, ART_PAINT_SCRIPT, artFigure, paletteAttr } from "./portrait-art.ts"

export interface ReportTeamMember {
    name: string
    weapon?: string
    detail?: string
}

export interface ReportRow {
    label: string
    value: string
    note?: string
    ok?: boolean
}

export interface ReportViewData {
    version: "v1" | "v2"
    kicker: string
    title: string
    code: string
    meta: string[]
    team: ReportTeamMember[]
    /** 一致性卡片的大标题，例如「总伤一致」 */
    verdictLabel: string
    verdictOk: boolean
    verdictHeadline: string
    consistency: ReportRow[]
    stats: ReportRow[]
    /** 三张卡片的角色，分别对应左 / 右 / 左 */
    cardNames: [string, string, string]
}

const esc = (value: unknown): string =>
    String(value ?? "").replace(/[&<>"']/g, (c) =>
        (({
            "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
        }) as Record<string, string>)[c] ?? c
    )

const renderRows = (rows: ReportRow[], maxRows = 12): string => {
    if (!rows.length) return `<p class="rv-empty">无数据</p>`
    const shown = rows.slice(0, maxRows)
    const rest = rows.length - shown.length
    const items = shown.map((row) => {
        const flag = row.ok === undefined
            ? ""
            : ` data-ok="${row.ok ? "1" : "0"}"`
        return `<li class="rv-row"${flag}><span class="rv-row-label">${
            esc(row.label)
        }</span><span class="rv-row-value">${esc(row.value)}</span>${
            row.note
                ? `<span class="rv-row-note">${esc(row.note)}</span>`
                : ""
        }</li>`
    }).join("")
    const more = rest > 0
        ? `<li class="rv-row rv-more"><span class="rv-row-label">其余 ${rest} 项</span><span class="rv-row-note">已折叠以保持卡片紧凑</span></li>`
        : ""
    return `<ul class="rv-rows">${items}${more}</ul>`
}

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

export const renderReportView = (data: ReportViewData): string => {
    const [leftName, rightName, thirdName] = data.cardNames

    const teamRows = data.team.length
        ? `<ul class="rv-team">${
            data.team.map((member, i) => `<li class="rv-member">
        <span class="rv-member-no">${String(i + 1).padStart(2, "0")}</span>
        <span class="rv-member-name">${esc(member.name)}</span>
        ${
            member.weapon
                ? `<span class="rv-member-weapon">${esc(member.weapon)}</span>`
                : ""
        }
        ${
            member.detail
                ? `<span class="rv-member-detail">${esc(member.detail)}</span>`
                : ""
        }
      </li>`).join("")
        }</ul>`
        : `<p class="rv-empty">无编队数据</p>`

    const verdictInner = `<div class="rv-verdict ${
        data.verdictOk ? "is-ok" : "is-bad"
    }">
    <span class="rv-verdict-pill">${esc(data.verdictLabel)}</span>
    <p class="rv-verdict-headline">${esc(data.verdictHeadline)}</p>
  </div>
  ${renderRows(data.consistency)}`

    const cards = [
        renderCard("01", "编队详情", leftName, "left", teamRows),
        renderCard("02", "一致性", rightName, "right", verdictInner),
        renderCard("03", "统计明细", thirdName, "left", renderRows(data.stats)),
    ].join("\n")

    const meta = data.meta.map((item) => `<span>${item}</span>`).join("")

    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(data.title)} · 转换报告</title>
<style>${STYLES}\n${ART_CSS}</style>
</head>
<body>
<div class="rv-page"${paletteAttr([leftName, rightName, thirdName], 3)}>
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
.rv-card-label{font-size:14px;font-weight:700;letter-spacing:.06em;color:var(--p1)}

.rv-team,.rv-rows{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:9px}
.rv-member{display:grid;grid-template-columns:34px 1fr auto;align-items:center;gap:6px 12px;padding:11px 14px;border-radius:12px;background:color-mix(in srgb,var(--rv-ink) 3%,transparent);border:1px solid var(--rv-rule)}
.rv-left .rv-member{grid-template-columns:auto 1fr 34px}
.rv-member-no{font:700 11px ui-monospace,Menlo,monospace;color:var(--rv-ink3)}
.rv-member-name{font-size:16px;font-weight:650;color:var(--p1)}
.rv-member-weapon,.rv-member-detail{font-size:12px;color:var(--rv-ink2)}
.rv-member-weapon{grid-column:2}.rv-member-detail{grid-column:2}
.rv-left .rv-member-weapon,.rv-left .rv-member-detail{grid-column:2}

.rv-verdict{margin-bottom:16px;padding:16px 18px;border-radius:14px;border:1px solid var(--rv-rule);border-left:5px solid var(--rv-ok)}
.rv-verdict.is-bad{border-left-color:var(--rv-bad)}
.rv-verdict-pill{display:inline-block;font-size:12px;font-weight:750;letter-spacing:.05em;padding:4px 11px;border-radius:999px;background:var(--rv-ok);color:#fff}
.rv-verdict.is-bad .rv-verdict-pill{background:var(--rv-bad)}
.rv-verdict-headline{margin:10px 0 0;font-size:15px;color:var(--rv-ink2)}

.rv-row{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px;padding:10px 0;border-bottom:1px solid var(--rv-rule)}
.rv-row:last-child{border-bottom:0}
.rv-row-label{font-size:13px;color:var(--rv-ink2);min-width:112px}
.rv-row-value{font-size:19px;font-weight:700;font-variant-numeric:tabular-nums;color:var(--p1)}
.rv-row-note{font-size:12px;color:var(--rv-ink3)}
.rv-row[data-ok="1"] .rv-row-value{color:var(--rv-ok)}
.rv-row[data-ok="0"] .rv-row-value{color:var(--rv-bad)}
.rv-left .rv-row{justify-content:flex-end}
.rv-empty{color:var(--rv-ink3);font-size:14px}

.rv-foot{display:flex;justify-content:space-between;gap:12px;margin-top:34px;padding-top:20px;border-top:1px solid var(--rv-rule);font-size:12px;color:var(--rv-ink3)}

.pop{animation:rv-pop .5s cubic-bezier(.22,1,.36,1) both}
@keyframes rv-pop{from{opacity:0;transform:translateY(18px)}to{opacity:1;transform:none}}
@media(prefers-reduced-motion:reduce){.pop{animation:none}}
@media(max-width:640px){
  .rv-left .rv-card-body,.rv-right .rv-card-body{margin-left:0;margin-right:0;text-align:left}
  .rv-left .rv-card-head{justify-content:flex-start}
  .rv-card .art-figure{opacity:.26;width:60%}
  .rv-left .rv-row{justify-content:flex-start}
}
`
