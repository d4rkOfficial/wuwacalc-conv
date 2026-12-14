/// <reference lib="deno.ns" />
import { deepStrictEqual, strictEqual } from "node:assert/strict"
import {
    authorLabel,
    escapeHtml,
    formatCompact,
    formatDate,
    handleHome,
    renderHomePage,
    reportHrefOf,
    toHomeProject,
    toV2HomeProject,
    type PlazaVersion,
} from "./home.ts"
import { handleUsageImage } from "./home-usage.ts"
import { USAGE_IMAGE_PATHS, USAGE_IMAGES } from "./usage-images.ts"

const assertEquals = (actual: unknown, expected: unknown, message = "") =>
    deepStrictEqual(actual, expected, message)
const assert = (ok: boolean, message = "") => strictEqual(ok, true, message)

const realFetch = globalThis.fetch
let calls: string[] = []

const stubUpstream = (impl: (url: string) => Response | Promise<Response>) => {
    calls = []
    globalThis.fetch = ((input: RequestInfo | URL) => {
        const url = String(input)
        calls.push(url)
        return Promise.resolve(impl(url))
    }) as typeof fetch
}

const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json; charset=utf-8" },
    })

const testEnv = {
    WUWACALC_API_BASE: "https://wuwacalc.cn",
    WUWACALC_V2_BASE: "https://wuwacalc.cn",
} as const

const upstreamItem = {
    id: "0c733702-4efc-4cac-9729-3a21b5c0c44b",
    share_code: "MC-HYWBJ2",
    title: "顶配秧千穗·椰果最高的山",
    description: "椰果界最高的山属于是。",
    tags: ["全局轴"],
    summary: {
        teamDps: 608072.87,
        axisDuration: 120,
        monsterLevel: 100,
        monsterRes: 20,
        teamConfig: "6+5",
        memberNames: ["秧秧·玄翎", "穗穗", "莫特斐"],
        memberConfigs: ["6+5", "0+1", "3+1"],
    },
    fork_count: 46,
    approved_at: "2026-10-08T11:26:11.661+00:00",
    updated_at: "2026-10-08T11:26:11.661+00:00",
    profiles: { display_name: "南边" },
}

const v2Catalog = {
    version: 1,
    schemes: [{
        code: "MC-23GLXE",
        title: "心灯卜双延心流程",
        author: "tta",
        description: "参考流程",
        ranking: { axisKind: "loop", entryType: "表级14词条", sourceUpdatedAt: "2026-10-21T00:00:00.000Z" },
        tiers: [{
            key: "MC-23GLXE/base",
            title: "心灯卜双延心流程",
            group: "dual",
            team: [
                { id: "1311", name: "心", weapon: "玉阙玄华", chain: 0, refinement: 1 },
                { id: "1504", name: "灯灯", weapon: "异响空灵", chain: 6, refinement: 5 },
                { id: "1307", name: "卜灵", weapon: "奇幻变奏", chain: 6, refinement: 5 },
            ],
            total: 1844682,
            duration: 25,
            ranking: { entryType: "表级14词条" },
        }],
    }],
    roster: {},
}

const sampleV1 = {
    order: "01", title: "顶配秧千穗", author: "南边", code: "MC-HYWBJ2",
    reportHref: "/share/MC-HYWBJ2", version: "v1" as PlazaVersion,
    names: ["秧秧·玄翎"], tags: ["全局轴"], downloads: 46,
    createdAt: "2026-10-08T11:26:11.661+00:00", dps: 608072.87, duration: 120,
    level: 100, res: 20, config: "6+5", description: "椰果界最高的山属于是。",
}
const sampleV2 = {
    order: "01", title: "心灯卜双延心流程", author: "tta", code: "MC-23GLXE__base",
    reportHref: "/share/v2/MC-23GLXE__base", version: "v2" as PlazaVersion,
    names: ["心", "灯灯", "卜灵"], tags: ["循环轴"], downloads: 0,
    createdAt: "2026-10-21T00:00:00.000Z", dps: 73787.28, duration: 25,
    level: 0, res: 0, config: "0+1 / 6+5 / 6+5", description: "参考流程",
}

// ── 格式化 ────────────────────────────────────────────────────────────────────

Deno.test("首页：HTML 转义覆盖五个危险字符", () => {
    assertEquals(
        escapeHtml(`<script>"x"&'y'</script>`),
        "&lt;script&gt;&quot;x&quot;&amp;&#39;y&#39;&lt;/script&gt;",
    )
})

Deno.test("首页：大数字压缩成万 / 亿，非法值给占位符", () => {
    assertEquals(formatCompact(608_072.87), "60.8 万")
    assertEquals(formatCompact(72_968_744), "7,296.9 万")
    assertEquals(formatCompact(123_456_789), "1.2 亿")
    assertEquals(formatCompact(842), "842")
    assertEquals(formatCompact(0), "—")
    assertEquals(formatCompact(Number.NaN), "—")
})

