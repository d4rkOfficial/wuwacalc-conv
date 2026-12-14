/// <reference lib="deno.ns" />
import { deepStrictEqual, ok, strictEqual } from "node:assert/strict"
import {
    convertV2CatalogToProjectList,
    filterV2Catalog,
    primaryTierOf,
    resolveV2Scheme,
} from "./convert-v2-list.ts"
import {
    convertV2Project,
    enhanceTimelineWithOpBlocks,
} from "./convert-v2-project.ts"
import { gameDataOf } from "./convert-v2-report.ts"
import type { WuwaV2Catalog, WuwaV2TimelineData } from "./wuwacalc-v2-types.ts"

const catalog: WuwaV2Catalog = {
    version: 1,
    schemes: [
        {
            code: "MC-AAAAAA", title: "方案 A", author: "作者甲",
            ranking: { axisKind: "loop", sourceUpdatedAt: "2026-10-21T00:00:00Z" },
            tiers: [
                { key: "MC-AAAAAA/base", title: "方案 A", team: [
                    { name: "心", chain: 0, refinement: 1 },
                    { name: "灯灯", chain: 6, refinement: 5 },
                ], total: 1844682, duration: 25, ranking: { entryType: "表级14词条" } },
                { key: "MC-AAAAAA/xx", title: "方案 A 低配", team: [
                    { name: "心", chain: 0, refinement: 1 },
                ], total: 900000, duration: 25 },
            ],
        },
        {
            code: "MC-BBBBBB", title: "全局方案 B", author: "作者乙",
            ranking: { axisKind: "global" },
            tiers: [
                { key: "MC-BBBBBB/base", team: [{ name: "赞妮" }], total: 500, duration: 100 },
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

// ── 排轴转操作块 ──────────────────────────────────────────────────────────────

const timeline: WuwaV2TimelineData = {
    refLines: [
        { id: "r0", name: "", pos: 0 },
        { id: "r1", name: "", pos: 120 },
        { id: "r2", name: "+25s", pos: 240, seconds: 25 },
    ],
    opBlocks: [],
    damageBlocks: [
        { id: "d0", trackIndex: 3, sourceType: "ref", sourceId: "r0",
          skillHits: [{ hitName: "普攻一段", skillType: "常态攻击", ratio: "69.6%", element: "导电", character: "心" }],
          nonDirectEntries: [] },
        { id: "d1", trackIndex: 3, sourceType: "ref", sourceId: "r1",
          skillHits: [{ hitName: "共鸣技能", skillType: "共鸣技能", ratio: "100%", element: "导电", character: "心" }],
          nonDirectEntries: [] },
        { id: "d2", trackIndex: 3, sourceType: "ref", sourceId: "r1",
          skillHits: [{ hitName: "重击·雷山", skillType: "常态攻击", ratio: "80%", element: "导电", character: "心" }],
          nonDirectEntries: [] },
    ],
}

Deno.test("v2 排轴：ref 伤害块转成 op 操作块，按键反查正确", () => {
    const out = enhanceTimelineWithOpBlocks(timeline)
    strictEqual(out.opBlocks.length, 3)
    strictEqual(out.damageBlocks.every((b) => b.sourceType === "op"), true)
    const byId = Object.fromEntries(out.damageBlocks.map((b) => [b.id, b]))
    const opById = Object.fromEntries(out.opBlocks.map((o) => [o.id, o]))
    // 普攻 → MouseLeft
    strictEqual(opById[byId.d0.sourceId].key, "MouseLeft")
    // 共鸣技能 → E
    strictEqual(opById[byId.d1.sourceId].key, "E")
    // 名字带重击的常态攻击 → MouseLeftHold
    strictEqual(opById[byId.d2.sourceId].key, "MouseLeftHold")
})

Deno.test("v2 排轴：数据一致性 —— 伤害条目 identity 不变", () => {
    const out = enhanceTimelineWithOpBlocks(timeline)
    // 条目 id 由 block.id + skillType + hitName + baseType 派生，与 sourceId/sourceType 无关
    for (let i = 0; i < timeline.damageBlocks.length; i++) {
        const before = timeline.damageBlocks[i]
        const after = out.damageBlocks[i]
        strictEqual(after.id, before.id, "块 id 不变")
        deepStrictEqual(after.skillHits, before.skillHits, "命中数据不变")
        deepStrictEqual(after.nonDirectEntries, before.nonDirectEntries, "非直伤不变")
    }
    // 参考线全部保留（时间分段不丢）
    deepStrictEqual(out.refLines, timeline.refLines)
})

Deno.test("v2 排轴：幂等（已是 op 的块不重复建）", () => {
    const once = enhanceTimelineWithOpBlocks(timeline)
    const twice = enhanceTimelineWithOpBlocks(once)
    strictEqual(twice.opBlocks.length, once.opBlocks.length)
    deepStrictEqual(twice.opBlocks, once.opBlocks)
})

Deno.test("v2 排轴：同 pos 同按键去重成一条操作块", () => {
    const dup: WuwaV2TimelineData = {
        refLines: [{ id: "r0", name: "", pos: 0 }],
        opBlocks: [],
        damageBlocks: [
          { id: "d0", trackIndex: 3, sourceType: "ref", sourceId: "r0",
            skillHits: [{ hitName: "普攻一", skillType: "常态攻击", ratio: "1%", element: "", character: "心" }], nonDirectEntries: [] },
          { id: "d1", trackIndex: 3, sourceType: "ref", sourceId: "r0",
            skillHits: [{ hitName: "普攻二", skillType: "常态攻击", ratio: "1%", element: "", character: "心" }], nonDirectEntries: [] },
        ],
    }
    const out = enhanceTimelineWithOpBlocks(dup)
    strictEqual(out.opBlocks.length, 1)
    strictEqual(out.damageBlocks[0].sourceId, out.damageBlocks[1].sourceId)
})

// ── 工程适配 ──────────────────────────────────────────────────────────────────

Deno.test("v2 工程适配：信封版本 / 元信息保留，时间线增强", () => {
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
                calculation: { locked: true, data: {
                    damageEntryBuffSetIds: { a: [] },
                    buffSets: [{
                        id: "b1", name: "4链增伤", scope: "all",
                        rules: [{ kind: "chain", charIdx: 0, min: 4 }],
                        zones: [{ zoneId: "bonusDmg", value: 20 }],
                    }],
                } },
                config: { locked: true, data: null },
            },
        },
    }
    const result = convertV2Project(file as never, { projectId: "MC-AAAAAA__base", name: "方案 A" })
    strictEqual(result.file.version, 7, "信封版本不被改写")
    strictEqual(result.file.project.id, "MC-AAAAAA__base")
    strictEqual(result.file.project.name, "方案 A")
    ok(result.stats.opBlocks > 0)
    strictEqual(result.stats.convertedToOp, 3)
    strictEqual(result.stats.entries, 1)
    // 条件 buff：rules 派生出引擎认的 condition，同时保留 rules 给最新版工具箱
    const buff = (result.file.project.phases.calculation.data as any).buffSets[0]
    deepStrictEqual(buff.condition, { chains: [{ charIdx: 0, min: 4 }] })
    deepStrictEqual(buff.rules, [{ kind: "chain", charIdx: 0, min: 4 }])
})

// ── 验收报告 GameData 组装 ────────────────────────────────────────────────────

Deno.test("v2 报告：武器副属性用 subStat 驼峰字段（否则总伤偏差 13%）", () => {
    const game = gameDataOf({
        key: "x",
        seed: {
            charInfo: {
                "心": {
                    element: "冷凝", rarity: 5,
                    lv90BaseStats: { atk: 400, hp: 15000, def: 800 },
                    skills: [{ name: "普攻", type: "常态攻击" }],
                },
            },
            weaponInfo: {
                "心之武器": {
                    rarity: 5, lv90BaseAtk: 600,
                    substat: { name: "暴击伤害", value: 88, isPercent: true },
                    effect: { name: "特效", desc: "描述" },
                },
            },
        },
    } as never)
    const weapon = (game.weapons as Record<string, any>)["心之武器"]
    // 引擎 measure.ts 的 TemplateWeapon.subStat 是驼峰；写成全小写 substat 会丢失副属性
    ok(weapon.subStat, "必须提供 subStat（驼峰）")
    strictEqual(weapon.subStat.name, "暴击伤害")
    strictEqual(weapon.subStat.value, 88)
    strictEqual(weapon.subStat.isPercent, true)
    strictEqual((weapon as any).substat, undefined, "不能出现全小写的 substat")
})
