/**
 * 阶段二 · **排轴** → `phases.timeline`（工具箱 `TimelineData`）。
 *
 * 规则见 `docs/convert-phase-mapping.md` 第二节，要点：
 * - 轴条目 = `members[i].phases[].skills[]`（直伤）∪ `rotationCatalog` 里未被引用的条目
 *   ∪ `specialSkills.items[]`（非直伤），统一按时间排序；
 * - **时间**来自 `rotationCatalog[].axisOffsetPx`，实测 `40px = 1 秒`；
 * - 伤害条目绑定到**无键位操作块**（`key: ""`，`desc` 放倍率名）；
 *   操作块落在角色轨上，伤害块仍挂「伤害绑定」末轨；
 * - 参考线只用于确定时长：每轮边界与收尾线写累计秒数，不再为每个技能铺参考线；
 * - 同一技能的技能本体 /（额外）/ 多 Hit 共用一个操作块。
 */

import { optionalString, toInt } from "../utils.ts"
import {
    collectMultAddEffects,
    EXTRA_RATIO_PLACEHOLDER,
    EXTRA_RATIO_SUFFIX,
    globalBuffActiveOf,
    type MultAddEffect,
    resolveSkillMultAdds,
} from "./extra-ratio.ts"
import { EMPTY_TABLES, type ProjectTables } from "./tables.ts"
import {
    type CoconutDamageBlock,
    type CoconutDamageEntry,
    type CoconutNonDirectEntry,
    type CoconutOpBlock,
    type CoconutPhaseState,
    type CoconutRefLine,
    type CoconutSkillHit,
    type CoconutTimelineData,
    TEAM_SIZE,
    type WuwaCalcAxisPhase,
    type WuwaCalcAxisSkill,
    type WuwaCalcMember,
    type WuwaCalcMultComponent,
    type WuwaCalcProjectPayload,
    type WuwaCalcRotationEntry,
    type WuwaCalcSpecialCharacter,
    type WuwaCalcSpecialSkillItem,
} from "./types.ts"
import {
    ACTION_SKILL_TYPES,
    EFFECT_ELEMENTS,
    SCALE_SUFFIX,
    SKILL_TYPE_BY_DAMAGE_TYPE,
} from "./data/game.ts"
import { inferDamageTypesFromUpstream } from "./data/damage-types.ts"
import {
    getEffectBurstMultiplier,
    getEffectMultiplier,
    hasEffect,
} from "./data/effects.ts"

// ── 常量 ──────────────────────────────────────────────────────────────────────

/** 上游轴的像素密度：实测 member0 最大 998px ↔ `axisDuration` 25s */
export const UPSTREAM_PX_PER_SECOND = 40

/** 工具箱 `MAX_POS = SIDE_PAD + MAX_TIME * PPS` = 48 + 180 × 60 */
export const MAX_POS = 10848

/** 工具箱时间轴：1 秒 = 60px，左边界留白 48px */
export const TIMELINE_PPS = 60
export const TIMELINE_SIDE_PAD = 48

const timelinePosOf = (seconds: number): number => {
    const raw = TIMELINE_SIDE_PAD +
        (Number.isFinite(seconds) ? seconds : 0) * TIMELINE_PPS
    return Math.max(TIMELINE_SIDE_PAD, Math.min(MAX_POS, Math.round(raw)))
}

/** 末尾追加的收尾参考线文案（与工具箱默认的 `right` 线一致） */
export const END_REF_LINE_LABEL = "结束"

/** 收尾参考线的固定 id（工具箱识别为结束线） */
export const END_REF_LINE_ID = "right"

/** 结束线右侧额外留白（与工具箱 `RIGHT_EXTRA` 一致） */
export const END_REF_LINE_EXTRA = 500

/** 结束线位置：在所有操作块、前置参考线与工具箱默认右边界之后 */
export const endRefLinePos = (...positions: number[]): number =>
    Math.max(MAX_POS, ...positions) + END_REF_LINE_EXTRA

/**
 * 伤害块固定挂在**最后一轨「伤害绑定」**上。
 *
 * 工具箱里 `getTRACKS() = [...角色名, '伤害绑定']`，而排轴的伤害叠层只渲染
 * `trackIndex === getTRACKS().length - 1` 的块（`timeline-damage-overlay.svelte`）——
 * 挂到角色轨上等于不可见。角色归属由 `skillHits[].character` 表达，与轨道无关。
 */
export const DAMAGE_TRACK_INDEX = TEAM_SIZE

/**
 * 上游 `damageType` → 椰果 `skillType`。
 *
 * 工具箱的 `声骸技能` **不是**「造成声骸技能伤害」，而是**装备声骸的技能**；
 * 名字里点明了招式类别的按招式类别落，名字里看不出招式的才是装备声骸技能。
 */
const skillTypeOf = (damageType: string, names: string[]): string => {
    if (damageType === "声骸") {
        for (const name of names) {
            for (const [keyword, skillType] of ACTION_SKILL_TYPES) {
                if (name.includes(keyword)) return skillType
            }
        }
    }
    return SKILL_TYPE_BY_DAMAGE_TYPE[damageType] ?? ""
}

// ── 小工具 ────────────────────────────────────────────────────────────────────

/** 收敛浮点噪声：上游倍率常带 1e-14 级尾巴（如 `413.55000000000007`） */
const roundNumber = (value: number): number => Math.round(value * 100) / 100

/**
 * 倍率 → 椰果的 ratio 字符串：**直接用上游的原始复合倍率 `baseMult`**。
 *
 * 上游多段技能的 `baseMult` 就是「总倍率」（`Σ rate × count`，如
 * `37.88%×4 + 117.83%×3 → 505.01%`），`multComponents` 只是给「倍率拆分」用的构成。
 * 既然不再拆段，就把这条原始数值原样写成一条 ratio（`505.01%`），
 * 工具箱 `ratioValue = Σ(rate × mult) × hits` 得到的仍是同一个总伤害。
 *
 * 生命 / 防御缩放的技能必须带后缀（`15.86%生命`），否则工具箱会按「攻击」缩放，
 * 既有伤害算错，伤害条目 id 也会落到 `#攻击` 上。
 *
 * 只有 `baseMult` 缺失 / 为 0（老格式）时才退回 `multComponents` 求和。
 * **追加倍率**（`multAdd`）不在这里，另开「（额外）」条目，见 `extra-ratio.ts`。
 */
const toRatio = (
    components: WuwaCalcMultComponent[] | null | undefined,
    baseMult: unknown,
    scaleStat: unknown,
    fixedDamage = false,
): string => {
    const suffix = SCALE_SUFFIX[optionalString(scaleStat) ?? ""] ?? ""
    const single = Number(baseMult)
    // `multComponents` 存在时，**它才是总倍率**。
    // 上游大部分工程 `baseMult` 已经等于 Σ(rate × count)；但新快照里出现过
    // 「catalog.baseMult 是单段、phase.baseMult 是总倍率」与反过来的两种写法
    // （MC-U5UNZC 千咲 A2/A3）。只有分段和能同时解释这两种，所以优先用它。
    const componentTotal = (components ?? []).reduce((sum, c) => {
        const rate = Number(c?.rate)
        if (!Number.isFinite(rate)) return sum
        return sum + rate * Math.max(1, toInt(c?.count, 1))
    }, 0)
    const total = (components?.length ?? 0) > 0 ? componentTotal : single
    if (Number.isFinite(total) && total !== 0) {
        // 固定伤害（上游 `fixedDamage: true`）不能写成百分比：工具箱会按
        // 「倍率 × 面板」算，666 会变成 666% × 攻击；不带 % 才是固定值 666。
        return fixedDamage
            ? `${roundNumber(total)}`
            : `${roundNumber(total)}%${suffix}`
    }
    return ""
}

/**
 * 复刻工具箱 `parseValueString` 的 `baseType` 判定，用来拼伤害条目 id。
 *
 * 条目 id 形如 `${blockId}-${skillType}|${hitName}#${baseType}`，
 * 其中 `baseType` 由 ratio 字符串推导：无后缀按「攻击」，`%生命` / `%防御` 取后缀，
 * 纯数值分段落 `固定`。详见 `docs/convert-phase-mapping.md`。
 */
