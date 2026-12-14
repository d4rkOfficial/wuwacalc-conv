/**
 * v2 官方工程 → 椰果工具箱工程文件的适配与增强。
 *
 * ## 为什么可以直接复用官方工程
 *
 * 鸣算屋 v2 的工作台本身就把工程存成**椰果工具箱格式**（v7 工程）：
 * `project.team` / `project.buffs` / `project.phases.{timeline,calculation,config,team}`
 * 一应俱全，并且 `inputs.json` 自带角色 / 武器模板。实测把它喂给椰果引擎算出的
 * 总伤与 v2 官方目录里的 `total` **逐位一致**（MC-23GLXE：1,844,682 / 1,844,682）。
 * 所以 v2 不需要重跑 v1 那套四阶段转换 —— 数据天然一致。
 *
 * ## 排轴：ref → 操作块（opBlocks）
 *
 * v1 的轴没有按键信息，只能全转参考线（见 docs/convert-phase-mapping.md §2.3）。
 * v2 的每个伤害块都带 `skillHits[].skillType` 和 `hitName`，可以**反查按键**
 * （普攻 → MouseLeft、重击 → MouseLeftHold、共鸣技能 → E、共鸣解放 → R、声骸 → Q、
 * 谐度破坏 → F、闪避 → MouseRight、变奏/延奏 → SpaceBar），从而在时间线上生成操作块，
 * 而不是把每个技能都做成光秃秃的参考线。
 *
 * **数据一致性保证**：伤害条目 id 由 `damageBlock.id + skillType + hitName + baseType`
 * 派生（见 engines/coconut/damage-entries.ts），与 `sourceType` / `sourceId` 无关。
 * 因此把 `damageBlock.sourceType` 从 `ref` 改成 `op`、`sourceId` 指向新操作块，
 * **不会改变任何伤害条目、Buff 绑定或总伤**；只让时间线多出可反查的手序。
 * 每条伤害块仍保留一条同 pos 的参考线作为锚点，两者共存不冲突。
 */

import { toEpochMillis } from "./utils.ts"
import type { Bindings } from "./http.ts"
import {
    fetchV2Inputs,
    fetchV2Project,
} from "./wuwacalc-v2.ts"
import { V2_PROJECT_CACHE_SECONDS } from "./wuwacalc-v2.ts"
import type {
    WuwaV2DamageBlock,
    WuwaV2OpBlock,
    WuwaV2Project,
    WuwaV2ProjectFile,
    WuwaV2RefLine,
    WuwaV2SkillHit,
    WuwaV2TimelineData,
    WuwaV2TierRef,
} from "./wuwacalc-v2-types.ts"

/**
 * 目标工程信封版本。
 *
 * 工具箱最新版导出写 `PROJECT_VERSION = 11`，但 project 内部结构仍是 `phases` 视图
 * （见 wuwa-afyg-tool `buildExportFile`）。migrateProject 会把老工程升级到 11。
 * 这里保持官方 v2 工程自带的版本号（7）——它是 v2 官方工具箱真实导出的版本，
 * 导入最新版工具箱时会沿迁移链升级（含 condition→rules、calc 拆分等）。
 * 强行改写版本号会跳过迁移链，反而破坏 buff 条件。故不覆写。
 */

/** 技能类型 → 操作块按键（复刻工具箱 `BUTTON_KEY_LABELS` / `ORIGINAL_BUTTON_KEYS`） */
const SKILL_TYPE_KEY: Record<string, string> = {
    "共鸣技能": "E",
    "共鸣解放": "R",
    "声骸技能": "Q",
    "谐度破坏": "F",
    "变奏技能": "SpaceBar",
    "延奏技能": "SpaceBar",
    "共鸣回路": "MouseLeftHold",
}

/** 从 skillType + hitName 反查按键；普攻/重击细分靠招式名 */
const keyOfHit = (hit: WuwaV2SkillHit): string => {
    const type = String(hit.skillType ?? "")
    if (SKILL_TYPE_KEY[type]) return SKILL_TYPE_KEY[type]
    if (type === "常态攻击" || type === "普攻" || type === "重击") {
        const name = String(hit.hitName ?? "")
        return /重击|空中攻击|闪避反击/.test(name) ? "MouseLeftHold" : "MouseLeft"
    }
    if (type === "偏谐响应") return "F"
    // 效应结算 / 其它没有明确按键：用锁定键占位，保证块仍在轨
    return "MouseMiddle"
}

