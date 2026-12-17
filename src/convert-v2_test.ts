/// <reference lib="deno.ns" />
import { deepStrictEqual, strictEqual } from "node:assert/strict"

const assertEquals = (actual: unknown, expected: unknown, message?: string) =>
    deepStrictEqual(actual, expected, message)
import {
    convertV2CatalogToProjectList,
    filterV2Catalog,
    primaryTierOf,
    resolveV2Scheme,
} from "./convert-v2-list.ts"
import {
    convertV2Project,
    fillInferredDamageTypes,
    injectDamageTypes,
    rebindDamageBlocksToOpBlocks,
} from "./convert-v2-project.ts"
import { workshopDamageTypeKey } from "./convert-project/data/damage-types.ts"
import type { WuwaV2Catalog, WuwaV2TimelineData } from "./wuwacalc-v2-types.ts"

const catalog: WuwaV2Catalog = {
    version: 1,
    schemes: [
        {
            code: "MC-AAAAAA",
            title: "方案 A",
            author: "作者甲",
            ranking: {
                axisKind: "loop",
                sourceUpdatedAt: "2026-10-21T00:00:00Z",
            },
            tiers: [
                {
                    key: "MC-AAAAAA/base",
                    title: "方案 A",
                    team: [
                        { name: "心", chain: 0, refinement: 1 },
                        { name: "灯灯", chain: 6, refinement: 5 },
                    ],
                    total: 1844682,
                    duration: 25,
                    ranking: { entryType: "表级14词条" },
                },
                {
                    key: "MC-AAAAAA/xx",
                    title: "方案 A 低配",
                    team: [
                        { name: "心", chain: 0, refinement: 1 },
                    ],
                    total: 900000,
                    duration: 25,
                },
            ],
        },
        {
            code: "MC-BBBBBB",
            title: "全局方案 B",
            author: "作者乙",
            ranking: { axisKind: "global" },
            tiers: [
                {
                    key: "MC-BBBBBB/base",
                    team: [{ name: "赞妮" }],
                    total: 500,
                    duration: 100,
                },
            ],
        },
    ],
}

Deno.test("v2 列表：每个方案合成一张卡，code 带 v2- 前缀", () => {
    const list = convertV2CatalogToProjectList(catalog)
    strictEqual(list.total, 2)
    strictEqual(list.projects.length, 2)
    strictEqual(list.projects[0].code, "v2-MC-AAAAAA")
    strictEqual(list.projects[1].code, "v2-MC-BBBBBB")
    strictEqual(list.projects[0].authorName, "v2@作者甲")
    strictEqual(list.projects[0].title, "方案 A")
    // 代表档取配置最高（灯灯 6+5）的那一档
    deepStrictEqual(list.projects[0].teamPreview?.names, ["心", "灯灯"])
    strictEqual(list.projects[0].teamPreview?.slots[1].chain, 6)
})

Deno.test("v2 列表：分页正确", () => {
    const list = convertV2CatalogToProjectList(catalog, { page: 2, perPage: 1 })
    strictEqual(list.projects.length, 1)
    strictEqual(list.projects[0].code, "v2-MC-BBBBBB")
})

Deno.test("v2 列表：关键词过滤标题 / 作者 / 角色", () => {
    strictEqual(filterV2Catalog(catalog, "灯灯").schemes?.length, 1)
    strictEqual(filterV2Catalog(catalog, "作者乙").schemes?.length, 1)
    strictEqual(filterV2Catalog(catalog, "不存在").schemes?.length, 0)
})

Deno.test("v2 代表档：取配置最高档，供合成工程定位", () => {
    const scheme = catalog.schemes![0]
    strictEqual(primaryTierOf(scheme)?.key, "MC-AAAAAA/base")
    const resolved = resolveV2Scheme(catalog, "MC-AAAAAA")
    strictEqual(resolved?.code, "MC-AAAAAA")
    strictEqual(resolved?.tier, "base")
    strictEqual(resolved?.title, "方案 A")
    strictEqual(resolveV2Scheme(catalog, "不存在"), null)
})

