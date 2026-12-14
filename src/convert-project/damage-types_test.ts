/// <reference lib="deno.ns" />
import { deepStrictEqual, strictEqual } from "node:assert/strict"
import {
    inferDamageTypesFromUpstream,
    resolveDamageTypesForHit,
    workshopDamageTypeKey,
    workshopDamageTypesOf,
    type WorkshopDamageTypeTable,
} from "./data/damage-types.ts"

const assertEquals = (actual: unknown, expected: unknown, message?: string) =>
    deepStrictEqual(actual, expected, message)

Deno.test("伤害类型：上游 damageType 优先于技能类型", () => {
    assertEquals(
        inferDamageTypesFromUpstream({
            damageType: "共鸣解放",
            hitName: "普攻·机兵第二段",
            skillType: "共鸣技能",
        }),
        ["共鸣解放伤害"],
    )
})

Deno.test("伤害类型：没有 damageType 时按命中名前缀推导", () => {
    assertEquals(
        inferDamageTypesFromUpstream({
            hitName: "重击·雷山小过",
            skillType: "常态攻击",
        }),
        ["重击伤害"],
    )
    assertEquals(
        inferDamageTypesFromUpstream({
            hitName: "空中攻击",
            skillType: "常态攻击",
        }),
        ["普攻伤害"],
    )
})

Deno.test("伤害类型：推不出名字时按技能类型推导", () => {
    assertEquals(
        inferDamageTypesFromUpstream({
            hitName: "应世相·镇红尘",
            skillType: "共鸣回路",
        }),
        ["共鸣技能伤害"],
    )
    assertEquals(
        inferDamageTypesFromUpstream({
            hitName: "伤害1",
            skillType: "声骸技能",
        }),
        ["声骸技能伤害"],
    )
    assertEquals(
        inferDamageTypesFromUpstream({
            hitName: "未知招式",
            skillType: "神秘类型",
        }),
        [],
    )
})

Deno.test("伤害类型：协同攻击 / alsoAsEffect 作为附加类型", () => {
    assertEquals(
        inferDamageTypesFromUpstream({
            damageType: "普攻",
            hitName: "墨鹤协同",
        }),
        ["普攻伤害", "协同攻击伤害"],
    )
    assertEquals(
        inferDamageTypesFromUpstream({
            damageType: "普攻",
            hitName: "普攻·风蚀",
            alsoAsEffect: "风蚀",
        }),
        ["普攻伤害", "效应伤害"],
    )
})

Deno.test("伤害类型：工坊表按键名归一化（去末尾「伤害」）", () => {
    const table: WorkshopDamageTypeTable = {
        甲: {
            [workshopDamageTypeKey("常态攻击", "普攻·应世相第一段")]: ["普攻伤害"],
        },
    }
    assertEquals(
        workshopDamageTypesOf(
            table,
            "甲",
            "常态攻击",
            "普攻·应世相第一段伤害",
        ),
        ["普攻伤害"],
    )
    // 技能类型 / 角色不匹配时查不到
    assertEquals(
        workshopDamageTypesOf(table, "甲", "共鸣技能", "普攻·应世相第一段"),
        [],
    )
    assertEquals(
        workshopDamageTypesOf(table, "乙", "常态攻击", "普攻·应世相第一段"),
        [],
    )
})

Deno.test("伤害类型：技能类型未知时按名兜底工坊表", () => {
    const table: WorkshopDamageTypeTable = {
        甲: {
            [workshopDamageTypeKey("", "普攻·应世相第一段")]: ["普攻伤害"],
        },
    }
    assertEquals(
        workshopDamageTypesOf(table, "甲", "神秘类型", "普攻·应世相第一段"),
        ["普攻伤害"],
    )
})

Deno.test("伤害类型：工坊 info 拍平同时写类型键与按名键", async () => {
    const { workshopRowsOf } = await import("../workshop-damage-types.ts")
    const rows = workshopRowsOf({
        skills: [{
            type: "常态攻击",
            values: [["普攻·应世相第一段伤害", "69.6%", "导电"]],
            damageTypes: [["普攻伤害"]],
        }],
    })
    assertEquals(
        rows[workshopDamageTypeKey("常态攻击", "普攻·应世相第一段")],
        ["普攻伤害"],
    )
    assertEquals(
        rows[workshopDamageTypeKey("", "普攻·应世相第一段")],
        ["普攻伤害"],
    )
})

Deno.test("伤害类型：鸣算屋能推时不查工坊表，推不出才兜底", () => {
    const table: WorkshopDamageTypeTable = {
        甲: {
            [workshopDamageTypeKey("共鸣回路", "应世相·镇红尘")]: ["重击伤害"],
            [workshopDamageTypeKey("神秘类型", "未知招式")]: ["普攻伤害"],
        },
    }
    // 技能类型能推 → 用推导结果
    assertEquals(
        resolveDamageTypesForHit({
            hitName: "应世相·镇红尘",
            skillType: "共鸣回路",
            character: "甲",
        }, table),
        ["共鸣技能伤害"],
    )
    // 推不出 → 工坊表
    assertEquals(
        resolveDamageTypesForHit({
            hitName: "未知招式",
            skillType: "神秘类型",
            character: "甲",
        }, table),
        ["普攻伤害"],
    )
    // 两者都没有 → 空
    assertEquals(
        resolveDamageTypesForHit({
            hitName: "未知招式",
            skillType: "神秘类型",
            character: "甲",
        }),
        [],
    )
})

Deno.test("伤害类型：保留上游 damageType 时不再查工坊表", () => {
    strictEqual(
        resolveDamageTypesForHit({
            damageType: "重击",
            hitName: "应世相·镇红尘",
            skillType: "共鸣回路",
            character: "甲",
        }, {
            甲: {
                [workshopDamageTypeKey("共鸣回路", "应世相·镇红尘")]: [
                    "普攻伤害",
                ],
            },
        })[0],
        "重击伤害",
    )
})