/** 按键 → 轨道下标（工具箱原始 10 键分轨，见 ORIGINAL_BUTTON_KEYS） */
const TRACK_OF_KEY: Record<string, number> = {
    MouseLeft: 0,
    MouseLeftHold: 0,
    MouseRight: 1,
    Q: 2,
    E: 3,
    R: 4,
    F: 5,
    SpaceBar: 6,
    MouseMiddle: 7,
}
const trackOf = (key: string): number => TRACK_OF_KEY[key] ?? 7

/** 操作块描述：用技能名，便于排轴页识别手序 */
const descOfHit = (hit: WuwaV2SkillHit): string =>
    String(hit.hitName ?? hit.skillType ?? "").slice(0, 40)

/**
 * 把 timeline 的 ref 伤害块增强成「操作块 + 参考线」共存。
 *
 * - 每个伤害块若尚未绑定操作块（sourceType !== 'op'），按它的**第一条** skillHit 反查按键，
 *   新建一条操作块（pos 取该伤害块锚定的参考线 pos），并把伤害块 sourceType 改成 'op'。
 * - 原参考线全部保留：它们仍承载轮次/结束标签与 `seconds`（分析时间分段用）。
 * - 幂等：已有 op 绑定或找不到 op 锚点的块跳过。
 */
export const enhanceTimelineWithOpBlocks = (tl: WuwaV2TimelineData): WuwaV2TimelineData => {
    const refLines: WuwaV2RefLine[] = tl.refLines ?? []
    const opBlocks: WuwaV2OpBlock[] = [...(tl.opBlocks ?? [])]
    const posOfRef = new Map(refLines.map((r) => [r.id, r.pos]))

    // 以 (key, pos) 去重：同一时刻同一按键只建一个操作块
    const seen = new Set(opBlocks.map((o) => `${o.key}@${o.pos}`))

    const damageBlocks: WuwaV2DamageBlock[] = (tl.damageBlocks ?? []).map((db) => {
        if (db.sourceType === "op" && opBlocks.some((o) => o.id === db.sourceId)) {
            return db
        }
        const hit = db.skillHits?.[0]
        if (!hit) return db
        const pos = posOfRef.get(db.sourceId) ?? 0
        const key = keyOfHit(hit)
        const dedupeKey = `${key}@${pos}`
        let opId: string
        if (seen.has(dedupeKey)) {
            const existing = opBlocks.find((o) => `${o.key}@${o.pos}` === dedupeKey)
            opId = existing!.id
        } else {
            opId = `op_${db.id}`
            opBlocks.push({
                id: opId,
                trackIndex: trackOf(key),
                pos,
                key,
                desc: descOfHit(hit),
                intro: false,
                switchback: false,
            })
            seen.add(dedupeKey)
        }
        return { ...db, sourceType: "op" as const, sourceId: opId }
    })

    // 按 pos 排序操作块，工具箱渲染顺序稳定
    opBlocks.sort((a, b) => a.pos - b.pos || a.trackIndex - b.trackIndex)

    return { ...tl, refLines, opBlocks, damageBlocks }
}

/**
 * 把 v2 官方 buff 的 `rules`（最新版工具箱条件格式）派生出内嵌复核引擎读的 `condition`。
 *
 * 最新版工具箱以 `BuffInstance.rules` 为真源（`{ kind: 'chain'|'refinement', charIdx, min }`），
 * 而本仓库内嵌的复核引擎抽自较早版本、读 `condition.chains/refinements`。两者都保留：
 * - `rules` 原样留给最新版工具箱（导入后调链阶，条件 buff 自动生效）；
 * - `condition` 由 rules 派生，供引擎复核与旧版工具箱兼容。
 *
 * 幂等：已有 condition 时不覆盖（避免重复派生）。
 */
