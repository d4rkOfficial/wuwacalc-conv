/**
 * 鸣算屋 v2（wuwacalc.cn/v2）↔ 椰果工坊 的数据结构。
 *
 * v2 与 v1 是**两套完全独立**的工程体系：
 *
 * - **v1**（`/api/public-schemes` + `/api/schemes/{code}`）：`payload.data` 是鸣算屋
 *   自有格式（`team/members/rotationCatalog/...`），由 `src/convert-project/` 做四阶段转换。
 * - **v2**（`/v2/api/library/catalog.json` + `project.json`/`inputs.json`）：官方工作台
 *   本身就把工程存成**椰果工具箱格式**（`{ version, exportedAt, project }`，v7），
 *   并额外带一份 `inputs.json` seed（条目 / Buff / 绑定 / 伤害类型 / 面板 / 角色武器模板）。
 *   因此 v2 的转换以官方工程为真源，做「格式适配 + 时序排轴增强」，总伤天然一致。
 *
 * 本模块只有类型声明，不含逻辑。
 */

// ── v2 目录（GET /v2/api/library/catalog.json）────────────────────────────────

/** v2 目录里队伍的一名成员（只有列表预览信息） */
export interface WuwaV2CatalogMember {
    id?: string
    name?: string
    weapon?: string
    chain?: number
    refinement?: number
    weaponArt?: string
    weaponRarity?: number
}

/** v2 目录里一个方案的一档配置（tier） */
export interface WuwaV2CatalogTier {
    /** 形如 `MC-XXXXXX/base` 或 `MC-XXXXXX/xx` */
    key?: string
    title?: string
    /** `dual` / `v7` / `compat` / `panels` / `execution` */
    group?: string
    team?: WuwaV2CatalogMember[]
    /** 全队总伤 */
    total?: number
    /** 轴长（秒） */
    duration?: number
    ranking?: {
        entryType?: string
        included?: boolean
        zeroOne?: boolean
        eligible?: boolean
    }
}

/** v2 目录里一个方案（可有多档 tier） */
export interface WuwaV2CatalogScheme {
    code?: string
    title?: string
    tiers?: WuwaV2CatalogTier[]
    ranking?: {
        axisKind?: string
        video?: string | null
        entryType?: string
        difficulty?: string
        performance?: string
        sourceUpdatedAt?: string
        [key: string]: unknown
    }
    author?: string
    description?: string
}

/** v2 目录响应体 */
export interface WuwaV2Catalog {
    version?: number
    schemes?: WuwaV2CatalogScheme[]
    roster?: Record<string, { name?: string; [key: string]: unknown }>
}

// ── v2 官方工程（project.json）：椰果 v7 工程 ─────────────────────────────────

/** v2 工程的一处时间参考线 */
export interface WuwaV2RefLine {
    id: string
    /** v7 里叫 name；v4 里叫 time（相对秒数标签）。migrate 两者都读 */
    name?: string
    time?: string
    pos: number
    seconds?: number
}

/** 转换后的无键位操作块（`key: ''`，`desc` 为倍率名）；官方自带的带键位操作块不再沿用 */
export interface WuwaV2OpBlock {
    id: string
    trackIndex: number
    pos: number
    key: string
    desc: string
    intro?: boolean
    switchback?: boolean
}

/** v2 工程一条伤害命中 */
export interface WuwaV2SkillHit {
    hitName: string
    skillType: string
    ratio: string
    element: string
    character: string
    hits?: number
    /** 官方工程里的上游伤害类型短名（`普攻` / `重击` / …），旧拉表才是权威 */
    damageType?: string
    damageTypes?: string[]
}

/** v2 工程一条非直伤 */
export interface WuwaV2NonDirectEntry {
    name: string
    category: "处决" | "响应" | "效应"
    layers: number
    hits?: number
    responders?: string[]
    character?: string
    baseMult?: number
    element?: string
    critRate?: number
    critDmg?: number
}

/** v2 工程一个伤害块 */
export interface WuwaV2DamageBlock {
    id: string
    trackIndex: number
    roundIndex?: number
    sourceType: "op" | "ref"
    sourceId: string
    skillHits: WuwaV2SkillHit[]
    nonDirectEntries: WuwaV2NonDirectEntry[]
}

/** v2 工程时间线数据 */
export interface WuwaV2TimelineData {
    refLines: WuwaV2RefLine[]
    opBlocks: WuwaV2OpBlock[]
    damageBlocks: WuwaV2DamageBlock[]
}

/** v2 工程四阶段容器 */
export interface WuwaV2Project {
    id: string
    name: string
    createdAt: number
    version: number
    team: unknown[]
    lockedTeamKey?: string
    lockedTeamNames?: string[]
    conditionProfile?: { chains: number[]; refinements: number[] }
    customSkillHits?: Record<string, unknown[]>
    buffs?: unknown[]
    phases: {
        team: { locked: boolean; data: unknown }
        timeline: { locked: boolean; data: WuwaV2TimelineData | null }
        calculation: { locked: boolean; data: unknown }
        config: { locked: boolean; data: unknown }
    }
    analysis?: { timings?: unknown[] }
    comparison?: unknown
}

/** v2 官方工程文件信封 */
export interface WuwaV2ProjectFile {
    version: number
    exportedAt: number
    project: WuwaV2Project
}

// ── v2 输入 seed（inputs.json）：重新计算所需模板 ─────────────────────────────

/** v2 inputs.json 信封 */
export interface WuwaV2InputsFile {
    key: string
    originalHash?: string
    seed: {
        entries?: unknown[]
        buffs?: unknown[]
        bindings?: Record<string, string[]>
        damageTypes?: Record<string, string[]>
        config?: {
            characters?: unknown[]
            enemy?: unknown
        }
        team?: unknown[]
        charInfo?: Record<string, unknown>
        weaponInfo?: Record<string, unknown>
        profile?: { chains?: number[]; refinements?: number[] }
    }
}

// ── 转换出的工坊列表项（复用 v1 的下游口径）──────────────────────────────────

/** v2 tier 定位：分享码 + 档位 key（如 `base`） */
export interface WuwaV2TierRef {
    /** 分享码，形如 `MC-XXXXXX` */
    code: string
    /** 档位 key（base / xx），空串表示默认 base */
    tier: string
}
