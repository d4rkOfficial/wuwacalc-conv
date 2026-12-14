/// <reference lib="deno.ns" />
import { deepStrictEqual, strictEqual } from "node:assert/strict"
import { handleListProjects } from "./convert-project-list.ts"

const assertEquals = (actual: unknown, expected: unknown, msg = "") =>
    deepStrictEqual(actual, expected, msg)
const assert = (ok: boolean, msg = "") => strictEqual(ok, true, msg)

const realFetch = globalThis.fetch
const testEnv = {
    WUWACALC_API_BASE: "https://wuwacalc.cn",
    WUWACALC_V2_BASE: "https://wuwacalc.cn",
} as const

const v1Item = (code: string, updated: string) => ({
    id: code,
    share_code: code,
    title: `v1 ${code}`,
    summary: { memberNames: ["秧秧"], axisDuration: 100, teamDps: 1000 },
    fork_count: 3,
    approved_at: updated,
    profiles: { display_name: "作者" },
})

const v2Catalog = {
    version: 1,
    schemes: [
        {
            code: "MC-V2AAA",
            title: "v2 方案",
            author: "tta",
            ranking: { axisKind: "loop", sourceUpdatedAt: "2026-11-01T00:00:00.000Z" },
            tiers: [
                {
                    key: "MC-V2AAA/base",
                    title: "v2 方案 base",
                    team: [{ name: "心", weapon: "玉阙玄华", chain: 0, refinement: 1 }],
                    total: 100000,
                    duration: 25,
                },
            ],
        },
    ],
}

const jsonRes = (body: unknown) =>
    new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
    })

/** stub：v1 `/api/public-schemes` 与 v2 catalog 分别返回 */
const stub = (v1Items: unknown[], v1Total: number, v2Ok = true) => {
    const calls: string[] = []
    globalThis.fetch = ((input: RequestInfo | URL) => {
        const url = String(input)
        calls.push(url)
        if (url.includes("/v2/api/library/catalog.json")) {
            return Promise.resolve(v2Ok ? jsonRes(v2Catalog) : new Response("oops"))
        }
        return Promise.resolve(jsonRes({ items: v1Items, total: v1Total }))
    }) as typeof fetch
    return calls
}

Deno.test("聚合列表：v1 + v2 合并在同一响应，total 为两边之和", async () => {
    const calls = stub([v1Item("MC-V1AAA", "2026-10-01T00:00:00.000Z")], 1)
    try {
        const res = await handleListProjects(
            new URL("https://bridge.example/api/public/projects?page=1&perPage=12"),
            testEnv,
        )
        assertEquals(res.status, 200)
        const body = await res.json() as {
            projects: { code: string }[]
            total: number
            page: number
            perPage: number
        }
        assertEquals(body.total, 2, "v1 1 条 + v2 1 档")
        assertEquals(body.projects.length, 2)
        const codes = body.projects.map((p) => p.code)
        assert(codes.includes("MC-V1AAA"), "含 v1 工程")
        assert(codes.includes("MC-V2AAA__base"), "含 v2 工程（带 tier）")
        assertEquals([body.page, body.perPage], [1, 12])
        assert(calls.some((u) => u.includes("/api/public-schemes?")), "拉了 v1")
        assert(calls.some((u) => u.includes("/v2/api/library/catalog.json")), "拉了 v2")
    } finally {
        globalThis.fetch = realFetch
    }
})

Deno.test("聚合列表：跨页统一分页，page/perPage 生效", async () => {
    stub([
        v1Item("MC-V1AAA", "2026-10-01T00:00:00.000Z"),
        v1Item("MC-V1BBB", "2026-09-01T00:00:00.000Z"),
    ], 2)
    try {
        const res = await handleListProjects(
            new URL("https://bridge.example/api/public/projects?page=2&perPage=2"),
            testEnv,
        )
        const body = await res.json() as {
            projects: { code: string }[]
            total: number
            page: number
        }
        assertEquals(body.page, 2)
        assertEquals(body.total, 3, "v1 2 + v2 1")
        assertEquals(body.projects.length, 1, "第 2 页只剩 1 条")
    } finally {
        globalThis.fetch = realFetch
    }
})

Deno.test("聚合列表：v1 挂掉时 v2 照常返回，反之亦然", async () => {
    // v1 挂：v2 仍在
    globalThis.fetch = ((input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes("/v2/api/library/catalog.json")) return Promise.resolve(jsonRes(v2Catalog))
        return Promise.resolve(new Response("bad", { status: 502 }))
    }) as typeof fetch
    try {
        const res = await handleListProjects(
            new URL("https://bridge.example/api/public/projects"),
            testEnv,
        )
        assertEquals(res.status, 200)
        const body = await res.json() as { projects: { code: string }[]; total: number }
        assertEquals(body.total, 1)
        assertEquals(body.projects[0].code, "MC-V2AAA__base")
    } finally {
        globalThis.fetch = realFetch
    }

    // v2 挂：v1 仍在
    stub([v1Item("MC-V1AAA", "2026-10-01T00:00:00.000Z")], 1, false)
    try {
        const res = await handleListProjects(
            new URL("https://bridge.example/api/public/projects"),
            testEnv,
        )
        assertEquals(res.status, 200)
        const body = await res.json() as { projects: { code: string }[]; total: number }
        assertEquals(body.total, 1)
        assertEquals(body.projects[0].code, "MC-V1AAA")
    } finally {
        globalThis.fetch = realFetch
    }
})

Deno.test("路由：/api/v2/projects 已移除（404）", async () => {
    const mod = (await import("./mod.ts")).default
    const res = await mod.fetch(
        new Request("https://bridge.example/api/v2/projects", { method: "GET" }),
        testEnv,
    )
    assertEquals(res.status, 404)
})