Deno.test("首页：时间只取日期，非法时间给占位符", () => {
    assertEquals(formatDate("2026-10-08T11:26:11.661+00:00"), "2026-10-08")
    assertEquals(formatDate("not-a-date"), "—")
    assertEquals(formatDate(new Date(0).toISOString()), "—")
})

Deno.test("首页：作者标注 v1@ / v2@", () => {
    assertEquals(authorLabel("v1", "南边"), "v1@南边")
    assertEquals(authorLabel("v2", "tta"), "v2@tta")
})

Deno.test("首页：报告路径按版本区分", () => {
    assertEquals(reportHrefOf("v1", "MC-A"), "/share/MC-A")
    assertEquals(reportHrefOf("v2", "MC-A__base"), "/share/v2/MC-A__base")
})

// ── 视图模型 ──────────────────────────────────────────────────────────────────

Deno.test("首页：v1 卡片显示全队链阶，并优先用全队 0+1 变体的 DPS", () => {
    const item = {
        share_code: "MC-VH56VG", title: "景月守4盾20Z全局",
        summary: {
            teamDps: 451567.66795833333, teamTotal: 54188120.155, axisDuration: 120,
            teamConfig: "6+5", memberNames: ["景燃", "尤诺", "守岸人"],
            memberConfigs: ["6+5", "6+5", "6+5"],
            configVariants: [
                { key: "6+5|6+5|6+5", memberConfigs: ["6+5", "6+5", "6+5"], teamDps: 451567, teamTotal: 54188120, axisDuration: 120 },
                { key: "0+1|0+1|0+1", memberConfigs: ["0+1", "0+1", "0+1"], teamDps: 106207.19416666667, teamTotal: 12744863, axisDuration: 120 },
            ],
        },
        profiles: { display_name: "南边" },
    } as never
    const project = toHomeProject(item, 1)
    assertEquals(project.config, "0+1 / 0+1 / 0+1")
    assertEquals(project.dps, 106207.19416666667)
    assertEquals(project.version, "v1")
    assert(project.reportHref.startsWith("/share/"), "v1 报告路径")
})

Deno.test("首页：v2 卡片取 tier 的队伍 / 总伤 / 轴长，DPS 现算", () => {
    const project = toV2HomeProject(
        v2Catalog.schemes[0] as never,
        v2Catalog.schemes[0].tiers[0] as never,
        0,
    )
    assertEquals(project.version, "v2")
    assertEquals(project.title, "心灯卜双延心流程")
    assertEquals(project.names, ["心", "灯灯", "卜灵"])
    assertEquals(project.duration, 25)
    // 1844682 / 25 = 73787.28
    assertEquals(Math.round(project.dps), 73787)
    assertEquals(project.code, "MC-23GLXE__base")
    assertEquals(project.reportHref, "/share/v2/MC-23GLXE__base")
    assertEquals(project.config, "0+1 / 6+5 / 6+5")
})

// ── 渲染 ──────────────────────────────────────────────────────────────────────

Deno.test("首页：两个广场都在，标题分别是 v1 / v2 鸣算屋", () => {
    const html = renderHomePage({
        v1Projects: [sampleV1], v1Total: 128,
        v2Projects: [sampleV2], v2Total: 170,
    })
    assert(html.includes('id="plaza-v1"'), "应当有 v1 广场")
    assert(html.includes('id="plaza-v2"'), "应当有 v2 广场")
    assert(html.includes("<h2>v1 鸣算屋</h2>"), "v1 广场标题")
    assert(html.includes("<h2>v2 鸣算屋</h2>"), "v2 广场标题")
    assert(html.includes("128"), "v1 总数")
    assert(html.includes("170"), "v2 总数")
})

Deno.test("首页：作者标注 v1@ / v2@，卡片链到对应报告", () => {
    const html = renderHomePage({
        v1Projects: [sampleV1], v2Projects: [sampleV2],
    })
    assert(html.includes("v1@南边"), "v1 作者标注")
    assert(html.includes("v2@tta"), "v2 作者标注")
    assert(html.includes('href="/share/MC-HYWBJ2"'), "v1 报告链接")
    assert(html.includes('href="/share/v2/MC-23GLXE__base"'), "v2 报告链接")
})

Deno.test("首页：不展示任何使用方法截图（无 usage-figure）", () => {
    const html = renderHomePage({ v1Projects: [], v2Projects: [] })
    assert(!html.includes("usage-figure"), "不应有 usage-figure")
    assert(!html.includes(USAGE_IMAGE_PATHS.dark), "不应引用暗色截图")
    assert(!html.includes(USAGE_IMAGE_PATHS.light), "不应引用亮色截图")
    assert(!html.includes("usage-layout"), "不应有图文双列布局")
})