// ── 排轴：伤害块挂无键位操作块，参考线只留时长 ───────────────────────────────

const timeline: WuwaV2TimelineData = {
    refLines: [
        { id: "r0", name: "", pos: 0 },
        { id: "r1", name: "", pos: 120 },
        { id: "r2", name: "+25s", pos: 240, seconds: 25 },
    ],
    opBlocks: [],
    damageBlocks: [
        {
            id: "d0",
            trackIndex: 3,
            sourceType: "ref",
            sourceId: "r0",
            skillHits: [{
                hitName: "普攻一段",
                skillType: "常态攻击",
                ratio: "69.6%",
                element: "导电",
                character: "心",
            }],
            nonDirectEntries: [],
        },
        {
            id: "d1",
            trackIndex: 3,
            sourceType: "ref",
            sourceId: "r1",
            skillHits: [{
                hitName: "共鸣技能",
                skillType: "共鸣技能",
                ratio: "100%",
                element: "导电",
                character: "心",
            }],
            nonDirectEntries: [],
        },
        {
            id: "d2",
            trackIndex: 3,
            sourceType: "ref",
            sourceId: "r1",
            skillHits: [{
                hitName: "重击·雷山",
                skillType: "常态攻击",
                ratio: "80%",
                element: "导电",
                character: "心",
            }],
            nonDirectEntries: [],
        },
    ],
}

Deno.test("v2 排轴：生成无键位操作块，同来源共块，参考线只留时长", () => {
    const out = rebindDamageBlocksToOpBlocks(timeline, [
        { character: "心" },
        { character: "灯灯" },
        { character: "卜灵" },
    ])
    strictEqual(out.opBlocks.length, 2)
    strictEqual(out.opBlocks.every((op) => op.key === ""), true)
    strictEqual(out.opBlocks.every((op) => op.trackIndex === 0), true)
    strictEqual(out.opBlocks[0].desc, "普攻一段")
    strictEqual(out.opBlocks[1].desc, "共鸣技能 · 重击·雷山")
    strictEqual(out.damageBlocks.every((b) => b.sourceType === "op"), true)
    deepStrictEqual(
        out.damageBlocks.map((b) => b.sourceId),
        [out.opBlocks[0].id, out.opBlocks[1].id, out.opBlocks[1].id],
    )
    deepStrictEqual(out.damageBlocks.map((b) => b.id), ["d0", "d1", "d2"])
    // 空名逐技能参考线被丢弃，保留 +25s 线并生成右侧结束线
    deepStrictEqual(out.refLines.map((line) => line.id), ["r2", "right"])
    const endLine = out.refLines[out.refLines.length - 1]
    strictEqual(endLine.name, "结束")
    strictEqual(
        endLine.pos > Math.max(...out.opBlocks.map((op) => op.pos), 240),
        true,
    )
})

