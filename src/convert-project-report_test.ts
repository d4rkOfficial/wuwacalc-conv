/// <reference lib="deno.ns" />
import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1"
import { convertWuwaCalcProjectParts } from "./convert-project/index.ts"
import {
    buildProjectReport,
    renderProjectReportHtml,
} from "./convert-project-report.ts"

Deno.test("转换报告：逐条目 Buff 与乘区汇总，操作块计入统计", () => {
    const detail = {
        id: "x",
        title: "测试方案",
        share_code: "MC-TEST",
        payload: {
            data: {
                members: [{
                    name: "甲",
                    characterId: "c1",
                    resonanceUnlocked: 0,
                    weaponSelection: { id: "w1", refinement: 1 },
                    phases: [{
                        name: "阶段",
                        skills: [{ name: "普攻", catalogId: "k1" }],
                        buffActive: { b: true },
                    }],
                    rotationCatalog: [{
                        id: "k1",
                        name: "普攻",
                        damageType: "普攻",
                        axisOffsetPx: 80,
                        multCount: 1,
                        baseMult: 100,
                        librarySkillName: "测试·普攻",
                    }],
                }],
                team: {
                    sharedBuffs: {
                        globalBuffActive: { b: true },
                        buffs: [{
                            id: "b",
                            name: "测试增伤",
                            category: "generalBonus",
                            mode: "fixed",
                            value: 10,
                        }],
                    },
                },
            },
            meta: {},
        },
    }
    const parts = convertWuwaCalcProjectParts(detail as never)
    const report = buildProjectReport("MC-TEST", "测试方案", parts)
    assertEquals(report.entries.length, 1)
    const entry = report.entries[0]!
    assertEquals(entry.character, "甲")
    assertEquals(entry.damageTypes, ["普攻伤害"])
    assertEquals(entry.buffs.map((b) => b.name), ["测试增伤·增伤"])
    assertEquals(entry.zones, [{
        zoneId: "bonusDmg",
        label: "增伤",
        value: 10,
        count: 1,
        override: false,
        detail: "1 条相加",
    }])
    assertEquals(report.stages.buffs, 1)
    assertEquals(report.stages.opBlocks, 1)
    assertEquals(report.stages.damageBlocks, 1)
    assertEquals(report.stages.refLines, 1)
    assertStringIncludes(report.markdown, "测试增伤")
    assertStringIncludes(report.markdown, "增伤")
    const html = renderProjectReportHtml(report)
    assertStringIncludes(html, "测试方案")
    assertStringIncludes(html, "Buff 实例")
    assertStringIncludes(html, "转换完成")
    assertEquals(html.includes("双引擎"), false)
    assertEquals(html.includes("MC-TEST"), true)
})