Deno.test("首页：卡片右上角为三角色的圆形头像，不再是单个立绘", () => {
    const html = renderHomePage({
        v1Projects: [{
            ...sampleV1,
            names: ["秧秧·玄翎", "穗穗", "莫特斐", "今汐"],
        }],
        v2Projects: [],
    })
    const card = /<a class="card pop"[\s\S]*?<\/a>/.exec(html)?.[0] ?? ""
    assert(card.includes('class="card-avatars"'), "三头像容器")
    assertEquals((card.match(/class="card-avatar"/g) ?? []).length, 3, "三个头像")
    assert(card.includes("/IconRoleHead256/"), "头像是头像资源 URL")
    assert(!card.includes("card-portrait"), "不再用单立绘角标")
    assert(!card.includes("/IconRolePile/"), "卡片内不引用立绘大图")
})

Deno.test("首页：背景两个角色可由 bgNames 指定，随机时多次渲染会变化", () => {
    const fixed = renderHomePage({
        v1Projects: [], v2Projects: [], bgNames: ["今汐", "长离"],
    })
    assert(fixed.includes('data-palette="今汐|长离"'), "取色作用域为指定两角色")
    assert(fixed.includes("T_IconRole_Pile_jinxi_UI.webp"), "左下立绘=今汐")
    assert(fixed.includes("T_IconRole_Pile_changli_UI.webp"), "右下立绘=长离")
    const combos = new Set<string>()
    for (let i = 0; i < 12; i++) {
        const html = renderHomePage({ v1Projects: [], v2Projects: [] })
        const m = /data-palette="([^"]+)"/.exec(html)
        if (m) combos.add(m[1])
    }
    assert(combos.size > 1, "不固定时多次渲染出现不同角色组")
})