Deno.test("v2 排轴：官方自带的带键位 op 块不再沿用，条目 identity 不变", () => {
    const withOps: WuwaV2TimelineData = {
        refLines: [{ id: "r0", pos: 0 }, { id: "r1", pos: 120 }],
        opBlocks: [
            { id: "op1", trackIndex: 0, pos: 120, key: "E", desc: "旧块" },
            { id: "op2", trackIndex: 1, pos: -50, key: "R", desc: "旧块" },
        ],
        damageBlocks: [
            { ...timeline.damageBlocks[0], sourceType: "op", sourceId: "op1" },
            {
                ...timeline.damageBlocks[1],
                sourceType: "op",
                sourceId: "op2",
                skillHits: [{
                    ...timeline.damageBlocks[1].skillHits[0],
                    character: "灯灯",
                }],
            },
        ],
    }
    const out = rebindDamageBlocksToOpBlocks(withOps, [
        { character: "心" },
        { character: "灯灯" },
    ])
    strictEqual(out.opBlocks.length, 2)
    strictEqual(out.opBlocks.every((op) => op.key === ""), true)
    strictEqual(out.damageBlocks[0].sourceType, "op")
    strictEqual(out.damageBlocks[0].sourceId, out.opBlocks[0].id)
    strictEqual(out.damageBlocks[1].sourceId, out.opBlocks[1].id)
    strictEqual(out.opBlocks[0].pos, 120)
    strictEqual(out.opBlocks[1].trackIndex, 1)
    // 原 op 块的按键与备注被清掉
    strictEqual(
        out.opBlocks.some((op) => op.key === "E" || op.key === "Q"),
        false,
    )
    deepStrictEqual(
        out.damageBlocks.map((b) => b.id),
        ["d0", "d1"],
    )
    deepStrictEqual(
        out.damageBlocks[0].skillHits,
        withOps.damageBlocks[0].skillHits,
    )
})

Deno.test("v2 排轴：没有参考线也能生成操作块", () => {
    const alone: WuwaV2TimelineData = {
        refLines: [],
        opBlocks: [{ id: "op", trackIndex: 0, pos: 240, key: "Q", desc: "" }],
        damageBlocks: [{
            id: "d0",
            trackIndex: 3,
            sourceType: "op",
            sourceId: "op",
            skillHits: [],
            nonDirectEntries: [],
        }],
    }
    const out = rebindDamageBlocksToOpBlocks(alone)
    strictEqual(out.opBlocks.length, 1)
    strictEqual(out.damageBlocks[0].sourceType, "op")
    strictEqual(out.damageBlocks[0].sourceId, out.opBlocks[0].id)
    strictEqual(out.opBlocks[0].desc, "")
})

Deno.test("v2 工程适配：记点参考线保留，结束线改为 right 并同步 timings", () => {
    const file = {
        version: 7,
        exportedAt: 1,
        project: {
            id: "MC-AAAAAA",
            name: "方案 A",
            createdAt: 1,
            version: 7,
            team: [{ character: "心" }],
            buffs: [],
            phases: {
                team: { locked: true, data: null },
                timeline: {
                    locked: true,
                    data: {
                        refLines: [
                            { id: "r0", pos: 0 },
                            { id: "customTime", pos: 100 },
                            {
                                id: "round1",
                                name: "+25s",
                                pos: 120,
                                seconds: 25,
                            },
                            {
                                id: "end",
                                name: "结束",
                                pos: 240,
                                seconds: 25,
                            },
                        ],
                        opBlocks: [],
                        damageBlocks: [{
                            id: "d0",
                            trackIndex: 3,
                            sourceType: "ref",
                            sourceId: "r0",
                            skillHits: [{
                                hitName: "普攻一段",
                                skillType: "常态攻击",
                                ratio: "100%",
                                element: "导电",
                                character: "心",
                                damageTypes: ["普攻伤害"],
                            }],
                            nonDirectEntries: [],
                        }],
                    },
                },
                calculation: { locked: true, data: {} },
                config: { locked: true, data: null },
            },
            analysis: {
                timings: [
                    { refLineId: "customTime", seconds: 10 },
                    { refLineId: "round1", seconds: 25 },
                    { refLineId: "end", seconds: 25 },
                ],
            },
        },
    }
    const result = convertV2Project(file as never, {})
    const tl = result.file.project.phases.timeline.data!
    deepStrictEqual(tl.refLines.map((line) => line.id), [
        "customTime",
        "round1",
        "right",
    ])
    const endLine = tl.refLines[tl.refLines.length - 1]
    strictEqual(endLine.name, "结束")
    strictEqual(
        endLine.pos > Math.max(...tl.opBlocks.map((op) => op.pos), 120),
        true,
    )
    deepStrictEqual(result.file.project.analysis?.timings, [
        { refLineId: "customTime", seconds: 10 },
        { refLineId: "round1", seconds: 25 },
        { refLineId: "right", seconds: 25 },
    ])
    strictEqual(result.stats.refLines, 3)
})

