/// <reference lib="deno.ns" />
import { deepStrictEqual, strictEqual } from "node:assert/strict"

const assertEquals = (actual: unknown, expected: unknown, message = "") =>
    deepStrictEqual(actual, expected, message)
const assert = (ok: boolean, message = "") => strictEqual(ok, true, message)
import { convertCalculationPhase } from "./calculation.ts"
import { convertTimelinePhase } from "./timeline.ts"
import { getEffectMultiplier } from "./data/effects.ts"
import type { WuwaCalcProjectPayload } from "./types.ts"

const member = (name: string, overrides: Record<string, unknown> = {}) => ({
    name,
    characterId: `id_${name}`,
    resonanceUnlocked: 0,
    weaponSelection: { id: "w", refinement: 1 },
    phases: [{ name: "阶段", skills: [] }],
    rotationCatalog: [],
    buffs: [],
    ...overrides,
})

const payloadOf = (
    members: unknown[],
    extra: Record<string, unknown> = {},
) => ({
    team: { axisDuration: 25 },
    members,
    ...extra,
})

Deno.test("效应：缺少 baseMult 时按类型与层数推导，并生成倍率覆盖 Buff", () => {
    const payload = {
        ...payloadOf([member("甲")]),
        specialSkills: {
            characters: [{ id: "id_甲", name: "甲" }],
            items: [{
                id: "s1",
                kind: "effect",
                name: "聚爆·强化光翼",
                effectType: "聚爆",
                effectLayers: 10,
                effectCount: 1,
                characterId: "id_甲",
                sourceRosterSlot: 0,
            }],
        },
    } as unknown as WuwaCalcProjectPayload
    const { phase, entries, entryState } = convertTimelinePhase(payload)
    const effectEntry = entries.find((entry) => entry.isEffect)!
    const expected = getEffectMultiplier("聚爆效应", 10)
    assertEquals(effectEntry.effectBaseMult, expected)
    const effect = phase.data!.damageBlocks[0].nonDirectEntries[0]
    assertEquals(effect.name, "聚爆·强化光翼")
    assertEquals(effect.baseMult, expected)
    assertEquals(effect.element, "热熔")
    // 自定义名在效应表里查不到，额外倍率补到目标倍率
    const calc = convertCalculationPhase(payload, entries, entryState)
    const baseBuff = calc.buffs.find((buff) =>
        buff.id === `effect_base:${effectEntry.id}`
    )!
    assertEquals(baseBuff.zones[0], {
        zoneId: "extraRatio",
        value: Math.round(expected * 100 * 100) / 100,
    })
    // 操作块无键位，desc 是倍率名；参考线只有结束线
    assertEquals(phase.data!.opBlocks.map((op) => [op.key, op.desc]), [
        ["", "聚爆·强化光翼"],
    ])
    assertEquals(phase.data!.refLines.map((line) => line.id), [
        "round1",
        "right",
    ])
})

Deno.test("效应：电磁爆发层数计入倍率差", () => {
    const payload = {
        ...payloadOf([member("甲")]),
        specialSkills: {
            characters: [{ id: "id_甲", name: "甲" }],
            items: [{
                id: "s1",
                kind: "effect",
                name: "效应",
                effectType: "电磁",
                effectLayers: 10,
                effectBurstLayers: 4,
                effectCount: 1,
                characterId: "id_甲",
                sourceRosterSlot: 0,
            }],
        },
    } as unknown as WuwaCalcProjectPayload
    const { entries, entryState } = convertTimelinePhase(payload)
    const effectEntry = entries.find((entry) => entry.isEffect)!
    assertEquals(effectEntry.hitName, "电磁效应")
    assertEquals(effectEntry.effectBaseMult, 4.1585 + 1.7195)
    const calc = convertCalculationPhase(payload, entries, entryState)
    const baseBuff = calc.buffs.find((buff) =>
        buff.id === `effect_base:${effectEntry.id}`
    )!
    assertEquals(baseBuff.zones[0].zoneId, "extraRatio")
    assertEquals(baseBuff.zones[0].value, 171.95)
})

Deno.test("自定义处决 / 响应：保留名字与倍率，转成偏谐系数直伤", () => {
    const payload = {
        ...payloadOf([member("甲")]),
        specialSkills: {
            characters: [{ id: "id_甲", name: "甲" }],
            items: [
                {
                    id: "e1",
                    kind: "execution",
                    name: "震谐·强化光翼",
                    baseMult: 2405.7,
                    effectLayers: 13,
                    effectCount: 1,
                    skillType: "共鸣回路",
                    characterId: "id_甲",
                    sourceRosterSlot: 0,
                },
                {
                    id: "e2",
                    kind: "execution",
                    name: "处决",
                    baseMult: 1600,
                    effectLayers: 13,
                    effectCount: 1,
                    characterId: "id_甲",
                    sourceRosterSlot: 0,
                },
            ],
        },
    } as unknown as WuwaCalcProjectPayload
    const { phase, entries, entryState } = convertTimelinePhase(payload)
    const blocks = phase.data!.damageBlocks
    const custom = blocks.find((block) =>
        block.skillHits[0]?.hitName === "震谐·强化光翼"
    )!
    assertEquals(custom.skillHits[0].ratio, "2405.7%偏谐系数")
    assertEquals(custom.skillHits[0].damageType, "处决")
    assertEquals(custom.skillHits[0].damageTypes, ["处决"])
    assertEquals(custom.sourceType, "op")
    const customEntry = entries.find((entry) =>
        entry.hitName === "震谐·强化光翼"
    )!
    assertEquals(customEntry.isTuneBreak, true)
    assertEquals(customEntry.damageBaseType, "偏谐系数")
    assertEquals(customEntry.id, "d0-共鸣回路|震谐·强化光翼#偏谐系数")
    // 普通处决仍走非直伤规范名
    const plain = blocks.find((block) =>
        block.nonDirectEntries[0]?.name === "谐度破坏"
    )!
    assertEquals(plain.nonDirectEntries[0].category, "处决")
    // 操作块 desc 保留倍率名
    assertEquals(
        phase.data!.opBlocks.map((op) => op.desc).slice(0, 2),
        ["震谐·强化光翼", "谐度破坏"],
    )
    // 自定义处决的伤害类型可参与拉表
    const calc = convertCalculationPhase(payload, entries, entryState)
    assertEquals(calc.phase.data?.damageEntryDamageTypes[customEntry.id], [
        "处决",
    ])
})

