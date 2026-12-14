/**
 * 伤害类型落表：上游 `damageType` → 工具箱伤害类型**全名**。
 *
 * 工具箱新版（v11）的 `resolveDamageTypes()` 不再按技能名 / 技能类型推断：
 * 依次看条目自带的 `damageTypes`、旧拉表的 `damageEntryDamageTypes`、工坊 info，
 * 都没有就归「其它类型伤害」。而 v10→v11 迁移会把 `damageEntryDamageTypes` **整表丢弃**
 * （`migration/versions.ts`：「伤害类型改由工坊 info 提供」）。
 *
 * 所以转换结果必须把类型写进排轴的 `skillHits[].damageTypes` —— 它是 v11 的第一优先来源。
 *
 * 取值顺序（`resolveDamageTypesForHit`）：
 * 1. 上游 `damageType`（鸣算屋自己的权威口径）；
 * 2. 鸣算屋侧推导：命中名前缀 / 招式词 → 技能类型；
 * 3. 工坊 info API 的逐行类型（`/api/game/info/character/{name}`，转换器预取后传进来）；
 * 4. 都没有就留空，交给工具箱按条目类别（效应 / 处决）判定。
 */

import { optionalString } from "../../utils.ts"
import {
    COORD_ATTACK_KEYWORDS,
    DAMAGE_TYPE_LABELS,
    NAME_PREFIX_TYPES,
} from "./game.ts"

/** 一条命中 / 条目的伤害类型来源 */
export interface DamageTypeSource {
    /** 上游 `damageType`（`普攻` / `重击` / `共鸣技能` / …） */
    damageType?: unknown
    /** 命中名（`hitName` / 显示名） */
    hitName?: unknown
    /** 该技能认的候选名（短名 / 技能库名 / 目录名），协同攻击靠它判 */
    names?: readonly string[]
    /** 上游 `alsoAsEffect`：同时视为某种效应 */
    alsoAsEffect?: unknown
}

/** 再带技能类型，才能在没有 `damageType` 时按技能类别推导 */
export interface DamageTypeSkillSource extends DamageTypeSource {
    /** 工具箱 `skillType`（`常态攻击` / `共鸣技能` / `共鸣回路` / …） */
    skillType?: unknown
    /** 角色名：工坊 info 兜底时按角色查表 */
    character?: unknown
}

/** 上游 `damageType` 对应的工具箱全名；没给或认不出来时 `null` */
export const damageTypeLabelOf = (damageType: unknown): string | null =>
    DAMAGE_TYPE_LABELS[optionalString(damageType) ?? ""] ?? null

/** 名字 / 效果补出来的第二类型（协同攻击、同时视为效应） */
export const additionalDamageTypes = (source: DamageTypeSource): string[] => {
    const types: string[] = []
    const names = [
        optionalString(source.hitName) ?? "",
        ...(source.names ?? []),
    ]
        .filter(Boolean)
        .join(" ")
    if (
        names &&
        COORD_ATTACK_KEYWORDS.some((keyword) => names.includes(keyword))
    ) {
        types.push("协同攻击伤害")
    }
    // 上游 `alsoAsEffect`（如卡提希娅的普攻同时视为风蚀）是**第二伤害类型**：
    // 椰果的条件内部是「或」，所以同一条目可以同时挂「普攻伤害」和「效应伤害」。
    if (optionalString(source.alsoAsEffect)) types.push("效应伤害")
    return [...new Set(types)]
}

/**
 * 技能类型 → 伤害类型（没有 `damageType` 时的鸣算屋侧推导）。
 *
 * `共鸣回路` 不是伤害类型：工坊 info 实测回路招式都结算成「共鸣技能伤害」
 * （`重击·应世相·步红尘` / `共鸣技能·照世相·万阙连衡` 的逐行类型均为 `共鸣技能伤害`）。
 */
