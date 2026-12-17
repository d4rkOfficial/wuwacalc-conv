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
 * ## 排轴：伤害条目挂无键位操作块，参考线只留时长
 *
 * - 官方工程自带的带键位操作块不再沿用，按伤害块位置生成**无键位操作块**
 *   （`key: ""`，`desc` 写倍率名），伤害块全部改挂到对应的操作块；
 * - 参考线只保留确定时长用的轮次 / 结束线，空名的逐技能参考线丢弃。
 *
 * **数据一致性保证**：伤害条目 id 由 `damageBlock.id + skillType + hitName + baseType`
 * 派生（工具箱 `buildDamageEntriesFromTimeline` 口径），与 `sourceType` / `sourceId` 无关。
 * 因此改绑操作块不会改变任何伤害条目、Buff 绑定或总伤。
 */

import { toEpochMillis } from "./utils.ts"
import type { Bindings } from "./http.ts"
import { fetchV2Inputs, fetchV2Project } from "./wuwacalc-v2.ts"
import { V2_PROJECT_CACHE_SECONDS } from "./wuwacalc-v2.ts"
import { fetchWorkshopDamageTypes } from "./workshop-damage-types.ts"
import {
    END_REF_LINE_ID,
    END_REF_LINE_LABEL,
    endRefLinePos,
    ratioBaseTypes,
} from "./convert-project/timeline.ts"
import type { ComparisonPoint } from "./convert-project/comparison.ts"
import {
    resolveDamageTypesForHit,
    type WorkshopDamageTypeTable,
} from "./convert-project/data/damage-types.ts"
import type {
    WuwaV2OpBlock,
    WuwaV2Project,
    WuwaV2ProjectFile,
    WuwaV2RefLine,
    WuwaV2TierRef,
    WuwaV2TimelineData,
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

/**
 * 把所有伤害块改绑到无键位操作块，并清理只用于逐技能定位的参考线。
 *
 * - 原来挂在 `op` / `ref` 上的伤害块，按原位置与角色轨生成无键位操作块
 *   （`key: ""`，`desc` 放倍率名）；同一来源、同一角色的伤害块共用一个操作块；
 * - 伤害块 id / 命中 / 非直伤数据不动（条目 identity 与 Buff 绑定不受影响）；
 * - 参考线只保留有名字 / 有秒数 / 轮次与收尾线，空名的逐技能参考线丢弃。
 */
export const rebindDamageBlocksToOpBlocks = (
    tl: WuwaV2TimelineData,
    team: unknown[] = [],
    /** `project.analysis.timings` 引用的记点参考线 id，需保留 */
    timingRefIds: readonly string[] = [],
): WuwaV2TimelineData => {
    const charIndex = new Map<string, number>()
    team.slice(0, 3).forEach((slot, index) => {
        const name = (slot as { character?: unknown } | null)?.character
        if (typeof name === "string" && name) charIndex.set(name, index)
    })
    const oldOps = new Map(
        (tl.opBlocks ?? []).map((op) => [op.id, op]),
    )
    const oldRefs = new Map(
        (tl.refLines ?? []).map((ref) => [ref.id, ref]),
    )
    const opBlocks: WuwaV2OpBlock[] = []
    const groups = new Map<
        string,
        { op: WuwaV2OpBlock; names: string[] }
    >()
    const characterOf = (db: WuwaV2TimelineData["damageBlocks"][number]) =>
        db.skillHits?.find((hit) => hit.character)?.character ??
            db.nonDirectEntries?.find((entry) => entry.character)?.character ??
            ""
    const trackOf = (
        db: WuwaV2TimelineData["damageBlocks"][number],
    ): number => {
        const index = charIndex.get(characterOf(db))
        return index !== undefined ? index : 0
    }
    const posOf = (
        db: WuwaV2TimelineData["damageBlocks"][number],
    ): number => {
        if (db.sourceType === "op") {
            return oldOps.get(db.sourceId)?.pos ?? 0
        }
        return oldRefs.get(db.sourceId)?.pos ?? 0
    }
    const cleanName = (name: string): string =>
        name.replace(/（额外）$/, "").trim()

    const damageBlocks = (tl.damageBlocks ?? []).map((db) => {
        const trackIndex = trackOf(db)
        const key = `${db.sourceType}:${db.sourceId}:${trackIndex}`
        let group = groups.get(key)
        if (!group) {
            const op: WuwaV2OpBlock = {
                id: `op${opBlocks.length}`,
                trackIndex,
                pos: posOf(db),
                key: "",
                desc: "",
                intro: false,
                switchback: false,
            }
            opBlocks.push(op)
            group = { op, names: [] }
            groups.set(key, group)
        }
        for (const hit of db.skillHits ?? []) {
            const name = cleanName(hit.hitName ?? "")
            if (name) group.names.push(name)
        }
        for (const entry of db.nonDirectEntries ?? []) {
            const name = cleanName(entry.name ?? "")
            if (name) group.names.push(name)
        }
        return {
            ...db,
            sourceType: "op" as const,
            sourceId: group.op.id,
        }
    })
    for (const group of groups.values()) {
        group.op.desc = [...new Set(group.names)].join(" · ")
    }
    // 参考线：只留时长标记（有名字 / 有秒数 / 轮次线 / 收尾线 / 记点引用线）；
    // 逐技能的空名参考线在伤害改挂操作块后不再需要。
    const timingSet = new Set(timingRefIds)
    const keptRefs: WuwaV2RefLine[] = (tl.refLines ?? []).filter((line) => {
        if (timingSet.has(line.id)) return true
        const name = String(line.name ?? line.time ?? "").trim()
        if (name) return true
        if (line.seconds !== undefined && line.seconds !== null) return true
        if (
            line.id === "end" || line.id === "right" || line.id === "left"
        ) {
            return true
        }
        return /^round\d+$/.test(line.id)
    })
    const isEndLine = (line: WuwaV2RefLine): boolean => {
        const name = String(line.name ?? line.time ?? "").trim()
        return line.id === END_REF_LINE_ID || line.id === "end" ||
            name === END_REF_LINE_LABEL
    }
    const oldEnd = keptRefs.find(isEndLine)
    const otherRefs = keptRefs.filter((line) => !isEndLine(line))
    const endLine: WuwaV2RefLine = {
        id: END_REF_LINE_ID,
        name: END_REF_LINE_LABEL,
        pos: endRefLinePos(
            ...opBlocks.map((op) => op.pos),
            ...otherRefs.map((line) => line.pos),
            oldEnd?.pos ?? 0,
        ),
        ...(oldEnd?.seconds !== undefined && oldEnd.seconds !== null
            ? { seconds: oldEnd.seconds }
            : {}),
    }
    const refLines = [...otherRefs, endLine]
    return { ...tl, refLines, opBlocks, damageBlocks }
}

/**
 * 给还没有类型的命中补类型：鸣算屋侧推导 → 工坊 info。
 *
 * 官方工程通常已由旧拉表回填（`injectDamageTypes`），这里只处理剩余缺口；
 * 已有 `damageTypes` 的命中不覆盖。
 */
export const fillInferredDamageTypes = (
    tl: WuwaV2TimelineData,
    workshop?: WorkshopDamageTypeTable,
): WuwaV2TimelineData => {
    let changed = false
    const damageBlocks = (tl.damageBlocks ?? []).map((db) => {
        let hitsChanged = false
        const skillHits = (db.skillHits ?? []).map((hit) => {
            if (hit.damageTypes?.length) return hit
            const types = resolveDamageTypesForHit(
                {
                    damageType: hit.damageType,
                    hitName: hit.hitName,
                    skillType: hit.skillType,
                    character: hit.character,
                },
                workshop,
            )
            if (!types.length) return hit
            hitsChanged = true
            return { ...hit, damageTypes: types }
        })
        if (!hitsChanged) return db
        changed = true
        return { ...db, skillHits }
    })
    return changed ? { ...tl, damageBlocks } : tl
}

/**
 * 把官方工程旧拉表里的伤害类型回填到排轴命中上。
 *
 * 官方 `project.json` 的伤害类型只存在旧拉表 `damageEntryDamageTypes`（按条目 id）里，
 * 而工具箱 v10→v11 迁移会**整表丢弃**（「伤害类型改由工坊 info 提供」），改成看
 * `skillHits[].damageTypes`、工坊 info，最后兜底「其它类型伤害」。回填这一步直接补在
 * 导入后的第一优先来源上，导入最新版工具箱后类型才不会整轴丢失。
 *
 * 条目 id 口径：`${blockId}-${skillType}|${hitName}#${baseType}`，`baseType` 由 `ratio`
 * 推出（`ratioBaseTypes()` 与工具箱 `buildDamageEntriesFromTimeline` 逐字符一致）。
 * 同一条命中可能派生多个条目（多 baseType），类型取它们并集。
 * 已有 `damageTypes` 的命中不覆盖；查不到类型的命中保持原样（留给工坊 info）。
 */
export const injectDamageTypes = (
    tl: WuwaV2TimelineData,
    damageTypes: Record<string, string[]> | undefined,
    fallback?: Record<string, string[]> | undefined,
): WuwaV2TimelineData => {
    const hasMain = !!damageTypes && Object.keys(damageTypes).length > 0
    const hasFallback = !!fallback && Object.keys(fallback).length > 0
    if (!hasMain && !hasFallback) return tl
    const lookup = (id: string): string[] =>
        damageTypes?.[id] ?? fallback?.[id] ?? []
    let changed = false
    const damageBlocks = (tl.damageBlocks ?? []).map((db) => {
        let hitsChanged = false
        const skillHits = (db.skillHits ?? []).map((hit) => {
            if (hit.damageTypes?.length) return hit
            const { pct, hasFlat } = ratioBaseTypes(hit.ratio)
            const baseTypes = [...pct, ...(hasFlat ? ["固定"] : [])]
            const types = [
                ...new Set(
                    baseTypes.flatMap((baseType) =>
                        lookup(
                            `${db.id}-${hit.skillType}|${hit.hitName}#${baseType}`,
                        )
                    ),
                ),
            ]
            if (!types.length) return hit
            hitsChanged = true
            return { ...hit, damageTypes: types }
        })
        if (!hitsChanged) return db
        changed = true
        return { ...db, skillHits }
    })
    return changed ? { ...tl, damageBlocks } : tl
}

/** 武器 / 武器被动 buff（v2 官方工程 id 形态） */
const isWeaponBuff = (buff: Record<string, unknown>): boolean =>
    /^(?:weapon_|panel_\d+_weapon_)/.test(String(buff.id ?? "")) ||
    String(buff.name ?? "").startsWith("[武器")

/** 武器 buff 的归属站位：优先单站位 scope，识别不了退到 0 */
const weaponOwnerSlot = (buff: Record<string, unknown>): number => {
    const scope = buff.scope
    if (Array.isArray(scope) && scope.length === 1) {
        const slot = Number(scope[0])
        if (Number.isInteger(slot) && slot >= 0 && slot < 3) return slot
    }
    return 0
}

/**
 * 给 v2 工程补「精炼门」标记，让工具箱的链/阶对比可用。
 *
 * 官方工程把武器精炼效果直接折进数值，buff 上没有 refinement 规则；而工具箱的
 * 对比资格要求同时存在链条件与阶条件 buff（mounted）。这里给武器 buff 补一条
 * `min: 1`（精炼恒 ≥ 1，恒成立），让条件系统认得出「这是阶条件」，不改任何数值。
 * 已有 refinement 规则时不补。
 */
export const ensureComparisonRefinementRules = (
    project: WuwaV2Project,
): void => {
    const calc = project.phases?.calculation?.data as {
        buffSets?: unknown[]
    } | null
    const lists = [calc?.buffSets, project.buffs]
        .filter((list): list is unknown[] => Array.isArray(list))
    const hasRefinement = lists.some((list) =>
        list.some((buff) => {
            const rules = (buff as { rules?: unknown } | null)?.rules
            return Array.isArray(rules) &&
                rules.some((rule) =>
                    (rule as { kind?: unknown } | null)?.kind === "refinement"
                )
        })
    )
    if (hasRefinement) return
    for (const list of lists) {
        for (const item of list) {
            if (!item || typeof item !== "object") continue
            const buff = item as Record<string, unknown>
            if (!isWeaponBuff(buff)) continue
            const rules = Array.isArray(buff.rules)
                ? [...(buff.rules as unknown[])]
                : []
            if (
                rules.some((rule) =>
                    (rule as { kind?: unknown } | null)?.kind === "refinement"
                )
            ) continue
            rules.push({
                kind: "refinement",
                charIdx: weaponOwnerSlot(buff),
                min: 1,
            })
            buff.rules = rules
        }
    }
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
        else if (rule?.kind === "refinement") {
            refinements.push({ charIdx, min: min || 1 })
        }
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
        /** 有伤害类型的命中数（导入后不再是「其它类型伤害」的那些） */
        damageTypeHits: number
    }
}

