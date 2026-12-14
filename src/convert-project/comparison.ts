/**
 * 链 / 阶对比变体（工具箱 `project.comparison`）。
 *
 * 工具箱的链/阶对比弹窗按 `{ chains: number[]; refinements: number[] }[]` 复算并叠加曲线
 * （`wuwa-afyg-tool` 的 `comparison-modal.svelte`，`result.svelte` 从
 * `getActiveProject().comparison` 取初始值）。鸣算屋 v1 的 `summary.configVariants[]`
 * 与 v2 目录的多个 `tiers[]` 都是「同队不同链阶」的变体，导入时转成这组对比点，
 * 打开对比就能直接看到作者提供的各档配置。
 *
 * 规则：
 * - 每个站位固定成 `chains` / `refinements` 两个长度 3 的数组（缺的站位补 0 链 / 1 精炼）；
 * - 同一组链/精炼只保留一次（保留首次出现的顺序）；
 * - 解析不出来的变体整条跳过，不猜；
 * - 对比至少要 2 个点才有意义，只有 1 个点时调用方不写 `comparison`。
 */

import { optionalString, toInt } from "../utils.ts"
import { TEAM_SIZE } from "./types.ts"

/** 工具箱 `ComparisonPoint`：一个配置 = 全队 3 角色各自的链 / 精炼 */
export interface ComparisonPoint {
    chains: number[]
    refinements: number[]
}

/** `"6+5"` → `{ chain: 6, refinement: 5 }`；解析失败返回 `null` */
export const parseConfigPair = (
    raw: unknown,
): { chain: number; refinement: number } | null => {
    const matched = /^(\d+)\s*\+\s*(\d+)$/.exec(optionalString(raw) ?? "")
    if (!matched) return null
    return { chain: Number(matched[1]), refinement: Number(matched[2]) }
}

const pointKey = (point: ComparisonPoint): string =>
    `${point.chains.join(",")}|${point.refinements.join(",")}`

const pushUnique = (points: ComparisonPoint[], seen: Set<string>, point: ComparisonPoint) => {
    const key = pointKey(point)
    if (seen.has(key)) return
    seen.add(key)
    points.push(point)
}

/**
 * v1：`summary.configVariants[].memberConfigs`（形如 `["6+5","0+1","0+1"]`）→ 对比点。
 *
 * `memberConfigs` 与 `memberNames` 同序，数组长度不足 3 时后面的站位按默认值补齐；
 * 数组里出现解析不了的项时整条变体跳过。
 */
export const comparisonPointsOfMemberConfigs = (
    variants:
        | readonly {
            memberConfigs?: readonly (string | null | undefined)[] | null
        }[]
        | null
        | undefined,
    teamSize: number = TEAM_SIZE,
): ComparisonPoint[] => {
    const points: ComparisonPoint[] = []
    const seen = new Set<string>()
    for (const variant of variants ?? []) {
        const configs = variant?.memberConfigs
        if (!Array.isArray(configs) || !configs.length) continue
        const pairs = configs.slice(0, teamSize).map(parseConfigPair)
        if (pairs.some((pair) => !pair)) continue
        const chains: number[] = []
        const refinements: number[] = []
        for (let slot = 0; slot < teamSize; slot++) {
            const pair = pairs[slot]
            chains.push(pair ? pair.chain : 0)
            refinements.push(pair ? pair.refinement : 1)
        }
        pushUnique(points, seen, { chains, refinements })
    }
    return points
}

/** v2 目录 tier 里的队员（只取对比需要的字段） */
export interface TierMemberLike {
    name?: string
    chain?: number
    refinement?: number
}

/** v2 目录 tier（只取对比需要的字段） */
export interface TierLike {
    team?: readonly TierMemberLike[] | null
}

/**
 * v2：目录里同一方案的多个 `tiers[]`（各自带 `team[].chain/refinement`）→ 对比点。
 *
 * 各 tier 的队员顺序即站位顺序；同一站位缺人时补 0 链 / 1 精炼。
 */
export const comparisonPointsOfTiers = (
    tiers: readonly TierLike[] | null | undefined,
    teamSize: number = TEAM_SIZE,
): ComparisonPoint[] => {
    const points: ComparisonPoint[] = []
    const seen = new Set<string>()
    for (const tier of tiers ?? []) {
        const members = tier?.team
        if (!Array.isArray(members) || !members.length) continue
        const chains: number[] = []
        const refinements: number[] = []
        for (let slot = 0; slot < teamSize; slot++) {
            const member = members[slot]
            if (!member) {
                chains.push(0)
                refinements.push(1)
                continue
            }
            chains.push(Math.max(0, toInt(member.chain, 0)))
            refinements.push(Math.max(0, toInt(member.refinement, 1)))
        }
        pushUnique(points, seen, { chains, refinements })
    }
    return points
}
