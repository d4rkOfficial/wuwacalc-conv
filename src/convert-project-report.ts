/**
 * 人类可读的转换报告。
 *
 * 纯函数：输入转换四阶段的结果（可选地再传入双引擎对比），输出
 * 每个伤害条目绑定了哪些 Buff、每个乘区汇总成多少，以及鸣算屋 / 椰果工具箱两边
 * 逐技能、逐乘区的差异。报告本身不跑计算引擎，也不改变工程。
 */

import { inferEntryDamageTypes } from "./convert-project/calculation.ts"
import { ZONE_LABELS } from "./convert-project/data/zones.ts"
import type { ConvertedProjectParts } from "./convert-project/index.ts"
import type {
    CoconutBuffCondition,
    CoconutBuffInstance,
    CoconutBuffZone,
} from "./convert-project/types.ts"
import type {
    CoconutSkillSnapshot,
    ReportEngineComparison,
    ReportEngineSkill,
} from "./convert-project-report-engine.ts"
import { portraitNames } from "./portrait-art.ts"
import { renderReportView, type ReportRow } from "./report-view.ts"

export interface ReportZone {
    zoneId: string
    label: string
    value: number
    count: number
    override: boolean
    detail: string
}

export interface ReportBuffZone {
    zoneId: string
    label: string
    value: number
    override: boolean
    condition?: CoconutBuffCondition
}

export interface ReportBuff {
    id: string
    name: string
    scope: "all" | number[]
    condition?: CoconutBuffCondition
    zones: ReportBuffZone[]
    /** 全局 Buff 列表里的锚点 */
    anchor?: string
}

export interface ReportBuffEntryLink {
    id: string
    name: string
    character: string
    anchor: string
}

export interface ReportBuffItem extends ReportBuff {
    /** 来源：角色本体 / 武器 / 声骸 / 套装 / 集谐 */
    source: string
    /** 这条 Buff 实际附加到的伤害条目 */
    entries: ReportBuffEntryLink[]
}

export interface ReportEntry {
    id: string
    /** 报告内锚点，供 Buff 列表跳转 */
    anchor: string
    character: string
    name: string
    skillType: string
    element: string
    damageTypes: string[]
    ratio: string
    hits: number
    kind: "direct" | "effect" | "tuneBreak" | "tuneResponse"
    /** 该条目所属时间线块的「鸣算屋 vs 椰果工具箱」技能合计对比 */
    engine?: ReportEngineSkill
    buffs: ReportBuff[]
    zones: ReportZone[]
}

export interface ProjectReport {
    code: string
    title: string
    generatedAt: string
    team: {
        slot: number
        character: string
        weapon: string
        chain: number
        refinement: number
        triggerSets: { name: string; pieces: number }[]
    }[]
    stages: {
        refLines: number
        damageBlocks: number
        entries: number
        buffs: number
        boundEntries: number
    }
    entries: ReportEntry[]
    /** 全局 Buff 提取列表 */
    buffs?: ReportBuffItem[]
    /** 鸣算屋原工程声明的全部链阶档位（整队一键切换） */
    configVariants?: {
        index: number
        label: string
        memberConfigs: string[]
    }[]
    selectedConfigIndex?: number
    engine?: ReportEngineComparison
    /** 浏览器本地重算：W 侧 iframe + 线上椰果工具箱 fast-calc iframe */
    localRecompute?: {
        code: string
        /** 转换后的工程文件下载地址（备用入口） */
        projectUrl?: string
        /** 转换后的工程对象；报告页直接 postMessage 给 fast-calc iframe，避免二次拉取 */
        project?: unknown
        /** 线上椰果工具箱 fast-calc 地址 */
        toolboxUrl?: string
        /** 当前档位的整队链阶配置，浏览器重算 W 时同步改写 payload */
        memberConfigs?: string[]
        coconutMs?: number
        coconutSkills?: CoconutSkillSnapshot[]
    }
    timings?: {
        coconutMs?: number
        wuwaMs?: number | null
        wuwaMode?: "snapshot" | "local"
    }
    markdown: string
}