Deno.test("首页：次级标题栏未吸顶常规宽度、吸顶才通栏、实心不透背景", () => {
    const html = renderHomePage({ v1Projects: [], v2Projects: [] })
    assert(
        !html.includes("color-mix(in srgb, var(--paper) 94%, transparent)"),
        "标题栏不再半透明",
    )
    // 背景挪到 .plaza-head-surface，实心不透明
    assert(
        /\.plaza-head-surface \{[^}]*background: var\(--paper\);/.test(html),
        "标题栏背景层实心不透明",
    )
    // sticky 容器保持常规宽度：head 自身不再带负 margin 通栏
    assert(
        !/\.plaza-head \{[^}]*margin: 0 calc\(50% - 50vw\)/.test(html),
        "未吸顶时标题栏保持常规宽度（与卡片对齐）",
    )
    assert(
        /\.plaza-head \{[^}]*position: sticky; top: 0; z-index: 40;/.test(html),
        "标题栏滚动贴顶（top:0，层级高于导航）",
    )
    // 通栏只在吸顶（stuck:top）时通过 surface 负 margin 实现
    assert(
        /@container scroll-state\(stuck: top\) \{[^}]*\.plaza-head-surface \{ margin: 0 calc\(50% - 50vw\)/.test(html),
        "仅吸顶时标题栏通栏铺满",
    )
    // 三处标题栏都有背景层包裹
    assert(
        (html.match(/class="plaza-head-surface"/g) ?? []).length >= 3,
        "所有次级标题栏都有背景层",
    )
})

Deno.test("首页：上游文本一律转义，不给注入留口子", () => {
    const html = renderHomePage({
        v1Projects: [{
            ...sampleV1,
            title: `<img src=x onerror="alert(1)">`,
            author: "<b>作者</b>",
            names: ["<i>角色</i>"],
            tags: ["</style>"],
            description: "</p><script>alert(2)</script>",
        }],
    })
    assert(!html.includes("<img src=x"), "标题里的标签必须被转义")
    assert(!html.includes("<b>作者</b>"), "作者里的标签必须被转义")
    assert(!html.includes("<i>角色</i>"), "角色名里的标签必须被转义")
    assert(!html.includes("<script>alert(2)"), "描述里的脚本必须被转义")
})

Deno.test("首页：无方案时给空态", () => {
    const html = renderHomePage({ v1Projects: [], v2Projects: [] })
    assertEquals(
        (html.match(/这一页没有方案/g) ?? []).length,
        2,
        "两个广场各一个空态",
    )
})

Deno.test("首页：两侧失败各自显示提示，不影响另一侧", () => {
    const html = renderHomePage({
        v1Projects: [], v2Projects: [sampleV2], error: "v1 上游超时",
    })
    assert(html.includes("v1 上游超时"), "v1 失败原因")
    assert(html.includes("心灯卜双延心流程"), "v2 卡片照常渲染")
    assert(!html.includes("上游暂时不可用v2"), "v2 没报错")
})

Deno.test("首页：样式锚点齐全（滚动贴顶 / 减少动效 / 隐藏滚动条）", () => {
    const html = renderHomePage({ v1Projects: [], v2Projects: [] })
    assert(html.includes("scrollbar-width: none"), "隐藏滚动条")
    assert(html.includes("@keyframes pop-in"), "弹入动画")
    assert(html.includes("@keyframes nav-flip"), "顶栏状态切换")
    assert(html.includes("steps(1, end)"), "瞬间切换")
    assert(html.includes("container-type: scroll-state"), "贴顶容器查询")
    assert(html.includes("prefers-reduced-motion"), "尊重减少动效")
    assert(html.includes("animation-timeline: view()"), "视口弹入")
})

Deno.test("首页：两个按钮链到鸣算屋 v1 / v2 主站", () => {
    const html = renderHomePage({ v1Projects: [], v2Projects: [] })
    const actions = /<div class="hero-actions">([\s\S]*?)<\/div>/.exec(html)?.[1] ?? ""
    assert(actions.includes('href="https://wuwacalc.cn/v2"'), "v2 主站按钮")
    assert(actions.includes('href="https://wuwacalc.cn"'), "v1 主站按钮")
    assert(actions.includes('href="https://wuwa-afyg-tool.200503.xyz"'), "工具箱按钮")
})

// ── 附图（历史路由保留）────────────────────────────────────────────────────────

Deno.test("附图：两张图都能出，且是带长缓存的 JPEG", async () => {
    for (const theme of ["dark", "light"] as const) {
        const res = handleUsageImage(theme)
        assertEquals(res.status, 200)
        assertEquals(res.headers.get("content-type"), "image/jpeg")
        assert((res.headers.get("cache-control") ?? "").includes("immutable"))
        const bytes = new Uint8Array(await res.arrayBuffer())
        assertEquals([...bytes.slice(0, 3)], [0xff, 0xd8, 0xff])
        const expected = Math.floor(USAGE_IMAGES[theme].base64.length * 3 / 4)
        assert(Math.abs(bytes.length - expected) <= 2)
    }
})

// ── 端点 ──────────────────────────────────────────────────────────────────────

Deno.test("首页端点：并行拉 v1 列表 + v2 目录，渲染两个广场", async () => {
    stubUpstream((url) => {
        if (url.includes("/v2/api/library/catalog.json")) return jsonResponse(v2Catalog)
        return jsonResponse({ items: [upstreamItem], total: 128, page: 1, pageSize: 11 })
    })
    try {
        const res = await handleHome(new URL("https://bridge.example/"), testEnv)
        assertEquals(res.status, 200)
        assert((res.headers.get("content-type") ?? "").includes("text/html"))
        assert((res.headers.get("cache-control") ?? "").includes("max-age=60"))
        const html = await res.text()
        assert(html.includes("顶配秧千穗·椰果最高的山"), "v1 方案标题")
        assert(html.includes("心灯卜双延心流程"), "v2 方案标题")
        assert(html.includes("v1@南边"), "v1 作者标注")
        assert(html.includes("v2@tta"), "v2 作者标注")
        assertEquals(calls.length, 2, "一次 v1 + 一次 v2")
        assert(calls.some((u) => u.includes("/api/public-schemes?")), "打到 v1 列表")
        assert(calls.some((u) => u.includes("/v2/api/library/catalog.json")), "打到 v2 目录")
    } finally {
        globalThis.fetch = realFetch
    }
})

Deno.test("首页端点：v1 挂了也照常渲染 v2 广场", async () => {
    stubUpstream((url) => {
        if (url.includes("/v2/api/library/catalog.json")) return jsonResponse(v2Catalog)
        return jsonResponse({ error: "上游访问失败" }, 502)
    })
    try {
        const res = await handleHome(new URL("https://bridge.example/"), testEnv)
        assertEquals(res.status, 200)
        const html = await res.text()
        assert(html.includes("心灯卜双延心流程"), "v2 照常")
        assert(html.includes("上游访问失败"), "v1 失败原因")
    } finally {
        globalThis.fetch = realFetch
    }
})

Deno.test("首页端点：v2 目录不是 JSON 时不抛错，v1 照常", async () => {
    stubUpstream((url) => {
        if (url.includes("/v2/api/library/catalog.json")) {
            return new Response("<html>oops</html>", { headers: { "content-type": "text/html" } })
        }
        return jsonResponse({ items: [upstreamItem], total: 128 })
    })
    try {
        const res = await handleHome(new URL("https://bridge.example/"), testEnv)
        assertEquals(res.status, 200)
        const html = await res.text()
        assert(html.includes("顶配秧千穗·椰果最高的山"), "v1 照常")
        assert(html.includes("不是合法 JSON"), "v2 提示")
    } finally {
        globalThis.fetch = realFetch
    }
})