export const skillTypeDamageType = (
    skillType: string,
    hitName: string,
): string | null => {
    switch (skillType) {
        case "常态攻击":
            return hitName.includes("重击") ? "重击伤害" : "普攻伤害"
        case "共鸣技能":
            return "共鸣技能伤害"
        case "共鸣回路":
            return "共鸣技能伤害"
        case "共鸣解放":
            return "共鸣解放伤害"
        case "变奏技能":
            return "变奏技能伤害"
        case "延奏技能":
            return "延奏技能伤害"
        case "声骸技能":
            return "声骸技能伤害"
        default:
            return null
    }
}

/**
 * 鸣算屋侧能推出来的类型：`damageType` → 命中名前缀 → 技能类型，再并上协同 / 效应。
 *
 * 推不出主类型时只返回补充类型（可能是空数组），由调用方决定是否再查工坊 info。
 */
export const inferDamageTypesFromUpstream = (
    source: DamageTypeSkillSource,
): string[] => {
    const upstream = damageTypeLabelOf(source.damageType)
    const additional = additionalDamageTypes(source)
    const merge = (base: string | null): string[] => [
        ...(base ? [base] : []),
        ...additional.filter((type) => type !== base),
    ]
    if (upstream) return merge(upstream)
    const hitName = optionalString(source.hitName) ?? ""
    for (const [prefix, type] of NAME_PREFIX_TYPES) {
        if (hitName.includes(prefix)) return merge(type)
    }
    const bySkill = skillTypeDamageType(
        optionalString(source.skillType) ?? "",
        hitName,
    )
    return merge(bySkill)
}

// ── 工坊 info 兜底 ────────────────────────────────────────────────────────────

/**
 * 工坊 info 的逐行伤害类型表：
 * `角色名 → "技能类型\\0归一化命中名" → 伤害类型[]`。
 *
 * 行名形如 `普攻·应世相第一段伤害`（带「伤害」后缀），鸣算屋的 `hitName` 不带，
 * 所以查表前统一去掉末尾的「伤害」。
 */
export type WorkshopDamageTypeTable = Record<
    string,
    Record<string, string[]>
>

/** 工坊 info 行名归一化：去首尾空白与末尾「伤害」 */
export const normalizeWorkshopHitName = (name: unknown): string =>
    (optionalString(name) ?? "").replace(/伤害$/, "")

/** 工坊表的查询键：技能类型 + 归一化命中名 */
export const workshopDamageTypeKey = (
    skillType: unknown,
    hitName: unknown,
): string =>
    `${optionalString(skillType) ?? ""}\u0000${
        normalizeWorkshopHitName(hitName)
    }`

/** 从工坊 info 表里查一条命中的类型；查不到返回空数组 */
export const workshopDamageTypesOf = (
    table: WorkshopDamageTypeTable | undefined,
    character: unknown,
    skillType: unknown,
    hitName: unknown,
): string[] => {
    const name = optionalString(character)
    if (!table || !name) return []
    const rows = table[name]
    if (!rows) return []
    // 先按「技能类型 + 命中名」精确查；技能类型未知时退回同名行（工坊行名跨类型仍可认人）
    return rows[workshopDamageTypeKey(skillType, hitName)] ??
        rows[workshopDamageTypeKey("", hitName)] ??
        []
}

/**
 * 完整取值链：鸣算屋推 → 工坊 info。
 *
 * 命中自带 `damageType` 时**不再查工坊**（鸣算屋口径优先）；推导出的类型视为可用，
 * 只有完全推不出时才落到工坊 info。
 */
export const resolveDamageTypesForHit = (
    source: DamageTypeSkillSource,
    workshop?: WorkshopDamageTypeTable,
): string[] => {
    const inferred = inferDamageTypesFromUpstream(source)
    if (inferred.length) return inferred
    return workshopDamageTypesOf(
        workshop,
        source.character,
        source.skillType,
        source.hitName,
    )
}