const NON_PERCENT_ZONES = new Set([
    "atkFlat",
    "hpFlat",
    "defFlat",
    "tuneBreakBoost",
    "tuneStrainLayer",
    "unisonBoonLayer",
])

const zoneLabel = (zoneId: string): string => ZONE_LABELS[zoneId] ?? zoneId

const zoneUnit = (zoneId: string): string =>
    NON_PERCENT_ZONES.has(zoneId) ? "点" : "%"

const pctOf = (value: number): string =>
    Number.isFinite(value)
        ? `${value >= 0 ? "+" : ""}${(value * 100).toFixed(3)}%`
        : "∞"

const numberText = (value: number): string =>
    Number.isFinite(value) ? value.toFixed(2) : "∞"

const engineStatusLabel = (status: string): string =>
    status === "match" ? "一致" : status === "warn" ? "小偏差" : "异常"

const ENGINE_ZONE_LABELS: Record<string, string> = {
    attack: "攻击",
    hp: "生命",
    def: "防御",
    baseMult: "倍率",
    dmgBonus: "增伤",
    deepen: "加深",
    vulnerability: "易伤",
    resistance: "抗性",
    defense: "防御乘区",
    critRate: "暴击率",
    critDmg: "暴击伤害",
    critExpect: "双暴期望",
    multBoost: "倍率提升",
    multAdd: "倍率追加",
}

const engineZoneLabel = (name: string): string =>
    ENGINE_ZONE_LABELS[name] ?? name

const ENGINE_PERCENT_POINTS = new Set(["critRate", "critDmg", "multAdd"])
const ENGINE_FLAT_ZONES = new Set(["attack", "hp", "def"])

const engineZoneValue = (name: string, value: number): string => {
    if (ENGINE_FLAT_ZONES.has(name)) return value.toFixed(2)
    if (ENGINE_PERCENT_POINTS.has(name)) return `${value.toFixed(2)}%`
    return value.toFixed(4)
}

const engineZoneDelta = (name: string, value: number): string => {
    if (!Number.isFinite(value)) return "∞"
    if (ENGINE_FLAT_ZONES.has(name)) {
        return `${value >= 0 ? "+" : ""}${value.toFixed(2)}`
    }
    if (ENGINE_PERCENT_POINTS.has(name)) {
        return `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`
    }
    return `${value >= 0 ? "+" : ""}${value.toFixed(4)}`
}

const matchesZone = (
    zone: CoconutBuffZone,
    element: string,
    damageTypes: string[],
): boolean => {
    const cond = zone.condition
    if (!cond) return true
    if (cond.elements?.length) {
        // 条目没元素时从宽保留，让人能看到「条件存在但无法判定」
        if (element && !cond.elements.includes(element)) return false
    }
    if (
        cond.damageTypes?.length &&
        !cond.damageTypes.some((type) => damageTypes.includes(type))
    ) {
        return false
    }
    return true
}

const aggregateZones = (
    entry: ConvertedProjectParts["timeline"]["entries"][number],
    buffs: CoconutBuffInstance[],
    damageTypes: string[],
): ReportZone[] => {
    const sums = new Map<string, number>()
    const overrides = new Map<string, number>()
    const counts = new Map<string, number>()
    const products = new Map<string, number>()
    for (const buff of buffs) {
        for (const zone of buff.zones) {
            if (!matchesZone(zone, entry.damageElement, damageTypes)) continue
            const id = zone.zoneId
            counts.set(id, (counts.get(id) ?? 0) + 1)
            if (id === "specialFinal2") {
                products.set(
                    id,
                    (products.get(id) ?? 1) * (1 + zone.value / 100),
                )
                continue
            }
            if (zone.override) {
                overrides.set(id, zone.value)
                continue
            }
            sums.set(id, (sums.get(id) ?? 0) + zone.value)
        }
    }
    const ids = new Set([
        ...sums.keys(),
        ...overrides.keys(),
        ...products.keys(),
    ])
    return [...ids].map((zoneId) => {
        const override = overrides.has(zoneId)
        const product = products.get(zoneId)
        const value = override
            ? overrides.get(zoneId)!
            : product !== undefined
            ? (product - 1) * 100
            : sums.get(zoneId) ?? 0
        return {
            zoneId,
            label: zoneLabel(zoneId),
            value: Math.round(value * 10000) / 10000,
            count: counts.get(zoneId) ?? 0,
            override,
            detail: override
                ? `覆盖为 ${value}${zoneUnit(zoneId)}`
                : product !== undefined
                ? `连乘 ×${product.toFixed(4)}（折合 +${value.toFixed(2)}%）`
                : `${(counts.get(zoneId) ?? 0)} 条相加`,
        }
    })
}