export const ratioBaseTypes = (
    ratio: string,
): { pct: string[]; hasFlat: boolean } => {
    interface Comp {
        baseType: string
        implicit: boolean
        flat: boolean
    }
    const comps: Comp[] = []
    for (const part of ratio.split("+").map((s) => s.trim()).filter(Boolean)) {
        const pctIndex = part.indexOf("%")
        if (pctIndex === -1) {
            const flat = Number.parseFloat(part)
            if (Number.isFinite(flat) && flat !== 0) {
                comps.push({ baseType: "固定", implicit: false, flat: true })
            }
            continue
        }
        let suffix = part.slice(pctIndex + 1)
        // `%*4生命` 里的 `*N` 先剥掉，剩下的才是词条后缀
        while (/^\*\d+/.test(suffix)) suffix = suffix.replace(/^\*\d+/, "")
        comps.push({
            baseType: suffix === "" ? "攻击" : suffix,
            implicit: suffix === "",
            flat: false,
        })
    }

    // contextBaseType：最后一个「非固定且非隐式」的分量，全隐式时回落「攻击」
    let context = "攻击"
    for (let i = comps.length - 1; i >= 0; i--) {
        if (comps[i].flat) continue
        if (!comps[i].implicit) {
            context = comps[i].baseType
            break
        }
    }

    const pct = new Set<string>()
    let hasFlat = false
    for (const comp of comps) {
        if (comp.flat) hasFlat = true
        else pct.add(comp.implicit ? context : comp.baseType)
    }
    return { pct: [...pct], hasFlat }
}

/**
 * 角色元素：上游 payload 没有直接字段。
 *
 * 用面板来源里**属性增伤**那条反推 —— 它的 id 形如 `..._attr_{元素}`，
 * 实测至少有三种写法，**中缀不固定**，所以不能用 `^echo_panel_attr_` 这种死前缀：
 *
 * ```
 * echo_panel_attr_热熔           （爱达千）
 * echo_main_panel_attr_热熔      （景燃，中缀多了 main_）
 * echo_set_panel_27_2_热熔       （套装件数触发，没有 attr_）
 * ```
 *
 * 技能自带 `damageElement`（声骸技能）时优先用它，见 {@link toSkillHit}。
 *
 * TODO(角色元素表): 若后续能拿到权威的角色→元素表，替换掉这个推断。
 */
const characterElement = (member: WuwaCalcMember): string => {
    for (const source of member.char?.attrBonusSources ?? []) {
        const matched = /(?:^|_)attr_([\p{Script=Han}]+)$/u.exec(
            optionalString(source?.id) ?? "",
        )
        if (matched) return matched[1]
    }
    return ""
}

/** `specialSkills` 的站位花名册：`id → 角色名` */
const rosterNames = (payload: WuwaCalcProjectPayload | null | undefined) => {
    const map = new Map<string, string>()
    const push = (
        characters: WuwaCalcSpecialCharacter[] | null | undefined,
    ) => {
        for (const entry of characters ?? []) {
            const id = optionalString(entry?.id)
            const name = optionalString(entry?.name)
            if (id && name) map.set(id, name)
        }
    }
    push(payload?.specialSkills?.characters)
    for (const member of (payload?.members ?? []).slice(0, TEAM_SIZE)) {
        for (const round of member?.cycleConfig?.rounds ?? []) {
            push(round?.specialSkills?.characters)
        }
    }
    return map
}

// ── 轴条目 ────────────────────────────────────────────────────────────────────

/** 一个技能段上的 buff 选中态（鸣算屋是**逐技能**存的，不是全局一份） */
export interface SkillState {
    /** buffId → 该技能时点是否生效 */
    active: Record<string, boolean>
    /** buffId → 该技能时点的叠层数 */
    stacks: Record<string, number>
}

/** 轴上的一条：直伤、效应，或处决/响应 */
interface AxisItem {
    /** 秒（由 axisOffsetPx 换算，已加上轮次起点） */
    seconds: number
    trackIndex: number
    character: string
    kind: "direct" | "nonDirect"
    /** 直伤 */
    hit?: CoconutSkillHit
    /** 非直伤 */
    nonDirect?: CoconutNonDirectEntry
    /** 非直伤是否有自己独立的参考线（效应为 true；处决/响应为 false，跟同组共用） */
    ownLine: boolean
    /**
     * 同组标记：**同一个技能的倍率条目与它的「（额外）」条目**共用一条参考线。
     * 技能本体落线，「（额外）」贴在它上面 —— 同一瞬间的同一招不该占两条线。
     */
    groupKey?: string
    /**
     * 「（额外）」条目要承载的追加倍率（上游 `multAdd`）：buff id + 层数（固定段为 `null`）
     * + 技能名键（同一条 buff 可以有多条点名不同技能的效果，命火就是劫魄 / 踏罡两条）。
     * 拉表阶段据此把 `extraRatio` 变体绑到它上面。
     */
    extraRatioKeys?: {
        buffId: string
        layer: number | null
        skillNamesKey: string
    }[]
    /**
     * 该条目**认**的名字：技能库全名 / 轴上短名 / 目录名。
     *
     * 显示名被缩成短名后，上游 buff 的 `librarySkillNames`（全名）就对不上了，
     * 所以拉表阶段拿这份名单做名称匹配（见 `docs` 2.3.4）。
     */
    names?: string[]
    /** 产生这条的技能选中态（叠层 / 生效），供拉表按层绑定 */
    state?: SkillState
    /** 特殊技能条目的上游 id（同一份团队特殊技能会在每个成员里各复制一份，用它去重） */
    specialKey?: string
    /** 多轮工程的轮次下标 */
    roundIndex: number
}

const toSkillHit = (
    entry: WuwaCalcRotationEntry,
    hitName: string,
    names: string[],
    character: string,
    element: string,
    skillType: string,
): CoconutSkillHit => {
    const damageType = optionalString(entry.damageType) ?? ""
    const alsoAsEffect = optionalString(entry.alsoAsEffect)
    // v11 起工具箱只认条目自带的 `damageTypes`（不再按名字推断），而旧拉表的
    // `damageEntryDamageTypes` 会在导入时被迁移丢掉 —— 所以类型必须在排轴这一步就写进命中。
    // 取值顺序：上游 `damageType` → 命中名 / 技能类型推导；仍推不出时由下载侧查工坊 info 回填。
    const damageTypes = inferDamageTypesFromUpstream({
        damageType,
        hitName,
        names,
        alsoAsEffect,
        skillType,
    })
    return {
        hitName,
        // 技能库的 skillType 是权威口径（damageType 只表示「算哪种伤害」）；
        // 查不到时才退回 damageType/名字推断（由调用方算好传进来）。
        skillType,
        // 倍率由调用方填（`toRatio`），段数放在 `hits` 上
        ratio: "",
        element: optionalString(entry.damageElement) || element,
        character,
        hits: 1,
        // 上游的伤害类型原样带走，拉表阶段也用它落 `damageEntryDamageTypes`（旧版工具箱）
        ...(damageType ? { damageType } : {}),
        ...(damageTypes.length ? { damageTypes } : {}),
        // 同时视为某种效应（如卡提希娅部分普攻同时算风蚀）：
        // 拉表阶段会把它追加成第二伤害类型，Buff 条件按「类型数组任一命中」生效
        ...(alsoAsEffect ? { alsoAsEffect } : {}),
    }
}

/**
 * 用户看到的倍率名（工具箱 `hitName`）。
 *
 * - **装备声骸技能**（`skillType === '声骸技能'`）用工具箱**自己的**叫法 `伤害N`：
 *   这类条目显示时工具箱会自动拼上「装备声骸名·」前缀（`echoes[0].name·`），
 *   行名再用声骸名就成了 `梦魇·赫卡忒·梦魇·赫卡忒`；而工具箱原生工程里，
 *   声骸技能的命中名本来就是 `伤害1` / `伤害2`（`nanoka/utils.ts` 的
 *   `makeEchoSkillValues()` 逐个 damage 条目命名），所以这里跟它对齐。
 *   序号 = **倍率分量的序号**：实测上游分量与椰果声骸库的 `伤害N` 一一对应
 *   （`梦魇·赫卡忒` 一段 152.38% ↔ `伤害1`；没有分量的「（短按）」条目
 *   `baseMult` 就是 `伤害1`，如 `无归的谬误（短按）` 15.85% / `迷胧幻蛾（短按）` 405%）。
 * - 其余技能用**鸣算屋轴上的短名**（`skills[].name`：`亡与死的乐章` / `普攻·赫卡忒第二段` /
 *   `蛰幻第一段`），不用技能库全名（`新世界狂想曲·亡与死的乐章`）—— 排轴与拉表里显示的就是
 *   这个名字，全名太长，把真正要看的招式名挤没了；
 * - **一个技能只落一条**，所以不需要段号。名字里自带的「第N段」是**招式本身**的第几段
 *   （`广域观测模式第三段`），照原样保留；
 * - **id 的唯一性不靠这个名字**（每个技能各占一个伤害块，`blockId` 已经区分），
 *   所以重名不会撞 id；需要按名称匹配 Buff 时走 `CoconutDamageEntry.skillNames`。
 */
