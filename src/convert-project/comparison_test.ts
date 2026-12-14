/// <reference lib="deno.ns" />
import { deepStrictEqual, strictEqual } from "node:assert/strict"
import {
    comparisonPointsOfMemberConfigs,
    comparisonPointsOfTiers,
    parseConfigPair,
} from "./comparison.ts"

const assertEquals = (actual: unknown, expected: unknown, message?: string) =>
    deepStrictEqual(actual, expected, message)

Deno.test("对比变体：memberConfigs 解析", () => {
    assertEquals(parseConfigPair("6+5"), { chain: 6, refinement: 5 })
    assertEquals(parseConfigPair(" 2 + 1 "), { chain: 2, refinement: 1 })
    strictEqual(parseConfigPair("6+"), null)
    strictEqual(parseConfigPair(""), null)
})

Deno.test("对比变体：v1 configVariants → 对比点（去重、保持顺序）", () => {
    const points = comparisonPointsOfMemberConfigs([
        { memberConfigs: ["0+1", "0+1", "0+1"] },
        { memberConfigs: ["2+1", "0+1", "0+1"] },
        // 重复项只保留一次
        { memberConfigs: ["2+1", "0+1", "0+1"] },
        { memberConfigs: ["6+5", "2+1", "0+1"] },
        // 解析不了的整条跳过
        { memberConfigs: ["6+x", "0+1", "0+1"] },
        { memberConfigs: [] },
    ])
    assertEquals(points, [
        { chains: [0, 0, 0], refinements: [1, 1, 1] },
        { chains: [2, 0, 0], refinements: [1, 1, 1] },
        { chains: [6, 2, 0], refinements: [5, 1, 1] },
    ])
})

Deno.test("对比变体：站位不足 3 个时按默认值补齐", () => {
    assertEquals(
        comparisonPointsOfMemberConfigs([
            { memberConfigs: ["6+5"] },
            { memberConfigs: ["3+1", "2+3"] },
        ]),
        [
            { chains: [6, 0, 0], refinements: [5, 1, 1] },
            { chains: [3, 2, 0], refinements: [1, 3, 1] },
        ],
    )
})

Deno.test("对比变体：v2 多档 tier → 对比点（去重、默认值）", () => {
    const points = comparisonPointsOfTiers([
        { team: [{ chain: 0, refinement: 1 }, { chain: 0, refinement: 1 }, { chain: 0, refinement: 1 }] },
        { team: [{ chain: 2, refinement: 1 }, { chain: 0, refinement: 1 }, { chain: 0, refinement: 1 }] },
        { team: [{ chain: 2, refinement: 1 }, { chain: 0, refinement: 1 }, { chain: 0, refinement: 1 }] },
        // 缺 refinement 的按 1 补
        { team: [{ chain: 6 }, { chain: 6, refinement: 5 }] },
        { team: [] },
    ])
    assertEquals(points, [
        { chains: [0, 0, 0], refinements: [1, 1, 1] },
        { chains: [2, 0, 0], refinements: [1, 1, 1] },
        { chains: [6, 6, 0], refinements: [1, 5, 1] },
    ])
})