const markdownOf = (report: Omit<ProjectReport, "markdown">): string => {
    const lines: string[] = []
    lines.push(`# ${report.title || report.code} · 转换映射`)
    lines.push("")
    lines.push(`分享码：\`${report.code}\``)
    lines.push("")
    lines.push("## 队伍")
    lines.push("")
    lines.push("| 站位 | 角色 | 武器 | 链 | 精炼 | 套装 |")
    lines.push("| --- | --- | --- | --- | --- | --- |")
    report.team.forEach((slot) => {
        lines.push(
            `| ${slot.slot + 1} | ${slot.character || "-"} | ${
                slot.weapon || "-"
            } | ${slot.chain} | ${slot.refinement} | ${
                slot.triggerSets.map((set) => `${set.name}(${set.pieces})`)
                    .join(" / ") ||
                "-"
            } |`,
        )
    })
    lines.push("")
    const engine = report.engine
    if (engine?.available) {
        lines.push("## 引擎对比（鸣算屋快照 vs 椰果工具箱）")
        lines.push("")
        lines.push("| 范围 | 鸣算屋 | 椰果工具箱 | 偏差 |")
        lines.push("| --- | ---: | ---: | ---: |")
        const totalRow = (
            label: string,
            item: { wuwa: number; coconut: number; rel: number },
        ) => {
            lines.push(
                `| ${label} | ${numberText(item.wuwa)} | ${
                    numberText(item.coconut)
                } | ${pctOf(item.rel)} |`,
            )
        }
        totalRow("总伤", engine.total)
        totalRow("直伤", engine.direct)
        totalRow("非直伤", engine.special)
        lines.push("")
        lines.push("### 角色合计")
        lines.push("")
        lines.push("| 角色 | 鸣算屋 | 椰果工具箱 | 偏差 | 状态 |")
        lines.push("| --- | ---: | ---: | ---: | --- |")
        for (const member of engine.members) {
            lines.push(
                `| ${member.character} | ${numberText(member.wuwa)} | ${
                    numberText(member.coconut)
                } | ${pctOf(member.rel)} | ${
                    engineStatusLabel(member.status)
                } |`,
            )
        }
        lines.push("")
        if (engine.detailed) {
            lines.push("### 逐技能")
            lines.push("")
            lines.push(
                "| 角色 | 技能 | 鸣算屋 | 椰果工具箱 | 偏差 | 状态 | 差异乘区 |",
            )
            lines.push("| --- | --- | ---: | ---: | ---: | --- | --- |")
            for (
                const skill of [...engine.skills].sort((a, b) =>
                    Math.abs(b.rel) - Math.abs(a.rel)
                )
            ) {
                const zones = skill.zones
                    .map((zone) =>
                        `${engineZoneLabel(zone.name)} ${
                            engineZoneValue(zone.name, zone.wuwa)
                        } → ${engineZoneValue(zone.name, zone.coconut)} (${
                            engineZoneDelta(zone.name, zone.delta)
                        })`
                    )
                    .join("<br>") || "-"
                lines.push(
                    `| ${skill.character} | ${skill.wuwaName} | ${
                        numberText(skill.wuwaDamage)
                    } | ${numberText(skill.coconutDamage)} | ${
                        pctOf(skill.rel)
                    } | ${engineStatusLabel(skill.status)} | ${zones} |`,
                )
            }
            lines.push("")
        }
        if (engine.note) {
            lines.push(`> ${engine.note}`)
            lines.push("")
        }
    }
    lines.push("## 伤害条目")
    lines.push("")
    for (const entry of report.entries) {
        lines.push(
            `### ${entry.character} · ${entry.name}`,
        )
        lines.push("")
        lines.push(
            `- id：\`${entry.id}\`\n- 类型：${
                entry.damageTypes.join(" / ") || "-"
            }\n- 倍率：${entry.ratio} × ${entry.hits}\n- 元素：${
                entry.element || "-"
            }`,
        )
        if (entry.engine) {
            lines.push(
                `- 引擎：${numberText(entry.engine.wuwaDamage)} → ${
                    numberText(entry.engine.coconutDamage)
                }（${pctOf(entry.engine.rel)}，${
                    engineStatusLabel(entry.engine.status)
                }）`,
            )
        }
        lines.push("")
        lines.push("| 乘区 | 汇总 | 来源 |")
        lines.push("| --- | --- | --- |")
        if (!entry.zones.length) lines.push("| - | - | - |")
        for (const zone of entry.zones) {
            lines.push(
                `| ${zone.label} | ${zone.value}${
                    zoneUnit(zone.zoneId)
                } | ${zone.detail} |`,
            )
        }
        lines.push("")
        lines.push(
            "<details><summary>绑定的 Buff（" + entry.buffs.length +
                "）</summary>",
        )
        lines.push("")
        lines.push("| Buff | 作用域 | 乘区 |")
        lines.push("| --- | --- | --- |")
        for (const buff of entry.buffs) {
            const scope = buff.scope === "all"
                ? "全队"
                : buff.scope.length
                ? buff.scope.map((i) => `站位${i + 1}`).join("、")
                : "仅效应"
            const zones = buff.zones
                .map((zone) =>
                    `${zone.label} ${zone.value}${zoneUnit(zone.zoneId)}${
                        zone.override ? "（覆盖）" : ""
                    }`
                )
                .join("<br>")
            lines.push(`| ${buff.name} | ${scope} | ${zones} |`)
        }
        lines.push("")
        lines.push("</details>")
        lines.push("")
    }
    return lines.join("\n")
}