const displayNameOf = (
    candidates: (string | undefined)[],
    skillType: string,
    equipmentEcho = false,
): string => {
    // 装备声骸技能用工具箱的「伤害N」；但角色技能也可能标成 `声骸技能`
    // （如仇远「6链·退出状态」），不能一律改成「伤害1」。
    if (skillType === "声骸技能" && equipmentEcho) return "伤害1"
    return candidates.find((name) => name) ?? ""
}

type NormalizedSpecial =
    | {
        kind: "nonDirect"
        name: string
        category: "处决" | "响应" | "效应"
        baseMult?: number
        element?: string
    }
    | {
        kind: "coefficient"
        name: string
        skillType: string
        ratio: string
        element: string
    }
    | {
        kind: "direct"
        name: string
        skillType: string
        ratio: string
        element: string
    }

const inferEffectType = (item: WuwaCalcSpecialSkillItem): string => {
    const raw = optionalString(item.effectType) ?? ""
    if (raw) return raw.replace(/效应$/, "")
    const name = optionalString(item.name) ?? ""
    for (const key of Object.keys(EFFECT_ELEMENTS)) {
        if (name.includes(key)) return key
    }
    return ""
}

const describeSpecialItem = (
    item: WuwaCalcSpecialSkillItem,
): NormalizedSpecial => {
    const rawName = optionalString(item.name) ?? ""
    const kind = optionalString(item.kind) ?? ""

    if (kind === "effect") {
        const effectType = inferEffectType(item)
        const layers = toInt(item.effectLayers, 0)
        const generic = !rawName || rawName === "效应" ||
            (effectType !== "" && rawName === `${effectType}效应`)
        const name = generic && effectType
            ? `${effectType}效应`
            : rawName || (effectType ? `${effectType}效应` : "效应")
        // 上游 `baseMult` 是百分比数值（1397.26 = 1397.26%），引擎内部按倍率用，要 /100。
        const rawBase = Number(item.baseMult ?? item.libraryBaseMult)
        let baseMult = Number.isFinite(rawBase) && rawBase > 0
            ? rawBase / 100
            : undefined
        if (baseMult === undefined) {
            // 没给 baseMult 的效应（老快照 / 手写工程）按效应类型与层数查表推导；
            // 电磁效应还要把爆发层那一段加回来。
            const canonical = hasEffect(name)
                ? name
                : effectType
                ? `${effectType}效应`
                : name
            const tableBase = getEffectMultiplier(canonical, layers)
            const burst = effectType === "电磁"
                ? getEffectBurstMultiplier(
                    "电磁效应",
                    toInt(item.effectBurstLayers, 0),
                )
                : 0
            if (tableBase + burst > 0) baseMult = tableBase + burst
        }
        const element = optionalString(item.element) ||
            EFFECT_ELEMENTS[effectType] || ""
        return {
            kind: "nonDirect",
            name,
            category: "效应",
            ...(baseMult !== undefined ? { baseMult } : {}),
            ...(element ? { element } : {}),
        }
    }

    const looksExecution = kind === "execution" ||
        /处决|响应|震谐|骇破|恒谐/.test(rawName)
    if (looksExecution) {
        const rawBase = Number(item.baseMult ?? item.libraryBaseMult)
        const basePercent = Number.isFinite(rawBase) && rawBase > 0
            ? rawBase
            : undefined
        // 恒谐响应无视防御，必须走工具箱的「响应」公式（constantTune）；
        // 其余处决 / 响应用同一套系数基值（偏谐系数）。
        if (rawName.includes("恒谐")) {
            return {
                kind: "nonDirect",
                name: "恒谐响应",
                category: "响应",
            }
        }
        const isResponseName = /响应|震谐|骇破/.test(rawName)
        // 老快照里没有 baseMult 的响应：保留原有规范名，交给工具箱按技能表查倍率
        if (isResponseName && basePercent === undefined) {
            const canonical = rawName.includes("骇破")
                ? "骇破响应"
                : rawName.includes("震谐")
                ? "震谐响应"
                : "响应"
            return {
                kind: "nonDirect",
                name: canonical,
                category: "响应",
            }
        }
        const plainExecution = !rawName || rawName === "处决" ||
            rawName === "谐度破坏"
        const standardExecution = plainExecution &&
            (basePercent === undefined || Math.abs(basePercent - 1600) < 1e-9)
        if (standardExecution) {
            return {
                kind: "nonDirect",
                name: "谐度破坏",
                category: "处决",
            }
        }
        // 任意具名处决 / 响应（震谐·强化光翼、震谐响应·光谱解析、莫宁·响应震谐…）：
        // 上游给的是明确倍率，工具的非直伤「处决」只认 1600%、「响应」又要靠
        // 角色技能表反查关键字（自定义名称经常查不到）。直接用「偏谐系数」直伤
        // 承载上游倍率与名字，公式仍是 tuneBreak（系数基类），数值与显示都准确。
        const targetPercent = basePercent ?? 1600
        return {
            kind: "coefficient",
            name: rawName || "处决",
            skillType: optionalString(item.skillType) || "谐度破坏",
            ratio: `${roundNumber(targetPercent)}%偏谐系数`,
            element: "物理",
        }
    }

    // 其它未知特殊条目（如「欺骗程式·运动失能」）按直伤落，别丢伤害
    const name = optionalString(item.name) ??
        optionalString(item.libraryKey) ?? ""
    return {
        kind: "direct",
        name,
        skillType: optionalString(item.skillType) ?? "",
        ratio: toRatio(null, item.baseMult, undefined),
        element: "",
    }
}

/**
 * 收集一个角色在**某一轮**里的轴条目。
 *
 * @param source 该轮该角色的技能段、技能目录与非直伤条目
 * @param secondsBase 该轮的起始秒，用来把各轮串成一条时间轴
 * @param placement 找不到 `axisOffsetPx` 时的兜底时间（按数组顺序在轮内均分）
 * @param multAdds 全工程的追加倍率效果（用来补「（额外）」条目，见 `extra-ratio.ts`）
 * @param activeById 全局 buff 开关（`globalBuffActive`）
 */
