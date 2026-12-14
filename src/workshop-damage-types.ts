/**
 * 工坊 info 的角色逐行伤害类型（伤害类型的最后兜底）。
 *
 * 端点：`GET {工坊}/api/game/info/character/{角色名}`（工具箱同源数据）。
 * 响应里的 `info.skills[]` 每条带 `values` 与一一对应的 `damageTypes`，
 * 正好可以按「技能类型 + 命中名」查到某一行算哪种伤害。
 *
 * 只在**鸣算屋数据推不出来**时才会被调用（见 `resolveDamageTypesForHit`）；
 * 拉取失败不影响转换（返回空表，交给工具箱按条目类别判定）。
 */

import type { Bindings } from "./http.ts"
import { optionalString } from "./utils.ts"
import {
    normalizeWorkshopHitName,
    workshopDamageTypeKey,
    type WorkshopDamageTypeTable,
} from "./convert-project/data/damage-types.ts"

/** 默认工坊（与工具箱 `SHARE_BASE` 一致） */
export const DEFAULT_WORKSHOP_API_BASE = "https://wuwa-afyg-share.200503.xyz"

/** 角色信息缓存时长：随游戏版本更新，6 小时足够新鲜 */
export const WORKSHOP_INFO_TTL_MS = 6 * 60 * 60 * 1000

/** 单个角色 info 请求超时 */
const WORKSHOP_INFO_TIMEOUT_MS = 12_000

interface CachedRows {
    at: number
    rows: Record<string, string[]>
}

const characterCache = new Map<string, CachedRows>()
const inFlight = new Map<string, Promise<Record<string, string[]> | null>>()

const baseOf = (env: Bindings): string =>
    (env.WORKSHOP_API_BASE || DEFAULT_WORKSHOP_API_BASE).replace(/\/+$/, "")

/** 工坊 info 的响应（只声明这里用得到的字段） */
interface WorkshopCharacterInfo {
    info?: {
        skills?: {
            type?: string
            values?: [string, ...unknown[]][]
            damageTypes?: string[][]
        }[]
    }
}

const emptyTable = (): WorkshopDamageTypeTable => ({})

/** 把一份角色 info 拍平成「技能类型 + 归一化命中名 → 类型」的查表结构 */
export const workshopRowsOf = (
    info: WorkshopCharacterInfo["info"] | undefined,
): Record<string, string[]> => {
    const rows: Record<string, string[]> = {}
    for (const skill of info?.skills ?? []) {
        const skillType = optionalString(skill?.type) ?? ""
        const values = skill?.values ?? []
        const types = skill?.damageTypes ?? []
        for (const [index, value] of values.entries()) {
            const hitName = normalizeWorkshopHitName(value?.[0])
            if (!hitName) continue
            const damageTypes = (types[index] ?? []).map((type) =>
                optionalString(type)
            ).filter((type): type is string => !!type)
            if (!damageTypes.length) continue
            const key = workshopDamageTypeKey(skillType, hitName)
            if (!rows[key]) rows[key] = damageTypes
            // 技能类型未知时的按名兜底（不同技能类型下同名行取第一条）
            const nameOnly = workshopDamageTypeKey("", hitName)
            if (!rows[nameOnly]) rows[nameOnly] = damageTypes
        }
    }
    return rows
}

const loadCharacterRows = (
    base: string,
    name: string,
): Promise<Record<string, string[]> | null> => {
    const cached = characterCache.get(name)
    if (cached && Date.now() - cached.at < WORKSHOP_INFO_TTL_MS) {
        return Promise.resolve(cached.rows)
    }
    const existing = inFlight.get(name)
    if (existing) return existing
    const task = (async () => {
        try {
            const res = await fetch(
                `${base}/api/game/info/character/${
                    encodeURIComponent(name)
                }`,
                {
                    headers: { accept: "application/json" },
                    signal: AbortSignal.timeout(WORKSHOP_INFO_TIMEOUT_MS),
                },
            )
            if (!res.ok) return null
            const data = await res.json() as WorkshopCharacterInfo
            const rows = workshopRowsOf(data?.info)
            if (!Object.keys(rows).length) return null
            characterCache.set(name, { at: Date.now(), rows })
            return rows
        } catch {
            // 工坊 info 只是兜底：超时 / 网络错误都不影响转换
            return null
        } finally {
            inFlight.delete(name)
        }
    })()
    inFlight.set(name, task)
    return task
}

/**
 * 批量拉取角色 info 并合成伤害类型表。
 *
 * 拉不到的角色直接缺席；全部失败时返回空表，调用方按「查不到」处理。
 */
export const fetchWorkshopDamageTypes = async (
    env: Bindings,
    names: readonly unknown[],
): Promise<WorkshopDamageTypeTable> => {
    const characters = [
        ...new Set(
            names.map((name) => optionalString(name)).filter((
                name,
            ): name is string => !!name),
        ),
    ]
    if (!characters.length) return emptyTable()
    const base = baseOf(env)
    const table = emptyTable()
    await Promise.all(
        characters.map(async (name) => {
            const rows = await loadCharacterRows(base, name)
            if (rows) table[name] = rows
        }),
    )
    return table
}