// ── 伤害类型回填 ──────────────────────────────────────────────────────────────

Deno.test("v2 伤害类型：旧拉表按条目 id 回填到命中（v11 迁移后才不丢）", () => {
    const tl: WuwaV2TimelineData = {
        refLines: [{ id: "r0", name: "", pos: 0 }],
        opBlocks: [],
        damageBlocks: [
            {
                id: "d2",
                trackIndex: 3,
                sourceType: "ref",
                sourceId: "r0",
                skillHits: [{
                    hitName: "普攻·应世相第一段",
                    skillType: "常态攻击",
                    ratio: "69.6%",
                    element: "导电",
                    character: "心",
                }],
                nonDirectEntries: [],
            },
            {
                id: "d3",
                trackIndex: 3,
                sourceType: "ref",
                sourceId: "r0",
                skillHits: [{
                    hitName: "生命招式",
                    skillType: "常态攻击",
                    ratio: "15.85%生命",
                    element: "",
                    character: "心",
                }],
                nonDirectEntries: [],
            },
            {
                id: "d4",
                trackIndex: 3,
                sourceType: "ref",
                sourceId: "r0",
                skillHits: [{
                    hitName: "无类型招式",
                    skillType: "常态攻击",
                    ratio: "1%",
                    element: "",
                    character: "心",
                }],
                nonDirectEntries: [],
            },
        ],
    }
    const out = injectDamageTypes(tl, {
        "d2-常态攻击|普攻·应世相第一段#攻击": ["普攻伤害"],
        "d3-常态攻击|生命招式#生命": ["重击伤害"],
    })
    assertEquals(out.damageBlocks[0].skillHits[0].damageTypes, ["普攻伤害"])
    // 生命 / 防御缩放条目的 id 带后缀，必须按 ratio 推出的 baseType 查
    assertEquals(out.damageBlocks[1].skillHits[0].damageTypes, ["重击伤害"])
    // 查不到的保持原样（留给工坊 info）
    assertEquals(out.damageBlocks[2].skillHits[0].damageTypes, undefined)
    // 没有任何类型表时不改对象
    assertEquals(injectDamageTypes(tl, {}), tl)
})

Deno.test("v2 工程适配：类型写进命中，主表缺失时用 seed 兜底", () => {
    const file = {
        version: 7,
        exportedAt: 1,
        project: {
            id: "MC-AAAAAA",
            name: "方案 A",
            createdAt: 1,
            version: 7,
            team: [],
            buffs: [],
            phases: {
                team: { locked: true, data: null },
                timeline: { locked: true, data: timeline },
                calculation: {
                    locked: true,
                    data: {
                        damageEntryBuffSetIds: {},
                        damageEntryDamageTypes: {
                            "d0-常态攻击|普攻一段#攻击": ["普攻伤害"],
                            "d1-共鸣技能|共鸣技能#攻击": ["共鸣技能伤害"],
                        },
                    },
                },
                config: { locked: true, data: null },
            },
        },
    }
    const result = convertV2Project(file as never, {
        projectId: "MC-AAAAAA__base",
        // seed（inputs.json）与官方工程同一份表，主表缺失时兜底
        fallbackDamageTypes: {
            "d2-常态攻击|重击·雷山#攻击": ["重击伤害"],
        },
    })
    const hits = result.file.project.phases.timeline.data!
        .damageBlocks.flatMap((block) => block.skillHits)
    const typesOf = (hitName: string) =>
        hits.find((hit) => hit.hitName === hitName)?.damageTypes
    assertEquals(typesOf("普攻一段"), ["普攻伤害"])
    assertEquals(typesOf("共鸣技能"), ["共鸣技能伤害"])
    assertEquals(typesOf("重击·雷山"), ["重击伤害"])
    strictEqual(result.stats.damageTypeHits, 3)
})