const collectMemberItems = (
    member: WuwaCalcMember,
    trackIndex: number,
    roster: Map<string, string>,
    source: MemberRoundSource,
    secondsBase: number,
    placement: (index: number, count: number) => number,
    multAdds: MultAddEffect[],
    activeById: Map<string, boolean>,
    tables: ProjectTables,
    roundIndex: number,
    hasAmisC6Burst = false,
): AxisItem[] => {
    const character = optionalString(member.name) ?? ""
    const characterId = optionalString(member.characterId) ?? ""
    // 角色元素必须来自角色本身（技能库），不能用主位声骸的元素：
    // 洛瑟菈主位是湮灭声骸，但她本人是冷凝，按主位落会把 12% 湮灭伤错算到她头上。
    const element = tables.characterElements.get(characterId) ||
        characterElement(member)
    const catalog = new Map<string, WuwaCalcRotationEntry>()
    for (const entry of source.catalog) {
        const id = optionalString(entry?.id)
        if (id) catalog.set(id, entry)
    }
    const secondsOf = (
        entry: WuwaCalcRotationEntry | undefined,
        fallback: number,
    ): number => {
        const px = Number(entry?.axisOffsetPx)
        return secondsBase +
            (Number.isFinite(px) ? px / UPSTREAM_PX_PER_SECOND : fallback)
    }

    const items: AxisItem[] = []
    /** 同组标记的自增号（每个技能段一个组，组内是它和「（额外）」条目） */
    let groupSeq = 0

    // 1) 直伤：按阶段顺序拼接，catalogId 指回目录。
    //    **一个技能只落一条倍率**：直接用上游的原始复合倍率 `baseMult`（Σ rate × count），
    //    只有追加倍率（`multAdd`）另开一条「（额外）」条目，见 `extra-ratio.ts`。
    for (const [index, skill] of source.skills.entries()) {
        const catalogId = optionalString(skill.catalogId)
        const entry = catalogId ? catalog.get(catalogId) : undefined
        const baseStacks = resolveStacks(source, catalogId ?? "", entry)
        /** 某个命中单元自己的层数：技能级 custom 快照优先，再补集谐模态层数 */
        const resolvedFor = (
            unit: WuwaCalcAxisSkill,
        ): Record<string, number> => {
            const resolved = { ...baseStacks }
            if (unit.buffMode === "custom") {
                for (
                    const [id, value] of Object.entries(unit.buffStacks ?? {})
                ) {
                    const n = Number(value)
                    if (!Number.isFinite(n)) continue
                    // 同一层数写进两种 id 形态（原始 / tm_ 副本）
                    resolved[id] = n
                    if (id.startsWith("tm_")) resolved[id.slice(3)] = n
                    else resolved["tm_" + id] = n
                }
            }
            // 集谐层数也按**该技能自己的 catalog 层数**；不要用全轮最大值回填，
            // 否则没叠集谐的技能会被强加满层（4NRWDV 全体 +12%）。
            return resolved
        }
        const seconds = secondsOf(entry, placement(index, source.skills.length))
        const shortName = optionalString(skill.name)
        const libraryName = optionalString(entry?.librarySkillName)
        /** 这条技能认的名字（短名 / 目录名 / 技能库全名，去重） */
        const nameCandidates = [
            ...new Set(
                [shortName, optionalString(entry?.name), libraryName].filter(
                    (name): name is string => !!name,
                ),
            ),
        ]
        const librarySkill = characterId && libraryName
            ? tables.skills.get(`${characterId}|${libraryName}`)
            : undefined
        const groupKey = `sk${trackIndex}_${groupSeq++}`
        // 上游 `skill.hits` 是逐命中独立状态：同一技能的不同 Hit 可能勾了不同 Buff
        // （T6E4P9 第一段 Hit1 全关、Hit2 开了延奏）。必须逐 Hit 落条目，否则会把
        // 某个 Hit 的状态套到整招上；这些条目共用 groupKey / 参考线，差分时再合并。
        const units = skill.split && Array.isArray(skill.hits) &&
                skill.hits.length > 0
            ? skill.hits
            : [skill]
        for (const [unitIndex, unit] of units.entries()) {
            const resolved = resolvedFor(unit)
            let state = skillStateOf(unit, resolved, source.phaseActive)
            if (source.convergenceIds.length) {
                state ??= { active: {}, stacks: { ...resolved } }
                for (const id of source.convergenceIds) state.active[id] = true
            }
            // `alsoAsEffect` 在技能段 / Hit 上，不在目录条目上；目录条目存在时也要合并。
            const alsoAsEffect = optionalString(entry?.alsoAsEffect) ||
                optionalString(unit.alsoAsEffect) ||
                optionalString(skill.alsoAsEffect)
            // 鸣算屋侧的类型来源：技能段 / Hit → 目录条目 → 阶段技能 → 技能库（`character-skills.json`）
            const damageType = optionalString(unit.damageType) ??
                optionalString(entry?.damageType) ??
                optionalString(skill.damageType) ??
                optionalString(librarySkill?.damageType) ?? ""
            const unitEntry = entry
                ? {
                    ...entry,
                    damageType,
                    alsoAsEffect,
                }
                : {
                    baseMult: unit.baseMult ?? skill.baseMult,
                    multCount: unit.multCount ?? skill.multCount,
                    damageType,
                    alsoAsEffect,
                }
            const skillType = librarySkill?.skillType ||
                skillTypeOf(damageType, nameCandidates)
            const displayName = displayNameOf(
                nameCandidates,
                skillType,
                !entry?.librarySkillName ||
                    (optionalString(entry?.librarySkillName) ?? "").startsWith(
                        "声骸·",
                    ),
            )
            const base = toSkillHit(
                unitEntry,
                displayName,
                nameCandidates,
                character,
                element,
                skillType,
            )
            const isSplitHit = units.length > 1 || unit !== skill
            items.push({
                seconds,
                roundIndex,
                trackIndex,
                character,
                kind: "direct",
                hit: {
                    ...base,
                    hitName: displayNameOf(
                        nameCandidates,
                        base.skillType,
                        !entry?.librarySkillName ||
                            (optionalString(entry?.librarySkillName) ?? "")
                                .startsWith(
                                    "声骸·",
                                ),
                    ),
                    ...(entry?.id || skill.catalogId
                        ? { catalogId: entry?.id ?? skill.catalogId }
                        : {}),
                    ratio: isSplitHit
                        ? toRatio(
                            null,
                            unit.baseMult,
                            unit.scaleStat ?? entry?.scaleStat ??
                                skill.scaleStat,
                            unit.fixedDamage ?? skill.fixedDamage ?? false,
                        )
                        : toRatio(
                            entry?.multComponents,
                            entry?.baseMult ?? skill.baseMult,
                            entry?.scaleStat ?? skill.scaleStat,
                            entry?.fixedDamage ?? skill.fixedDamage ?? false,
                        ),
                    hits: isSplitHit
                        ? toInt(unit.multCount, 1)
                        : toInt(entry?.multCount ?? skill.multCount, 1),
                },
                names: nameCandidates,
                ownLine: true,
                groupKey,
                state,
            })

            // 追加倍率是技能级的一次性追加：只挂一次，且只挂在第一个 Hit 上。
            if (unitIndex > 0) continue
            const extraKeys = resolveSkillMultAdds({
                effects: multAdds,
                memberIndex: trackIndex,
                names: nameCandidates,
                stacks: resolved,
                active: unit.buffActive,
                globalActive: activeById,
                member,
            })
            if (!extraKeys.length) continue
            const suffix = SCALE_SUFFIX[
                optionalString(
                    entry?.scaleStat ?? unit.scaleStat ?? skill.scaleStat,
                ) ??
                    ""
            ] ?? ""
            items.push({
                seconds,
                roundIndex,
                trackIndex,
                character,
                kind: "direct",
                hit: {
                    ...base,
                    hitName: `${
                        displayNameOf(
                            nameCandidates,
                            base.skillType,
                            !entry?.librarySkillName ||
                                (optionalString(entry?.librarySkillName) ?? "")
                                    .startsWith(
                                        "声骸·",
                                    ),
                        )
                    }${EXTRA_RATIO_SUFFIX}`,
                    ratio: `${EXTRA_RATIO_PLACEHOLDER}${suffix}`,
                    hits: 1,
                },
                names: nameCandidates,
                ownLine: false,
                groupKey,
                state,
                extraRatioKeys: extraKeys,
            })
        }
    }

    // 2) 非直伤 / 系数类特殊条目：specialSkills 里属于本站位的条目
    const putState = (
        target: Record<string, number>,
        id: string,
        value: unknown,
    ) => {
        const n = Number(value)
        if (!Number.isFinite(n)) return
        target[id] = n
        if (id.startsWith("tm_")) target[id.slice(3)] = n
        else target["tm_" + id] = n
    }
    const putActive = (
        target: Record<string, boolean>,
        id: string,
        value: boolean,
    ) => {
        target[id] = value
        if (id.startsWith("tm_")) target[id.slice(3)] = value
        else target["tm_" + id] = value
    }
    for (const item of source.specialSkills) {
        if (toInt(item?.sourceRosterSlot, -1) !== trackIndex) continue
        // 位置：优先关联到本轮目录条目；没有关联时放到本轮起点
        const linkedCatalogId = optionalString(item.linkedCatalogId) ?? ""
        const linkedEntry = linkedCatalogId
            ? catalog.get(linkedCatalogId)
            : undefined
        const px = linkedEntry ? secondsOf(linkedEntry, 0) : secondsBase
        const normalized = describeSpecialItem(item)
        const ownerSlot = toInt(item.sourceRosterSlot, trackIndex)
        // 特殊技能面板自己的角色快照：携带特殊技能专属 Buff 与层数
        const specialCharacter = source.specialCharacters.find((entry) =>
            (optionalString(entry?.id) &&
                optionalString(entry?.id) ===
                    optionalString(item.characterId)) ||
            (optionalString(entry?.name) &&
                optionalString(entry?.name) ===
                    (roster.get(optionalString(item.characterId) ?? "") ??
                        character))
        ) ?? source.specialCharacters[ownerSlot] ??
            source.specialCharacters[trackIndex]

        // 特殊技能快照里的集谐 Buff 通过 personalSourceId 指向成员列表里的同名 Buff；
        // 两者代表同一层数，特殊条目只该吃快照这一份（且快照可能是 6 链增强版 0.144）。
        const replacedMemberIds = new Set<string>()
        for (
            const specialBuff of (specialCharacter?.buffs ?? []) as {
                id?: string
                category?: string
                personalSourceId?: string
            }[]
        ) {
            if (specialBuff?.category !== "convergence") {
                continue
            }
            const personal = optionalString(specialBuff?.personalSourceId)
            if (personal) {
                replacedMemberIds.add(personal)
                replacedMemberIds.add(
                    personal.startsWith("tm_")
                        ? personal.slice(3)
                        : `tm_${personal}`,
                )
            }
        }
        // 状态：成员/阶段勾选打底 → 特殊角色快照的专属 Buff 开关与层数 → custom 条目覆盖
        const baseActive: Record<string, boolean> = Object.fromEntries(
            Object.entries(source.phaseActive).filter(([key]) =>
                !replacedMemberIds.has(key)
            ),
        )
        for (
            const specialBuff of (specialCharacter?.buffs ?? []) as {
                id?: string
            }[]
        ) {
            const id = optionalString(specialBuff?.id)
            if (id && baseActive[id] === undefined) {
                baseActive[id] = false
            }
        }
        for (
            const [id, value] of Object.entries(
                specialCharacter?.globalBuffActive ?? {},
            )
        ) {
            if (typeof value === "boolean") {
                putActive(baseActive, id, value)
            }
        }
        const itemStacks: Record<string, number> = Object.fromEntries(
            Object.entries(source.defaultStacks).filter(([key]) =>
                !replacedMemberIds.has(key)
            ),
        )
        for (
            const [id, value] of Object.entries(
                specialCharacter?.globalBuffStacks ?? {},
            )
        ) {
            putState(itemStacks, id, value)
        }
        if (item.buffMode === "custom") {
            for (const [id, value] of Object.entries(item.buffStacks ?? {})) {
                putState(itemStacks, id, value)
            }
            for (const [id, value] of Object.entries(item.buffActive ?? {})) {
                if (typeof value === "boolean") {
                    putActive(baseActive, id, value)
                }
            }
        }
        for (const id of source.convergenceIds) {
            if (replacedMemberIds.has(id)) {
                continue
            }
            putActive(baseActive, id, true)
        }
        const state: SkillState | undefined =
            Object.keys(baseActive).length || Object.keys(itemStacks).length
                ? { active: baseActive, stacks: itemStacks }
                : undefined
        const specialKey = [
            optionalString(item.id) ?? "",
            optionalString(item.kind) ?? "",
            optionalString(item.name) ?? "",
            normalized.kind === "nonDirect"
                ? `${normalized.category}:${normalized.name}`
                : `${normalized.skillType}:${normalized.name}`,
            toInt(item.effectLayers, 0),
            toInt(item.effectCount, 1),
            optionalString(item.characterId) ?? "",
        ].join("|")

        if (normalized.kind === "nonDirect") {
            const isEffect = normalized.category === "效应"
            const entry: CoconutNonDirectEntry = {
                name: normalized.name,
                category: normalized.category,
                // 处决/响应在椰果侧 layers 恒为 0（NON_DIRECT_CONFIGS max: 0）
                layers: isEffect ? toInt(item.effectLayers, 0) : 0,
            }
            if (isEffect) {
                entry.hits = toInt(item.effectCount, 1)
                entry.character =
                    roster.get(optionalString(item.characterId) ?? "") ??
                        character
                if (normalized.baseMult !== undefined) {
                    entry.baseMult = normalized.baseMult
                }
                if (normalized.element) {
                    entry.element = normalized.element
                }
                // 爱弥斯 6 链（聚爆模态）：全队聚爆效应固定双暴 80% / 275%
                if (hasAmisC6Burst && inferEffectType(item) === "聚爆") {
                    entry.critRate = 80
                    entry.critDmg = 275
                }
            } else {
                const responder =
                    roster.get(optionalString(item.characterId) ?? "") ??
                        character
                entry.responders = responder ? [responder] : []
            }
            items.push({
                seconds: px,
                roundIndex,
                trackIndex,
                character: entry.character ?? character,
                kind: "nonDirect",
                nonDirect: entry,
                ownLine: isEffect,
                state,
                specialKey,
            })
            continue
        }

        const owner = roster.get(optionalString(item.characterId) ?? "") ??
            character
        if (normalized.kind === "coefficient") {
            items.push({
                seconds: px,
                roundIndex,
                trackIndex,
                character: owner,
                kind: "direct",
                hit: {
                    hitName: normalized.name,
                    skillType: normalized.skillType,
                    ratio: normalized.ratio,
                    element: normalized.element,
                    character: owner,
                    hits: toInt(item.effectCount ?? item.multCount, 1),
                    damageType: "处决",
                    damageTypes: ["处决"],
                },
                names: [normalized.name],
                ownLine: true,
                state,
                specialKey,
            })
            continue
        }
        // 未知特殊条目：按直伤落，别丢伤害
        items.push({
            seconds: px,
            roundIndex,
            trackIndex,
            character: owner,
            kind: "direct",
            hit: {
                hitName: normalized.name,
                skillType: normalized.skillType,
                ratio: normalized.ratio,
                element: normalized.element || element,
                character: owner,
                hits: toInt(item.multCount, 1),
            },
            names: normalized.name ? [normalized.name] : [],
            ownLine: true,
            state,
            specialKey,
        })
    }

    // 该站位自己的轴顺序（直伤 + 非直伤按各自 px 排在一起）；站位之间不再混排
    items.sort((a, b) => a.seconds - b.seconds)
    return items
}