/**
 * 组装转换结果：拉官方工程（+seed 校验），回填伤害类型，排轴全部锚回参考线。
 */
export const convertV2Project = (
    file: WuwaV2ProjectFile,
    options: {
        projectId?: string
        name?: string
        exportedAt?: number
        /** `inputs.json` 的 `seed.damageTypes`；官方工程旧拉表缺失时兜底 */
        fallbackDamageTypes?: Record<string, string[]>
        /** 工坊 info 的逐行类型；鸣算屋数据推不出来时兜底 */
        workshopDamageTypes?: WorkshopDamageTypeTable
        /** 链/阶对比变体（来自目录多档 tier）；>=2 个才写入 `project.comparison` */
        comparison?: ComparisonPoint[]
    } = {},
): V2ConvertResult => {
    // 深拷贝：转换过程会补类型 / 回填 rules / 清空操作块，不能污染调用方（重试会复用同一份上游数据）
    const project: WuwaV2Project = structuredClone(
        file.project ?? {} as WuwaV2Project,
    )
    const phases = { ...(project.phases ?? {}) }
    const rawTimeline = (phases.timeline?.data ?? {
        refLines: [],
        opBlocks: [],
        damageBlocks: [],
    }) as WuwaV2TimelineData
    // 伤害类型：官方工程只写在旧拉表里（v11 导入时会丢），按条目 id 回填到命中上
    const calcRaw = (phases.calculation?.data ?? {}) as {
        damageEntryDamageTypes?: Record<string, string[]>
    }
    const typedTimeline = fillInferredDamageTypes(
        injectDamageTypes(
            rawTimeline,
            calcRaw.damageEntryDamageTypes,
            options.fallbackDamageTypes,
        ),
        options.workshopDamageTypes,
    )
    // 排轴：伤害块改挂无键位操作块，参考线只留时长与记点线
    const timingIds = ((project.analysis?.timings ?? []) as {
        refLineId?: unknown
    }[]).map((entry) => String(entry?.refLineId ?? ""))
        .filter(Boolean)
    const timeline = rebindDamageBlocksToOpBlocks(
        typedTimeline,
        project.team,
        timingIds,
    )
    // 结束线 id 由 end/right 统一为 right；同步改写 analysis.timings 的引用
    const oldEndIds = new Set(
        (rawTimeline.refLines ?? []).filter((line) => {
            const name = String(line.name ?? line.time ?? "").trim()
            return line.id === "end" || line.id === END_REF_LINE_ID ||
                name === END_REF_LINE_LABEL
        }).map((line) => line.id),
    )
    const analysis = project.analysis && Array.isArray(project.analysis.timings)
        ? {
            ...project.analysis,
            timings: (project.analysis.timings as {
                refLineId?: unknown
                seconds?: unknown
            }[]).map((entry) => {
                const id = String(entry?.refLineId ?? "")
                return oldEndIds.has(id) && id !== END_REF_LINE_ID
                    ? { ...entry, refLineId: END_REF_LINE_ID }
                    : entry
            }),
        }
        : project.analysis
    const damageTypeHits = (timeline.damageBlocks ?? []).reduce(
        (sum, db) =>
            sum +
            (db.skillHits ?? []).filter((hit) => hit.damageTypes?.length)
                .length,
        0,
    )

    const adapted: WuwaV2Project = {
        ...project,
        ...(analysis !== undefined ? { analysis } : {}),
        ...(options.projectId ? { id: options.projectId } : {}),
        ...(options.name ? { name: options.name } : {}),
        ...(options.comparison && options.comparison.length >= 2
            ? { comparison: options.comparison }
            : {}),
        phases: {
            ...phases,
            team: phases.team ?? { locked: true, data: null },
            timeline: {
                ...(phases.timeline ?? { locked: true }),
                data: timeline,
            },
            calculation: phases.calculation ?? { locked: true, data: null },
            config: phases.config ?? { locked: true, data: null },
        },
    }

    // 对比变体（>=2）时，给官方工程补精炼门标记，让工具箱的链/阶对比可用
    if (options.comparison && options.comparison.length >= 2) {
        ensureComparisonRefinementRules(adapted)
    }

    // 条件 buff：把最新版工具箱的 rules 派生出复核引擎读的 condition（保留 rules）
    const calc = adapted.phases.calculation?.data as {
        buffSets?: unknown[]
    } | null
    for (const buff of calc?.buffSets ?? []) deriveConditionFromRules(buff)
    for (const buff of (adapted.buffs ?? []) as unknown[]) {
        deriveConditionFromRules(buff)
    }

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
            damageTypeHits,
        },
    }
}