Deno.test("特殊技能快照：别名 Buff 映射到已有 Buff，专属 Buff 单独保留", () => {
    const baseBuff = {
        id: "c_base",
        category: "convergence",
        name: "集谐模态",
        mode: "stack",
        value: 0,
        perStack: 0,
        maxStacks: 99,
        convergenceVuln: 0.12,
    }
    const payload = {
        ...payloadOf([
            member("甲", {
                char: {
                    harmonyBreakAmpSources: [{ value: 100 }],
                },
                buffs: [baseBuff],
                globalBuffActive: { c_base: true },
                globalBuffStacks: { c_base: 0 },
                phases: [{
                    name: "阶段",
                    buffMode: "custom",
                    buffActive: { c_base: true },
                    buffStacks: { c_base: 4 },
                    skills: [{ name: "A", catalogId: "c1" }],
                }],
                rotationCatalog: [{
                    id: "c1",
                    name: "A",
                    damageType: "普攻",
                    axisOffsetPx: 40,
                    multCount: 1,
                    baseMult: 100,
                }],
            }),
        ]),
        specialSkills: {
            characters: [{
                id: "id_甲",
                name: "甲",
                globalBuffActive: {
                    c_alias: true,
                    c_special: true,
                },
                globalBuffStacks: { c_alias: 4 },
                buffs: [
                    {
                        ...baseBuff,
                        id: "c_alias",
                        personalSourceId: "c_base",
                    },
                    {
                        id: "c_special",
                        category: "elementBonus",
                        name: "专属增伤",
                        mode: "fixed",
                        value: 30,
                        element: "热熔",
                    },
                ],
            }],
            items: [{
                id: "s1",
                kind: "effect",
                name: "效应",
                effectType: "聚爆",
                effectLayers: 10,
                effectCount: 1,
                baseMult: 698.63,
                characterId: "id_甲",
                sourceRosterSlot: 0,
                buffMode: "custom",
                buffActive: { c_alias: true, c_special: true },
                buffStacks: { c_alias: 4 },
            }],
        },
    } as unknown as WuwaCalcProjectPayload
    const { entries, entryState } = convertTimelinePhase(payload)
    const calc = convertCalculationPhase(payload, entries, entryState)
    // 同名别名不再生成第二条 convergence Buff
    assertEquals(
        calc.buffs.filter((buff) => buff.id.startsWith("c_alias")).length,
        0,
    )
    const convergence = calc.buffs.find((buff) =>
        buff.id.startsWith("c_base") &&
        buff.zones.some((zone) => zone.zoneId === "finalDmg")
    )!
    assert(!!convergence, "应保留成员列表里的 convergence Buff")
    assertEquals(convergence.zones[0].value, 48)
    const special = calc.buffs.find((buff) => buff.id.startsWith("c_special"))!
    assert(!!special, "特殊快照里的专属 Buff 应保留")
    const effectEntry = entries.find((entry) => entry.isEffect)!
    const bound = calc.phase.data!.damageEntryBuffSetIds[effectEntry.id] ?? []
    assert(bound.some((id) => id.startsWith("c_base")))
    assert(bound.some((id) => id.startsWith("c_special")))
})

Deno.test("单轮 cycleConfig：启用时读取轮次 catalogStacks", () => {
    const payload = {
        ...payloadOf([
            member("甲", {
                phases: [{
                    name: "阶段",
                    skills: [{ name: "A", catalogId: "c1" }],
                }],
                rotationCatalog: [{
                    id: "c1",
                    name: "A",
                    damageType: "普攻",
                    axisOffsetPx: 40,
                    multCount: 1,
                    baseMult: 100,
                }],
                cycleConfig: {
                    enabled: true,
                    count: 1,
                    activeRound: 0,
                    rounds: [{
                        duration: 20,
                        phases: [{
                            name: "阶段",
                            skills: [{ name: "A", catalogId: "c1" }],
                        }],
                        rotationCatalog: [{
                            id: "c1",
                            name: "A",
                            damageType: "普攻",
                            axisOffsetPx: 40,
                            multCount: 1,
                            baseMult: 100,
                        }],
                        catalogStacks: { c1: { buff_x: 4 } },
                    }],
                },
            }),
        ]),
    } as unknown as WuwaCalcProjectPayload
    const { entries, entryState, phase } = convertTimelinePhase(payload)
    assertEquals(entries.length, 1)
    assertEquals(entryState.get(entries[0].id)?.stacks.buff_x, 4)
    assertEquals(phase.data!.refLines.map((line) => line.seconds), [20, 20])
})