/** 抽出技能段上的 buff 选中态（只留有效的键，避免产物里塞满空对象） */
const skillStateOf = (
    skill: WuwaCalcAxisSkill,
    /** 该技能解析出来的叠层数（见 {@link resolveStacks}） */
    resolvedStacks: Record<string, number> = {},
    /** 该阶段合并后的勾选态：技能没显式写的键回落到它 */
    phaseActive: Record<string, boolean> = {},
): SkillState | undefined => {
    // inherit 技能不吃自己的 buffActive（上游 resolveBuffActive 同义）；
    // custom 技能在自己的开关之上回落阶段开关。
    const active: Record<string, boolean> = { ...phaseActive }
    if (skill.buffMode === "custom") {
        for (const [id, value] of Object.entries(skill.buffActive ?? {})) {
            if (typeof value === "boolean") active[id] = value
        }
    }
    const stacks: Record<string, number> = { ...resolvedStacks }
    return Object.keys(active).length || Object.keys(stacks).length
        ? { active, stacks }
        : undefined
}

/**
 * 解析某个技能时点上各 buff 的层数。
 *
 * 口径复刻上游 `getCatalogResolvedStacks()`（`buff-templates.js`）：
 * 默认取 `globalBuffStacks`（缺省 0），再被**该技能目录条目的层数**覆盖；
 * 多轮模式下那份层数在 `cycleConfig.rounds[r].catalogStacks[catalogId]`，
 * 单轮模式在 `rotationCatalog[].stackLayers`（上游关掉多轮时会把前者搬到后者）。
 *
 * ⚠️ `skill.buffStacks` / `phases[].buffStacks` **不是主源**：多轮模式下上游会清空前者
 * （「多轮：层数走轮次 catalog layers，时间线技能不存叠层快照」），
 * 残留的旧值会把「祸兮福兮 50 层」读成 0 层、「终结 72 层」读成 52 层，
 * 于是凭空多出几条谁也用不到的层。**工程里有 catalog 层数时就只认那一份**，
 * 完全没有（老格式）时才拿它们兜底。
 */