/** 时间线里是否还有没拿到伤害类型的命中（用于决定要不要查工坊 info） */
export const hasUntypedHits = (file: WuwaV2ProjectFile): boolean =>
    (file.project?.phases?.timeline?.data?.damageBlocks ?? []).some((db) =>
        (db.skillHits ?? []).some((hit) => !hit.damageTypes?.length)
    )

/** 下载端点：拉官方工程 + seed，做转换，返回工程文件与标题 */
export const fetchAndConvertV2 = async (
    ref: WuwaV2TierRef,
    env: Bindings,
    titleHint?: string,
    /** 链/阶对比变体（来自目录多档 tier）；报告端可不传 */
    options: { comparison?: ComparisonPoint[] } = {},
): Promise<
    | {
        ok: true
        file: WuwaV2ProjectFile
        title: string
        stats: V2ConvertResult["stats"]
    }
    | { ok: false; response: Response }
> => {
    const [projectRes, inputsRes] = await Promise.all([
        fetchV2Project(env, ref),
        fetchV2Inputs(env, ref),
    ])
    if (!projectRes.ok) return projectRes
    // seed 非必需：官方工程旧拉表缺 `damageEntryDamageTypes` 时，用 seed 的同一份表兜底
    const seed = inputsRes.ok ? inputsRes.data.seed : undefined
    const convertOptions = {
        projectId: `${ref.code}__${ref.tier || "base"}`,
        name: titleHint || projectRes.data.project?.name,
        fallbackDamageTypes: seed?.damageTypes,
        comparison: options.comparison,
    }
    let result = convertV2Project(projectRes.data, convertOptions)
    // 鸣算屋数据推不出来时才查工坊 info（同一份请求内最多一轮）
    if (hasUntypedHits(result.file)) {
        const teamNames = (projectRes.data.project?.team ?? [])
            .map((slot) => (slot as { character?: string })?.character)
            .filter((name): name is string => !!name)
        const workshop = await fetchWorkshopDamageTypes(env, teamNames)
        if (Object.keys(workshop).length) {
            result = convertV2Project(projectRes.data, {
                ...convertOptions,
                workshopDamageTypes: workshop,
            })
        }
    }
    return {
        ok: true,
        file: result.file,
        title: titleHint || projectRes.data.project?.name || ref.code,
        stats: result.stats,
    }
}

export { toEpochMillis, V2_PROJECT_CACHE_SECONDS }