Deno.test("v2 伤害类型：鸣算屋推不出时查工坊 info 兜底", () => {
    const tl: WuwaV2TimelineData = {
        refLines: [{ id: "r0", pos: 0 }],
        opBlocks: [],
        damageBlocks: [{
            id: "d0",
            trackIndex: 3,
            sourceType: "ref",
            sourceId: "r0",
            skillHits: [{
                hitName: "未知招式",
                skillType: "神秘类型",
                ratio: "1%",
                element: "",
                character: "甲",
            }],
            nonDirectEntries: [],
        }],
    }
    // 没有工坊表：保持未写，交给工具箱按条目类别判定
    strictEqual(
        fillInferredDamageTypes(tl).damageBlocks[0].skillHits[0].damageTypes,
        undefined,
    )
    const out = fillInferredDamageTypes(tl, {
        "甲": {
            [workshopDamageTypeKey("神秘类型", "未知招式")]: ["普攻伤害"],
        },
    })
    deepStrictEqual(
        out.damageBlocks[0].skillHits[0].damageTypes,
        ["普攻伤害"],
    )
})

Deno.test("v2 伤害类型：技能类型能推时不查工坊表（共鸣回路）", () => {
    const tl: WuwaV2TimelineData = {
        refLines: [{ id: "r0", pos: 0 }],
        opBlocks: [],
        damageBlocks: [{
            id: "d0",
            trackIndex: 3,
            sourceType: "ref",
            sourceId: "r0",
            skillHits: [{
                hitName: "应世相·镇红尘",
                skillType: "共鸣回路",
                ratio: "1%",
                element: "",
                character: "甲",
            }],
            nonDirectEntries: [],
        }],
    }
    // 工坊表里写成重击也不采纳：鸣算屋侧先推 → 共鸣技能伤害
    const out = fillInferredDamageTypes(tl, {
        "甲": {
            [workshopDamageTypeKey("共鸣回路", "应世相·镇红尘")]: ["重击伤害"],
        },
    })
    deepStrictEqual(
        out.damageBlocks[0].skillHits[0].damageTypes,
        ["共鸣技能伤害"],
    )
})

// ── 工程适配 ──────────────────────────────────────────────────────────────────

Deno.test("v2 工程适配：信封版本 / 元信息保留，时间线改挂无键位操作块", () => {
    const file = {
        version: 7,
        exportedAt: 123,
        project: {
            id: "MC-AAAAAA",
            name: "原工程",
            createdAt: 1,
            version: 7,
            team: [],
            buffs: [],
            phases: {
                team: { locked: true, data: null },
                timeline: { locked: true, data: timeline },
                calculation: {
                    locked: true,
                    data: {
                        damageEntryBuffSetIds: { a: [] },
                        buffSets: [{
                            id: "b1",
                            name: "4链增伤",
                            scope: "all",
                            rules: [{ kind: "chain", charIdx: 0, min: 4 }],
                            zones: [{ zoneId: "bonusDmg", value: 20 }],
                        }],
                    },
                },
                config: { locked: true, data: null },
            },
        },
    }
    const result = convertV2Project(file as never, {
        projectId: "MC-AAAAAA__base",
        name: "方案 A",
    })
    strictEqual(result.file.version, 7, "信封版本不被改写")
    strictEqual(result.file.project.id, "MC-AAAAAA__base")
    strictEqual(result.file.project.name, "方案 A")
    const outTimeline = result.file.project.phases.timeline.data!
    strictEqual(outTimeline.opBlocks.length, 2)
    strictEqual(outTimeline.opBlocks.every((op) => op.key === ""), true)
    strictEqual(result.stats.damageBlocks, 3)
    strictEqual(result.stats.opBlocks, 2)
    strictEqual(
        outTimeline.damageBlocks.every((block) => block.sourceType === "op"),
        true,
    )
    strictEqual(result.stats.entries, 1)
    // 条件 buff：rules 派生出引擎认的 condition，同时保留 rules 给最新版工具箱
    const buff =
        (result.file.project.phases.calculation.data as any).buffSets[0]
    deepStrictEqual(buff.condition, { chains: [{ charIdx: 0, min: 4 }] })
    deepStrictEqual(buff.rules, [{ kind: "chain", charIdx: 0, min: 4 }])
})