const resolveStacks = (
    source: MemberRoundSource,
    catalogId: string,
    entry: WuwaCalcRotationEntry | undefined,
): Record<string, number> => {
    /** 同一层数写进两种 id 形态（`tb_x` / `tm_tb_x`），查层数时不会先命中旧键 */
    const put = (
        target: Record<string, number>,
        id: string,
        value: unknown,
    ) => {
        const n = Number(value)
        if (!Number.isFinite(n)) return
        target[id] = n
        if (id.startsWith("tm_")) target[id.slice(3)] = n
        else target["tm_" + id] = n
    }
    const catalogLayers: Record<string, number> = {}
    // 单轮模式：层数挂在目录条目自己的 `stackLayers` 上
    for (const [id, value] of Object.entries(entry?.stackLayers ?? {})) {
        put(catalogLayers, id, value)
    }
    // 多轮模式：层数在该轮的 `catalogStacks[catalogId]` 上
    for (
        const [id, value] of Object.entries(
            (catalogId ? source.catalogStacks[catalogId] : undefined) ?? {},
        )
    ) {
        put(catalogLayers, id, value)
    }

    const stacks: Record<string, number> = {}
    for (const [id, value] of Object.entries(source.defaultStacks)) {
        put(stacks, id, value)
    }
    // 上游 `resolveCycleStepStacksForRound` 的顺序：全局 → 阶段 → 目录条目。
    // 阶段层数**不能因为目录存在就跳过**：例如却邪武器叠层写在 phase.buffStacks
    // （5 层 = 112% 气动增伤），目录里没有它，跳过就会整轮少 112% 增伤。
    for (const [id, value] of Object.entries(source.phaseStacks)) {
        put(stacks, id, value)
    }
    for (const [id, value] of Object.entries(catalogLayers)) {
        put(stacks, id, value)
    }
    return stacks
}

// ── 组装 ──────────────────────────────────────────────────────────────────────

export interface TimelineResult {
    phase: CoconutPhaseState<CoconutTimelineData>
    /** 派生出的伤害条目，供拉表阶段做 Buff 绑定 */
    entries: CoconutDamageEntry[]
    /** 条目 id → 该时点的 buff 选中态（叠层数 / 是否生效） */
    entryState: Map<string, SkillState>
    /** 参考线 → 真实轴秒数（结果页 DPS 分段用） */
    timings: { refLineId: string; seconds: number | null }[]
}

const EMPTY_TIMELINE: CoconutTimelineData = {
    refLines: [],
    opBlocks: [],
    damageBlocks: [],
}

/** 一个角色在某一轮里的输入：技能段 + 该轮自己的目录 + 该轮的非直伤 */
interface MemberRoundSource {
    skills: WuwaCalcAxisSkill[]
    catalog: WuwaCalcRotationEntry[]
    specialSkills: WuwaCalcSpecialSkillItem[]
    /** 该轮特殊技能面板的角色快照（含特殊伤害专属 Buff） */
    specialCharacters: WuwaCalcSpecialCharacter[]
    /** 该轮的默认层数（角色级 / 轮次级 `globalBuffStacks`） */
    defaultStacks: Record<string, number>
    /** 该轮各阶段上的层数（`phases[].buffStacks`） */
    phaseStacks: Record<string, number>
    /** 该轮各阶段的勾选态合并结果（`phases[].buffMode/buffActive`，后者覆盖前者） */
    phaseActive: Record<string, boolean>
    /** 集谐系统 Buff 的 id（模态开启时这些 Buff 无视逐技能开关，强制生效） */
    convergenceIds: string[]
    /** 集谐系统 Buff 的层数：取该轮所有技能/目录里出现过的最大值（引擎按模态层数统一） */
    convergenceStacks: Record<string, number>
    /** 多轮模式：`catalogId → buffId → 层数` */
    catalogStacks: Record<string, Record<string, number>>
    /** 这份数据里到底有没有 catalog 层数（决定要不要退回阶段 / 技能级旧快照） */
    hasCatalogLayers: boolean
}

/** 一轮的轴数据 */
interface RoundPlan {
    /** 该轮轴长（秒），用来给轮次边界参考线命名 */
    duration: number
    /** 该轮起点的绝对秒 */
    startSeconds: number
    /** 每个角色在该轮的输入 */
    sources: MemberRoundSource[]
}

/**
 * 拆出「轮次」。
 *
 * 鸣算屋的循环轴是 `cycleConfig.rounds[]`，每轮有自己的 `duration`、`rotationCatalog`
 * 与 `phases[].skills[]`（顶层 `members[].phases` 只是 `activeRound` 那一轮）。
 * 工具箱没有自动重复轮次的机制，所以**有多少轮就铺多少轮**，并用带轴长的参考线切分。
 */
