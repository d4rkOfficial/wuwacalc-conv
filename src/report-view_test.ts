/// <reference lib="deno.ns" />
import { strictEqual } from "node:assert/strict"
import { renderReportView, type ReportViewData } from "./report-view.ts"

const assert = (ok: boolean, message = "") => strictEqual(ok, true, message)

/** 同一份模型，只改版本号 —— 渲染出的「数据类型」结构必须一模一样 */
const baseData = (version: "v1" | "v2"): ReportViewData => ({
    version,
    kicker: "WUWACALC → COCONUT / CONVERSION AUDIT",
    title: "示例方案",
    code: "MC-TEST",
    meta: ["分享码 <code>MC-TEST</code>", "2026-01-01"],
    team: [
        { name: "今汐", weapon: "时和岁丰", detail: "链 6 · 精 5" },
        { name: "长离", weapon: "彤管", detail: "链 2" },
        { name: "折枝", weapon: "千古流洄", detail: "精 3" },
    ],
    verdictLabel: "总伤一致",
    verdictOk: true,
    verdictHeadline: "鸣潮屋 1,000 vs 椰果工具箱 1,000（偏差 0.0000%）",
    compare: [
        { label: "Buff 实例", value: "12 个", note: "拉表阶段提取" },
        { label: "参考线", value: "30 条", note: "原时间线保留" },
        { label: "操作块", value: "18 个", note: "按键反查 · 不改伤害" },
    ],
    cardNames: ["今汐", "长离"],
    authorNote: "第一行备注\n第二行备注",
})

Deno.test("统一报告视图：v1 / v2 卡片数据类型一模一样", () => {
    const v1 = renderReportView(baseData("v1"))
    const v2 = renderReportView(baseData("v2"))

    // 抽两张卡的标签：完全相同且与版本无关
    const labels = (html: string) =>
        [...html.matchAll(/class="rv-card-label">([^<]+)</g)].map((m) => m[1])
    assert(
        JSON.stringify(labels(v1)) === JSON.stringify(labels(v2)),
        "v1/v2 卡片标签一致",
    )
    strictEqual(labels(v1).join("|"), "编队详情|鸣潮屋和椰果工具箱对比|作者备注")

    // 对比卡三行标签与顺序：完全相同
    const cmp = (html: string) =>
        [...html.matchAll(/class="rv-row-label">([^<]+)</g)].map((m) => m[1])
    assert(
        JSON.stringify(cmp(v1)) === JSON.stringify(cmp(v2)),
        "v1/v2 对比行一致",
    )
    strictEqual(cmp(v1).join("|"), "Buff 实例|参考线|操作块")
})

Deno.test("统一报告视图：编队详情三行且每行有角色头像", () => {
    const html = renderReportView(baseData("v1"))
    const members = (html.match(/class="rv-member"/g) ?? []).length
    strictEqual(members, 3, "编队三行")
    const avatars = (html.match(/class="rv-avatar"/g) ?? []).length
    strictEqual(avatars, 3, "每行一个头像")
    assert(html.includes("/IconRoleHead256/"), "头像用真实头像资源")
})

Deno.test("统一报告视图：整页不出现『官方』且无下载链接", () => {
    for (const version of ["v1", "v2"] as const) {
        const html = renderReportView(baseData(version))
        assert(!html.includes("官方"), `${version} 无『官方』`)
        assert(!html.includes("/download"), `${version} 无下载链接`)
    }
})

Deno.test("统一报告视图：三张卡片立绘左 / 右 / 左", () => {
    const html = renderReportView(baseData("v1"))
    assert(html.includes("rv-left"), "左卡")
    assert(html.includes("rv-right"), "右卡")
    const sides = (html.match(/class="rv-card rv-(left|right)/g) ?? []).map((m) =>
        m.includes("left") ? "L" : "R"
    )
    strictEqual(sides.join(""), "LRL")
})

Deno.test("统一报告视图：作者备注卡叠底三号位角色、位于左侧", () => {
    const html = renderReportView(baseData("v1"))
    const cards = html.split('<section class="rv-card').slice(1)
    strictEqual(cards.length, 3, "共三张卡片")
    const noteCard = cards[2]
    assert(noteCard.includes("rv-left"), "备注卡位于左侧")
    assert(noteCard.includes("rv-card-index\">03"), "编号 03")
    assert(noteCard.includes("rv-card-label\">作者备注"), "标题作者备注")
    // 叠底立绘取三号位角色（折枝）
    assert(noteCard.includes('data-palette="折枝"'), "叠底取三号位角色")
})

Deno.test("统一报告视图：作者备注保留换行、转义特殊字符", () => {
    const html = renderReportView(baseData("v1"))
    assert(html.includes("第一行备注\n第二行备注"), "保留换行（CSS pre-wrap）")
    const risky = renderReportView({
        ...baseData("v1"),
        authorNote: "<script>alert(1)</script>",
    })
    assert(!risky.includes("<script>alert(1)</script>"), "备注需转义")
    assert(risky.includes("&lt;script&gt;alert(1)&lt;/script&gt;"))
})

Deno.test("统一报告视图：作者没写备注时用占位文案", () => {
    for (const note of [undefined, "", "   "]) {
        const html = renderReportView({ ...baseData("v1"), authorNote: note })
        assert(html.includes("作者很懒，没写备注。"), "空备注显示占位文案")
        assert(html.includes("rv-note is-empty"), "空备注样式")
    }
})