export const buildProjectReport = (
    code: string,
    detailTitle: string,
    parts: ConvertedProjectParts,
    engine?: ReportEngineComparison,
): ProjectReport => {
    const calc = parts.calculation.phase.data
    const bindings = calc?.damageEntryBuffSetIds ?? {}
    const calcTypes = calc?.damageEntryDamageTypes ?? {}
    const buffsById = new Map(
        (calc?.buffSets ?? parts.calculation.buffs).map((
            buff,
        ) => [buff.id, buff]),
    )
    const hitByBlock = new Map(
        (parts.timeline.phase.data?.damageBlocks ?? []).map((block) => [
            block.id,
            block.skillHits[0],
        ]),
    )
    const buffOrder: string[] = []
    const seenBuffIds = new Set<string>()
    for (const entry of parts.timeline.entries) {
        for (const id of bindings[entry.id] ?? []) {
            if (!buffsById.has(id) || seenBuffIds.has(id)) continue
            seenBuffIds.add(id)
            buffOrder.push(id)
        }
    }
    const buffAnchors = new Map(
        buffOrder.map((id, index) => [id, `buff-${index + 1}`]),
    )
    const entries: ReportEntry[] = parts.timeline.entries.map(
        (entry, index) => {
            const damageTypes = calcTypes[entry.id] ??
                inferEntryDamageTypes(entry)
            const blockId = /^(d\d+)/.exec(entry.id)?.[1] ?? ""
            const hit = hitByBlock.get(blockId)
            const ratio = hit?.ratio ??
                (entry.ratioValue !== undefined
                    ? `${entry.ratioValue}${
                        entry.ratioUnit === "fixed" ? "" : "%"
                    }`
                    : "-")
            const buffs = (bindings[entry.id] ?? [])
                .map((id) => buffsById.get(id))
                .filter((buff): buff is CoconutBuffInstance => !!buff)
                .map((buff) => toReportBuff(buff, buffAnchors.get(buff.id)))
            return {
                id: entry.id,
                anchor: `entry-${index + 1}`,
                character: entry.character,
                name: entry.displayName || entry.hitName,
                skillType: entry.skillType,
                element: entry.damageElement,
                damageTypes,
                ratio,
                hits: entry.hits,
                kind: entry.isEffect
                    ? "effect"
                    : entry.isTuneBreak
                    ? "tuneBreak"
                    : entry.isTuneResponse
                    ? "tuneResponse"
                    : "direct",
                ...(engine?.byBlock[entry.sourceTimelineBlockId]
                    ? { engine: engine.byBlock[entry.sourceTimelineBlockId] }
                    : {}),
                buffs,
                zones: aggregateZones(entry, buffs, damageTypes),
            }
        },
    )
    const buffUsage = new Map<string, ReportBuffEntryLink[]>()
    for (const entry of entries) {
        for (const id of bindings[entry.id] ?? []) {
            const list = buffUsage.get(id) ?? []
            list.push({
                id: entry.id,
                name: entry.name,
                character: entry.character,
                anchor: entry.anchor,
            })
            buffUsage.set(id, list)
        }
    }
    const buffs: ReportBuffItem[] = buffOrder
        .map((id) => {
            const buff = buffsById.get(id)
            if (!buff) return null
            return {
                ...toReportBuff(buff, buffAnchors.get(id)),
                source: buffSourceOf(id),
                entries: buffUsage.get(id) ?? [],
            }
        })
        .filter((buff): buff is ReportBuffItem => buff !== null)
    const report = {
        code,
        title: detailTitle,
        generatedAt: new Date().toISOString(),
        team: parts.team.slots.map((slot, index) => ({
            slot: index,
            character: slot.character ?? "",
            weapon: slot.weapon ?? "",
            chain: slot.chain ?? 0,
            refinement: slot.refinement ?? 0,
            triggerSets: slot.triggerSets,
        })),
        stages: {
            refLines: parts.timeline.phase.data?.refLines.length ?? 0,
            damageBlocks: parts.timeline.phase.data?.damageBlocks.length ?? 0,
            entries: parts.timeline.entries.length,
            buffs: (calc?.buffSets ?? parts.calculation.buffs).length,
            boundEntries: Object.keys(bindings).length,
        },
        entries,
        buffs,
        ...(engine ? { engine } : {}),
    }
    return { ...report, markdown: markdownOf(report) }
}