const resolveRounds = (
    payload: WuwaCalcProjectPayload | null | undefined,
): RoundPlan[] => {
    const members = (payload?.members ?? []).slice(0, TEAM_SIZE)
    const enabled = members.some((m) => m.cycleConfig?.enabled)
    const roundCount = enabled
        ? Math.max(0, ...members.map((m) => m.cycleConfig?.rounds?.length ?? 0))
        : 0

    const skillsOfPhases = (phases: WuwaCalcAxisPhase[] | null | undefined) =>
        (phases ?? []).flatMap((phase) =>
            (phase?.skills ?? []) as WuwaCalcAxisSkill[]
        )

    const skillsOfRound = (member: WuwaCalcMember, roundIndex: number) =>
        skillsOfPhases(
            member.cycleConfig?.rounds?.[roundIndex]?.phases,
        )

    /** 把若干层数表合并成一份（后写的覆盖先写的） */
    const mergeStacks = (
        ...maps: (Record<string, number> | null | undefined)[]
    ): Record<string, number> => {
        const result: Record<string, number> = {}
        for (const map of maps) {
            for (const [id, value] of Object.entries(map ?? {})) {
                const n = Number(value)
                if (Number.isFinite(n)) result[id] = n
            }
        }
        return result
    }

    /** 若干阶段上的层数合成一份 */
    const phaseStacksOf = (phases: WuwaCalcAxisPhase[] | null | undefined) =>
        mergeStacks(
            ...(phases ?? []).map((phase) =>
                phase?.buffStacks as Record<string, number> | undefined
            ),
        )

    /** 阶段勾选态：custom 阶段自己的开关覆盖前一阶段；inherit 阶段继承 */
    const phaseActiveOf = (phases: WuwaCalcAxisPhase[] | null | undefined) => {
        const result: Record<string, boolean> = {}
        for (const phase of phases ?? []) {
            if (phase?.buffMode !== "custom") continue
            for (const [id, value] of Object.entries(phase.buffActive ?? {})) {
                if (typeof value === "boolean") result[id] = value
            }
        }
        return result
    }

    const asLayerMap = (
        raw: unknown,
    ): Record<string, Record<string, number>> => {
        const result: Record<string, Record<string, number>> = {}
        for (
            const [catalogId, layers] of Object.entries(
                (raw ?? {}) as Record<string, unknown>,
            )
        ) {
            if (!layers || typeof layers !== "object") continue
            const normalized: Record<string, number> = {}
            for (const [buffId, value] of Object.entries(layers)) {
                const n = Number(value)
                if (Number.isFinite(n)) normalized[buffId] = n
            }
            if (Object.keys(normalized).length) result[catalogId] = normalized
        }
        return result
    }

    /**
     * 集谐系统 Buff：模态开启时 W 引擎强制生效，且层数是**模态层数**而不是技能层数。
     * 工程里这份层数常常只记在某个技能的 `catalogStacks` 上（例如只记一次 4 层），
     * 但结算时全轮所有技能都按 4 层算；这里取该轮所有出现过的最大值。
     */
    const convergenceInfoOf = (
        member: WuwaCalcMember,
        defaultStacks: Record<string, number>,
        phaseStacks: Record<string, number>,
        skills: WuwaCalcAxisSkill[],
        catalogStacks: Record<string, Record<string, number>>,
    ): { ids: string[]; stacks: Record<string, number> } => {
        const ids = ((member.buffs ?? []) as {
            category?: string
            id?: string
        }[])
            .filter((buff) => buff?.category === "convergence" && buff.id)
            .map((buff) => String(buff.id))
        const stacks: Record<string, number> = {}
        for (const id of ids) stacks[id] = 0
        const consider = (id: string, value: unknown) => {
            if (stacks[id] === undefined) return
            const n = Number(value)
            if (Number.isFinite(n) && n > stacks[id]) stacks[id] = n
        }
        for (const id of ids) {
            consider(id, defaultStacks[id])
            consider(id, phaseStacks[id])
        }
        for (const skill of skills) {
            for (const [id, value] of Object.entries(skill.buffStacks ?? {})) {
                consider(id, value)
            }
        }
        for (const layerMap of Object.values(catalogStacks)) {
            for (const [id, value] of Object.entries(layerMap)) {
                consider(id, value)
            }
        }
        return { ids, stacks }
    }

    /** catalog 条目上有没有单轮模式的 `stackLayers` */
    const hasEntryStackLayers = (catalog: WuwaCalcRotationEntry[]) =>
        catalog.some((entry) =>
            Object.keys(entry?.stackLayers ?? {}).length > 0
        )

    if (roundCount > 0) {
        let cursor = 0
        return Array.from({ length: roundCount }, (_, roundIndex) => {
            const duration = toInt(
                members[0]?.cycleConfig?.rounds?.[roundIndex]?.duration,
                0,
            )
            const plan: RoundPlan = {
                duration,
                startSeconds: cursor,
                sources: members.map((member) => {
                    const round = member.cycleConfig?.rounds?.[roundIndex]
                    const catalog = (round?.rotationCatalog ??
                        member.rotationCatalog ??
                        []) as WuwaCalcRotationEntry[]
                    const catalogStacks = asLayerMap(round?.catalogStacks)
                    const skills = skillsOfRound(member, roundIndex)
                    // W 的多轮结算会临时把 member.globalBuffStacks / Active 换成**该轮快照**：
                    // `member.globalBuffStacks = round.globalBuffStacks || savedGlobalStacks`。
                    // 顶层 global* 是 activeRound（通常是最后一轮）的数据，不能拿来给每轮打底，
                    // 否则第一轮会继承最后一轮的层数（T6E4P9 第一段凭空多 5 倍 Buff）。
                    const defaultStacks = round?.globalBuffStacks
                        ? mergeStacks(round.globalBuffStacks)
                        : mergeStacks(member.globalBuffStacks)
                    const roundBuffs = (round?.buffs ?? member.buffs ?? []) as {
                        id?: string
                    }[]
                    const defaultActive: Record<string, boolean> = {}
                    for (const buff of roundBuffs) {
                        const id = optionalString(buff?.id)
                        if (!id) continue
                        defaultActive[id] = !!round?.globalBuffActive?.[id]
                    }
                    for (
                        const [id, value] of Object.entries(
                            round?.globalBuffActive ?? {},
                        )
                    ) {
                        if (typeof value === "boolean") {
                            defaultActive[id] = value
                        }
                    }
                    const phaseStacks = phaseStacksOf(round?.phases)
                    const convergence = convergenceInfoOf(
                        member,
                        defaultStacks,
                        phaseStacks,
                        skills,
                        catalogStacks,
                    )
                    return {
                        skills,
                        catalog,
                        // 优先顶层 specialSkills：轮内 items 往往是同一份团队列表的副本，
                        // 按成员/轮各收一次会重复计入（SCJ322 的 2 条效应被算成 15 条）。
                        // 多轮：每轮有自己的特殊技能快照，W 的 specialTotal 是逐轮求和
                        specialSkills: round?.specialSkills?.items ??
                            payload?.specialSkills?.items ?? [],
                        specialCharacters: round?.specialSkills?.characters ??
                            payload?.specialSkills?.characters ?? [],
                        defaultStacks,
                        phaseStacks,
                        phaseActive: {
                            ...defaultActive,
                            ...phaseActiveOf(round?.phases),
                        },
                        convergenceIds: convergence.ids,
                        convergenceStacks: convergence.stacks,
                        catalogStacks,
                        hasCatalogLayers:
                            Object.keys(catalogStacks).length > 0 ||
                            hasEntryStackLayers(catalog),
                    }
                }),
            }
            cursor += duration
            return plan
        })
    }

    // 单轮：用顶层 phases
    return [{
        duration: toInt(payload?.team?.axisDuration, 0),
        startSeconds: 0,
        sources: members.map((member) => {
            const catalog =
                (member.rotationCatalog ?? []) as WuwaCalcRotationEntry[]
            // 单轮模式没有 `catalogStacks`，层数在目录条目的 `stackLayers` 上
            const catalogStacks: Record<string, Record<string, number>> = {}
            const skills = skillsOfPhases(member.phases)
            const defaultStacks = mergeStacks(
                member.globalBuffStacks,
                payload?.team?.sharedBuffs?.globalBuffStacks,
            )
            const phaseStacks = phaseStacksOf(member.phases)
            const defaultActive: Record<string, boolean> = {}
            for (const buff of (member.buffs ?? []) as { id?: string }[]) {
                const id = optionalString(buff?.id)
                if (!id) continue
                defaultActive[id] = !!member.globalBuffActive?.[id]
            }
            for (
                const [id, value] of Object.entries(
                    member.globalBuffActive ?? {},
                )
            ) {
                if (typeof value === "boolean") defaultActive[id] = value
            }
            const convergence = convergenceInfoOf(
                member,
                defaultStacks,
                phaseStacks,
                skills,
                catalogStacks,
            )
            return {
                skills,
                catalog,
                specialSkills: payload?.specialSkills?.items ?? [],
                specialCharacters: payload?.specialSkills?.characters ?? [],
                defaultStacks,
                phaseStacks,
                phaseActive: {
                    ...defaultActive,
                    ...phaseActiveOf(member.phases),
                },
                convergenceIds: convergence.ids,
                convergenceStacks: convergence.stacks,
                catalogStacks,
                hasCatalogLayers: hasEntryStackLayers(catalog),
            }
        }),
    }]
}