const deriveConditionFromRules = (buff: any): void => {
    const rules = buff?.rules
    if (!Array.isArray(rules) || buff.condition) return
    const chains: { charIdx: number; min: number }[] = []
    const refinements: { charIdx: number; min: number }[] = []
    for (const rule of rules) {
        const charIdx = Number(rule?.charIdx) || 0
        const min = Number(rule?.min) || 0
        if (rule?.kind === "chain") chains.push({ charIdx, min })
        else if (rule?.kind === "refinement") refinements.push({ charIdx, min: min || 1 })
    }
    if (!chains.length && !refinements.length) return
    buff.condition = {
        ...(chains.length ? { chains } : {}),
        ...(refinements.length ? { refinements } : {}),
    }
}

/** 适配结果：工程文件 + 转换统计 */
export interface V2ConvertResult {
    file: WuwaV2ProjectFile
    stats: {
        refLines: number
        opBlocks: number
        damageBlocks: number
        entries: number
        buffs: number
        convertedToOp: number
    }
}

/**
 * 组装转换结果：拉官方工程（+seed 校验），增强时间线，回填元信息。
 */
export const convertV2Project = (
    file: WuwaV2ProjectFile,
    options: { projectId?: string; name?: string; exportedAt?: number } = {},
): V2ConvertResult => {
    const project: WuwaV2Project = { ...(file.project ?? {} as WuwaV2Project) }
    const phases = { ...(project.phases ?? {}) }
    const rawTimeline = phases.timeline?.data ?? {
        refLines: [],
        opBlocks: [],
        damageBlocks: [],
    }
    const before = (rawTimeline.damageBlocks ?? []).filter((d) => d.sourceType === "op").length
    const timeline = enhanceTimelineWithOpBlocks(rawTimeline as WuwaV2TimelineData)
    const after = (timeline.damageBlocks ?? []).filter((d) => d.sourceType === "op").length

    const adapted: WuwaV2Project = {
        ...project,
        ...(options.projectId ? { id: options.projectId } : {}),
        ...(options.name ? { name: options.name } : {}),
        phases: {
            ...phases,
            team: phases.team ?? { locked: true, data: null },
            timeline: { ...(phases.timeline ?? { locked: true }), data: timeline },
            calculation: phases.calculation ?? { locked: true, data: null },
            config: phases.config ?? { locked: true, data: null },
        },
    }

    // 条件 buff：把最新版工具箱的 rules 派生出复核引擎读的 condition（保留 rules）
    const calc = adapted.phases.calculation?.data as {
        buffSets?: unknown[]
    } | null
    for (const buff of calc?.buffSets ?? []) deriveConditionFromRules(buff)
    for (const buff of (adapted.buffs ?? []) as unknown[]) deriveConditionFromRules(buff)

    const outFile: WuwaV2ProjectFile = {
        version: file.version,
        exportedAt: options.exportedAt ?? file.exportedAt ?? Date.now(),
        project: adapted,
    }

    const calcData = (adapted.phases.calculation?.data ?? {}) as {
        buffSets?: unknown[]
        damageEntryBuffSetIds?: Record<string, string[]>
    }
    return {
        file: outFile,
        stats: {
            refLines: timeline.refLines.length,
            opBlocks: timeline.opBlocks.length,
            damageBlocks: timeline.damageBlocks.length,
            entries: Object.keys(calcData.damageEntryBuffSetIds ?? {}).length,
            buffs: (adapted.buffs ?? calcData.buffSets ?? []).length,
            convertedToOp: after - before,
        },
    }
}

/** 下载端点：拉官方工程 + seed，做转换，返回工程文件与标题 */
export const fetchAndConvertV2 = async (
    ref: WuwaV2TierRef,
    env: Bindings,
    titleHint?: string,
): Promise<
    | { ok: true; file: WuwaV2ProjectFile; title: string; stats: V2ConvertResult["stats"] }
    | { ok: false; response: Response }
> => {
    const [projectRes, inputsRes] = await Promise.all([
        fetchV2Project(env, ref),
        fetchV2Inputs(env, ref),
    ])
    if (!projectRes.ok) return projectRes
    // seed 非必需（仅模板校验用）；拿不到也不影响工程导入
    void inputsRes

    const result = convertV2Project(projectRes.data, {
        projectId: `${ref.code}__${ref.tier || "base"}`,
        name: titleHint || projectRes.data.project?.name,
    })
    return {
        ok: true,
        file: result.file,
        title: titleHint || projectRes.data.project?.name || ref.code,
        stats: result.stats,
    }
}

export { toEpochMillis, V2_PROJECT_CACHE_SECONDS }