const buffSourceOf = (id: string): string => {
    const key = id.toLowerCase()
    const slot = /^(?:tm_)?(?:pk|tb|weapon_team_fx|weapon_fx)_(\d+)_/.exec(
        key,
    )?.[1]
    const at = slot !== undefined ? ` · 站位${Number(slot) + 1}` : ""
    if (key.includes("echo_set")) return "声骸套装" + at
    if (key.includes("echo")) return "声骸" + at
    if (key.includes("weapon")) return "武器" + at
    if (key.includes("convergence")) return "集谐" + at
    if (/^(tm_)?(pk|tb)_/.test(key) || key.includes("tpl_")) {
        return "角色本体" + at
    }
    return "其它"
}

const toReportBuff = (
    buff: CoconutBuffInstance,
    anchor?: string,
): ReportBuff => ({
    id: buff.id,
    name: buff.name,
    scope: buff.scope,
    ...(buff.condition ? { condition: buff.condition } : {}),
    ...(anchor ? { anchor } : {}),
    zones: buff.zones.map((zone) => ({
        zoneId: zone.zoneId,
        label: zoneLabel(zone.zoneId),
        value: zone.value,
        override: !!zone.override,
        ...(zone.condition ? { condition: zone.condition } : {}),
    })),
})

const escapeHtml = (value: unknown): string =>
    String(value ?? "").replace(
        /[&<>"']/g,
        (char) =>
            ({
                "&": "&amp;",
                "<": "&lt;",
                ">": "&gt;",
                '"': "&quot;",
                "'": "&#39;",
            })[char] ?? char,
    )

export const renderProjectReportHtml = (report: ProjectReport): string => {
    const team = report.team.map((slot) => {
        const detailParts: string[] = []
        if (slot.chain) detailParts.push("链 " + slot.chain)
        if (slot.refinement) detailParts.push("精 " + slot.refinement)
        const sets = slot.triggerSets
            .map((set) => set.name + "(" + set.pieces + ")")
            .join(" / ")
        if (sets) detailParts.push(sets)
        return {
            name: slot.character || "—",
            weapon: slot.weapon || undefined,
            detail: detailParts.join(" · ") || undefined,
        }
    })

    const engine = report.engine
    const consistency: ReportRow[] = []
    if (engine?.available) {
        consistency.push(
            {
                label: "鸣算屋快照总伤",
                value: numberText(engine.total.wuwa),
                note: "分享时保存的结算",
            },
            {
                label: "椰果工具箱总伤",
                value: numberText(engine.total.coconut),
                note: "服务端快照",
            },
            {
                label: "总伤偏差",
                value: pctOf(engine.total.rel),
                note: "相差 " + (engine.total.delta >= 0 ? "+" : "") +
                    numberText(engine.total.delta),
                ok: Math.abs(engine.total.rel) < 0.005,
            },
        )
    }
    consistency.push(
        {
            label: "伤害条目",
            value: String(report.entries.length),
            note: "完整转换",
        },
        {
            label: "已绑定条目",
            value: String(report.stages.boundEntries),
            note: "Buff 绑定",
        },
        {
            label: "参考线 / 伤害块",
            value: report.stages.refLines + " / " + report.stages.damageBlocks,
        },
    )

    const stats: ReportRow[] = []
    // 逐技能引擎对比优先（有静态快照时取偏差最大的若干条，价值最高）
    if (engine?.available && engine.detailed) {
        for (const skill of [...engine.skills]
            .sort((a, b) => Math.abs(b.rel) - Math.abs(a.rel))
            .slice(0, 8)) {
            stats.push({
                label: "逐技能 · " + skill.character + " " + skill.wuwaName,
                value: pctOf(skill.rel),
                note: numberText(skill.wuwaDamage) + " → " +
                    numberText(skill.coconutDamage),
                ok: Math.abs(skill.rel) < 0.005,
            })
        }
    }
    // 全局 Buff 提取列表（代表性若干条）
    for (const buff of (report.buffs ?? []).slice(0, 4)) {
        stats.push({
            label: "Buff · " + (buff.source || "全局"),
            value: buff.name + " " + numberText(Number((buff as { value?: number }).value ?? 0)),
        })
    }
    if (!stats.length) {
        stats.push({
            label: "Buff 实例",
            value: String(report.stages.buffs),
            note: "拉表阶段",
        })
    }

    const names = report.team
        .map((slot) => slot.character)
        .filter((name): name is string => typeof name === "string" && !!name)
    const artNames = portraitNames(names, 3)
    const pick = (i: number): string => artNames[i] ?? artNames[0] ?? ""
    const cardNames: [string, string, string] = [pick(0), pick(1), pick(2)]

    const ok = engine?.available
        ? Math.abs(engine.total.rel) < 0.005
        : true
    const verdictHeadline = engine?.available
        ? "鸣算屋快照 " + numberText(engine.total.wuwa) +
            " vs 椰果工具箱 " + numberText(engine.total.coconut) +
            "（偏差 " + pctOf(engine.total.rel) + "）"
        : "伤害条目 " + report.entries.length +
            " 已完整映射，Buff " + report.stages.buffs + " 条"

    return renderReportView({
        version: "v1",
        kicker: "WUWACALC → COCONUT TOOLBOX / CONVERSION AUDIT",
        title: report.title,
        code: report.code,
        meta: [
            "分享码 <code>" + escapeHtml(report.code) + "</code>",
            escapeHtml(report.generatedAt),
            engine?.available ? "双引擎快照审计" : "转换映射报告",
        ],
        team,
        verdictLabel: engine?.available
            ? (ok ? "总伤一致" : "总伤有偏差")
            : "转换完成",
        verdictOk: ok,
        verdictHeadline,
        consistency,
        stats,
        cardNames,
    })
}