export const convertTimelinePhase = (
    payload: WuwaCalcProjectPayload | null | undefined,
    tables: ProjectTables = EMPTY_TABLES,
): TimelineResult => {
    const members = (payload?.members ?? []).slice(0, TEAM_SIZE)
    const roster = rosterNames(payload)
    const rounds = resolveRounds(payload)
    const hasAmisC6Burst = members.some((member) =>
        (optionalString(member.name) ?? "").includes("爱弥斯") &&
        toInt(member.resonanceUnlocked, 0) >= 6 &&
        (optionalString(member.combatMode) === "burst" ||
            (optionalString(member.combatMode) ?? "").includes("聚爆"))
    )
    // 追加倍率（`multAdd`）与全局 buff 开关：用来给技能补「（额外）」条目
    const multAdds = collectMultAddEffects(payload)
    const activeById = globalBuffActiveOf(payload)

    // 每轮：本条轴上的结束下标，用来把轮次边界参考线放准
    const roundBounds: {
        duration: number
        endIndex: number
        endSeconds: number
    }[] = []
    const items: AxisItem[] = []
    let elapsedSeconds = 0

    for (const [roundIndex, round] of rounds.entries()) {
        // **按站位分组**：1 号位的倍率排完再排 2 号位、3 号位，最后补该轮的轴长参考线。
        // 不跨站位按时间混排 —— 同一条轴上是同一时间点的三个人，混排会让人完全分不清谁是谁的段。
        let roundItems = members.flatMap((member, index) =>
            collectMemberItems(
                member,
                index,
                roster,
                round.sources[index],
                round.startSeconds,
                // 拿不到 px 时（非当前轮的目录里没有该技能）按数组顺序在轮内均分
                (i, count) =>
                    round.duration > 0 && count > 0
                        ? round.startSeconds + (i * round.duration) / count
                        : round.startSeconds,
                multAdds,
                activeById,
                tables,
                roundIndex,
                hasAmisC6Burst,
            )
        )
        // 特殊技能列表是团队级的，payload 会把它复制到每个成员里；**每轮内**按上游 id 去重，
        // 但不同轮的同一条要保留（W 的 specialTotal 是逐轮求和）。
        const seenSpecialKeys = new Set<string>()
        roundItems = roundItems.filter((item) => {
            if (!item.specialKey) return true
            if (seenSpecialKeys.has(item.specialKey)) return false
            seenSpecialKeys.add(item.specialKey)
            return true
        })
        items.push(...roundItems)
        elapsedSeconds += round.duration
        roundBounds.push({
            duration: round.duration,
            endIndex: items.length,
            endSeconds: elapsedSeconds,
        })
    }

    if (!items.length) {
        return {
            phase: { locked: true, data: EMPTY_TIMELINE },
            entries: [],
            entryState: new Map(),
            timings: [],
        }
    }

    const refLines: CoconutRefLine[] = []
    const opBlocks: CoconutOpBlock[] = []
    const damageBlocks: CoconutDamageBlock[] = []
    const entries: CoconutDamageEntry[] = []
    const entryState = new Map<string, SkillState>()

    /**
     * 该条目是否与**上一条**共用操作块。
     *
     * - 同一技能的倍率条目与「（额外）」/ 多 Hit 条目（`groupKey` 相同）；
     * - 处决 / 响应（`ownLine === false`）：跟前一条非直伤同组。
     */
    const sharesGroupWith = (
        item: AxisItem,
        prev: AxisItem | undefined,
    ): boolean => {
        if (!prev || prev.trackIndex !== item.trackIndex) return false
        if (item.groupKey !== undefined) return prev.groupKey === item.groupKey
        return item.ownLine === false && prev.kind === "nonDirect" &&
            prev.nonDirect?.category !== "效应"
    }
    const shared = items.map((item, index) =>
        sharesGroupWith(item, items[index - 1])
    )

    // 参考线只负责时长：每轮边界（记点参考线）+ 末尾「结束」。
    const lastRound = roundBounds[roundBounds.length - 1]
    let totalSeconds = lastRound?.endSeconds ??
        items[items.length - 1]?.seconds ?? 0
    if (!(totalSeconds > 0)) {
        totalSeconds = Math.max(
            ...items.map((item) => item.seconds),
            0,
        )
    }
    for (let index = 0; index < roundBounds.length; index++) {
        const bound = roundBounds[index]
        refLines.push({
            id: `round${index + 1}`,
            time: `+${Math.round(bound.duration)}s`,
            pos: timelinePosOf(bound.endSeconds),
            seconds: bound.endSeconds,
        })
    }

    let currentOp: CoconutOpBlock | null = null
    for (const [index, item] of items.entries()) {
        if (!shared[index] || !currentOp) {
            const desc = item.hit?.hitName ?? item.nonDirect?.name ?? ""
            currentOp = {
                id: `op${opBlocks.length}`,
                // 操作块落在角色轨；无键位（key 为空），desc 写倍率名
                trackIndex: item.trackIndex,
                pos: timelinePosOf(item.seconds),
                key: "",
                desc,
                intro: false,
                switchback: false,
            }
            opBlocks.push(currentOp)
        }
        const opId = currentOp.id

        const blockId = `d${index}`
        const block: CoconutDamageBlock = {
            id: blockId,
            // 伤害块一律挂「伤害绑定」末轨（角色归属看 skillHits / nonDirectEntries）
            trackIndex: DAMAGE_TRACK_INDEX,
            roundIndex: item.roundIndex,
            sourceType: "op",
            sourceId: opId,
            skillHits: [],
            nonDirectEntries: [],
        }

        if (item.hit) {
            block.skillHits.push(item.hit)

            // 条目 id 必须与工具箱 `buildDamageEntriesFromTimeline` 的算法一致，
            // 否则拉表页的 buff 绑定对不上（`damageEntryBuffSetIds` 是按键查的）
            const { pct, hasFlat } = ratioBaseTypes(item.hit.ratio)
            const entryId = (baseType: string) =>
                `${blockId}-${item.hit!.skillType}|${
                    item.hit!.hitName
                }#${baseType}`
            const pushDirect = (baseType: string, unit: "%" | "fixed") => {
                const id = entryId(baseType)
                const isCoefficient = baseType === "偏谐系数"
                entries.push({
                    id,
                    character: item.hit!.character,
                    skillType: item.hit!.skillType,
                    hitName: item.hit!.hitName,
                    displayName: item.hit!.hitName,
                    isEffect: false,
                    isTuneBreak: isCoefficient ||
                        item.hit!.damageType === "处决",
                    isTuneResponse: false,
                    damageBaseType: baseType,
                    damageElement: item.hit!.element,
                    sourceTimelineBlockId: opId,
                    roundIndex: item.roundIndex,
                    hits: item.hit!.hits ?? 1,
                    ratioUnit: unit,
                    // 显示名是短名，名称匹配靠这份名单（含技能库全名）
                    ...(item.names?.length ? { skillNames: item.names } : {}),
                    // 「（额外）」条目：追加倍率（`extraRatio`）只绑它
                    ...(item.extraRatioKeys
                        ? { extraRatioKeys: item.extraRatioKeys }
                        : {}),
                    ...(item.hit!.damageType
                        ? { damageType: item.hit!.damageType }
                        : {}),
                    ...(item.hit!.alsoAsEffect
                        ? { alsoAsEffect: item.hit!.alsoAsEffect }
                        : {}),
                })
                if (item.state) entryState.set(id, item.state)
            }
            for (const baseType of pct) pushDirect(baseType, "%")
            if (hasFlat) pushDirect("固定", "fixed")
        }

        if (item.nonDirect) {
            // 处决/响应可以在同一参考线上出现多次（KGHNE7 一轮 2 次处决）。
            // 它们必须各自保留成独立条目；按「同名同类」合并会让非直伤少算。
            block.nonDirectEntries.push(item.nonDirect)
            const responders = item.nonDirect.responders ?? []
            const category = item.nonDirect.category
            const common = {
                skillType: category === "响应"
                    ? "偏谐响应"
                    : category === "处决"
                    ? "谐度破坏"
                    : "效应结算",
                hitName: item.nonDirect.name,
                displayName: item.nonDirect.name,
                isEffect: category === "效应",
                isTuneBreak: category === "处决",
                isTuneResponse: category === "响应",
                // 处决固定物理属性（近似系数基类与元素减抗无关）；效应取自身属性
                damageElement: category === "效应"
                    ? item.nonDirect.element ?? ""
                    : category === "处决"
                    ? "物理"
                    : "",
                sourceTimelineBlockId: opId,
                hits: item.nonDirect.hits ?? item.nonDirect.layers ?? 1,
                ...(category === "效应"
                    ? {
                        ratioValue: item.nonDirect.layers,
                        ...(item.nonDirect.baseMult !== undefined
                            ? { effectBaseMult: item.nonDirect.baseMult }
                            : {}),
                        ...(item.nonDirect.critRate !== undefined
                            ? { effectCritRate: item.nonDirect.critRate }
                            : {}),
                        ...(item.nonDirect.critDmg !== undefined
                            ? { effectCritDmg: item.nonDirect.critDmg }
                            : {}),
                    }
                    : {}),
            }
            if (category === "响应") {
                // 响应按 responders 一人一条：`${blockId}-nd|${name}#${responder}`
                for (const responder of responders) {
                    const id =
                        `${blockId}-nd|${item.nonDirect.name}#${responder}`
                    entries.push({
                        ...common,
                        id,
                        character: responder,
                        damageBaseType: "偏谐系数",
                    })
                    if (item.state) entryState.set(id, item.state)
                }
            } else {
                const id = `${blockId}-nd|${item.nonDirect.name}`
                entries.push({
                    ...common,
                    id,
                    character: item.character,
                    damageBaseType: category === "处决"
                        ? "偏谐系数"
                        : "效应系数",
                })
                if (item.state) entryState.set(id, item.state)
            }
        }

        damageBlocks.push(block)
    }

    // 结束线放在所有操作块与前置参考线的右侧
    refLines.push({
        id: END_REF_LINE_ID,
        time: END_REF_LINE_LABEL,
        pos: endRefLinePos(
            ...opBlocks.map((op) => op.pos),
            ...refLines.map((line) => line.pos),
        ),
        ...(totalSeconds > 0 ? { seconds: totalSeconds } : {}),
    })

    return {
        phase: {
            locked: true,
            data: { refLines, opBlocks, damageBlocks },
        },
        entries,
        entryState,
        // 只有轮次边界与收尾参与时间段切分。
        timings: refLines
            .filter((line) => (line.seconds ?? 0) > 0)
            .map((line) => ({
                refLineId: line.id,
                seconds: line.seconds!,
            })),
    }
}