// ── 链/阶对比变体 ────────────────────────────────────────────────────────────

Deno.test("v2 工程适配：目录多档 tier 写进 project.comparison", () => {
    const file = {
        version: 7,
        exportedAt: 1,
        project: {
            id: "MC-AAAAAA",
            name: "方案 A",
            createdAt: 1,
            version: 7,
            team: [],
            buffs: [],
            phases: {
                team: { locked: true, data: null },
                timeline: { locked: true, data: timeline },
                calculation: { locked: true, data: {} },
                config: { locked: true, data: null },
            },
        },
    }
    const comparison = [
        { chains: [0, 0, 0], refinements: [1, 1, 1] },
        { chains: [6, 0, 0], refinements: [5, 1, 1] },
    ]
    const result = convertV2Project(file as never, { comparison })
    assertEquals(result.file.project.comparison, comparison)

    // 只有一个点时不写（对比至少要两个配置）
    const single = convertV2Project(file as never, {
        comparison: comparison.slice(0, 1),
    })
    strictEqual(single.file.project.comparison, undefined)
})

Deno.test("v2 工程适配：带对比变体时给武器 buff 补精炼门，不改数值", () => {
    const file = {
        version: 7,
        exportedAt: 1,
        project: {
            id: "MC-AAAAAA",
            name: "方案 A",
            createdAt: 1,
            version: 7,
            team: [],
            buffs: [],
            phases: {
                team: { locked: true, data: null },
                timeline: { locked: true, data: timeline },
                calculation: {
                    locked: true,
                    data: {
                        buffSets: [
                            {
                                id: "weapon_fx_21020096_0_0·bonusDmg",
                                name: "[武器] 千仞无枝·全属性增伤",
                                scope: [0],
                                zones: [{ zoneId: "bonusDmg", value: 12 }],
                            },
                            {
                                id: "tb_0_foo·bonusDmg",
                                name: "角色增伤",
                                scope: [0],
                                rules: [{ kind: "chain", charIdx: 0, min: 0 }],
                                zones: [{ zoneId: "bonusDmg", value: 10 }],
                            },
                        ],
                    },
                },
                config: { locked: true, data: null },
            },
        },
    }
    const comparison = [
        { chains: [0, 0, 0], refinements: [1, 1, 1] },
        { chains: [6, 0, 0], refinements: [5, 1, 1] },
    ]
    const result = convertV2Project(file as never, { comparison })
    const buffs = (result.file.project.phases.calculation.data as any)
        .buffSets as any[]
    const weapon = buffs.find((buff) => buff.id.startsWith("weapon_"))
    // 补一条恒成立的阶规则（min 1），数值不变
    deepStrictEqual(weapon.rules, [
        { kind: "refinement", charIdx: 0, min: 1 },
    ])
    deepStrictEqual(weapon.zones, [{ zoneId: "bonusDmg", value: 12 }])
    // 链规则原样保留
    deepStrictEqual(
        buffs.find((buff) => buff.id.startsWith("tb_")).rules,
        [{ kind: "chain", charIdx: 0, min: 0 }],
    )

    // 没有对比变体（或只有 1 个）时不补任何规则
    const plain = convertV2Project(file as never, {})
    const plainBuffs = (plain.file.project.phases.calculation.data as any)
        .buffSets as any[]
    strictEqual(
        plainBuffs.find((buff) => buff.id.startsWith("weapon_")).rules,
        undefined,
    )
})
