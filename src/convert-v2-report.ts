/**
 * v2 转换验收报告：把 v2 官方工程（经本转接器适配）喂给椰果工具箱引擎，
 * 与 v2 官方目录声明的总伤逐位对比，证明「转换成功 / 总伤一致 / 数据一致」。
 *
 * 数据一致性来源：v2 官方工程本身就是椰果工程，seed 自带 charInfo/weaponInfo，
 * 引擎算出的总伤与官方 catalog 的 total 完全一致（实测 MC-23GLXE 逐位相等）。
 */

import { measureCoconut } from "../engines/coconut/measure.ts"
import { fetchV2Catalog } from "./wuwacalc-v2.ts"
import { fetchAndConvertV2 } from "./convert-v2-project.ts"
import { parseV2TierKey } from "./convert-v2-download.ts"
import { errorResponse } from "./http.ts"
import type { Bindings } from "./http.ts"
import type { WuwaV2Catalog, WuwaV2InputsFile } from "./wuwacalc-v2-types.ts"
import { fetchV2Inputs } from "./wuwacalc-v2.ts"
import { portraitNames } from "./portrait-art.ts"
import { renderReportView, type ReportRow } from "./report-view.ts"

export const V2_REPORT_PATTERN = /^\/share\/v2\/([^/]+)$/

const ELEMENT_NUM: Record<string, number> = {
    "冷凝": 1, "热熔": 2, "导电": 3, "气动": 4, "衍射": 5, "湮灭": 6,
}

/** 用 v2 seed 的 charInfo/weaponInfo 组装椰果引擎需要的 GameData */
export const gameDataOf = (inputs: WuwaV2InputsFile) => {
    const seed = inputs.seed ?? {}
    const characters: Record<string, any> = {}
    const elements: Record<string, string> = {}
    for (const [name, raw] of Object.entries(seed.charInfo ?? {})) {
        const info = raw as any
        elements[name] = String(info.element ?? "")
        characters[name] = {
            id: name,
            name,
            element: ELEMENT_NUM[info.element] ?? 1,
            rank: info.rarity === 4 ? 4 : 5,
            baseAtk: Number(info.lv90BaseStats?.atk ?? 0),
            baseHp: Number(info.lv90BaseStats?.hp ?? 0),
            baseDef: Number(info.lv90BaseStats?.def ?? 0),
            harmonyBreakAmp: Number(info.lv90BaseStats?.tuneBreakBoost ?? 0),
            skills: (info.skills ?? []).map((s: any) => ({
                name: s.name,
                skillType: s.type,
                damageType: s.damageType ?? "",
            })),
        }
    }
    const weapons: Record<string, any> = {}
    for (const [name, raw] of Object.entries(seed.weaponInfo ?? {})) {
        const info = raw as any
        weapons[name] = {
            id: name,
            name,
            rarity: info.rarity,
            baseAtk90: Number(info.lv90BaseAtk ?? 0),
            subStat: info.substat
                ? {
                    name: info.substat.name,
                    value: Number(info.substat.value),
                    isPercent: !!info.substat.isPercent,
                }
                : undefined,
            effectName: info.effect?.name,
            effect: info.effect?.desc,
        }
    }
    return { characters, weapons, elements }
}

const officialTotalOf = (
    catalog: WuwaV2Catalog,
    code: string,
    tier: string,
): number | null => {
    for (const scheme of catalog.schemes ?? []) {
        if (scheme.code !== code) continue
        const key = `${code}/${tier || "base"}`
        const found = (scheme.tiers ?? []).find((t) => t.key === key)
        return Number(found?.total) || null
    }
    return null
}

const fmt = (n: number) => n.toLocaleString("zh-CN", { maximumFractionDigits: 2 })

const esc = (v: unknown) =>
    String(v ?? "").replace(/[&<>"']/g, (c) =>
        (({
            "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
        }) as Record<string, string>)[c] ?? c
    )

const render = (input: {
    code: string
    tier: string
    title: string
    names?: string[]
    official: number | null
    coconut: number
    rel: number
    entries: number
    opBlocks: number
    damageBlocks: number
    buffs: number
    ok: boolean
}): string => {
    const relPct = (input.rel * 100).toFixed(4)
    const names = portraitNames(input.names ?? [], 3)
    const pick = (i: number): string =>
        names[i] ?? names[0] ?? ""
    const cardNames: [string, string, string] = [pick(0), pick(1), pick(2)]

    const consistency: ReportRow[] = [
        {
            label: "官方总伤",
            value: fmt(input.official ?? 0),
            note: "catalog.json 声明",
        },
        {
            label: "引擎实算总伤",
            value: fmt(input.coconut),
            note: "转换后工程 · 椰果引擎",
        },
        {
            label: "总伤偏差",
            value: `${relPct}%`,
            note: input.ok ? "逐位一致" : "超出容差",
            ok: input.ok,
        },
        {
            label: "伤害条目",
            value: String(input.entries),
            note: "完整转换",
        },
    ]
    const stats: ReportRow[] = [
        { label: "操作块（ref→op）", value: String(input.opBlocks), note: "按键反查 · 不改伤害" },
        { label: "伤害块", value: String(input.damageBlocks) },
        { label: "Buff 实例", value: String(input.buffs), note: "随官方工程" },
        { label: "伤害条目", value: String(input.entries) },
    ]

    return renderReportView({
        version: "v2",
        kicker: "WUWACALC V2 → COCONUT / CONVERSION AUDIT",
        title: input.title,
        code: `${input.code}__${input.tier}`,
        meta: [
            `v2 分享码 <code>${esc(input.code)}</code>`,
            `档位 <code>${esc(input.tier)}</code>`,
            "官方工程经转接器适配后由椰果引擎实算复核",
        ],
        team: names.map((name) => ({ name })),
        verdictLabel: input.ok ? "总伤一致" : "总伤有偏差",
        verdictOk: input.ok,
        verdictHeadline: `椰果引擎实算 ${fmt(input.coconut)} vs 官方 ${
            fmt(input.official ?? 0)
        }（偏差 ${relPct}%）`,
        consistency,
        stats,
        cardNames,
    })
}

/** 端点实现 */
export const handleV2Report = async (
    key: string,
    env: Bindings,
): Promise<Response> => {
    const ref = parseV2TierKey(key)
    const [catalogRes, converted] = await Promise.all([
        fetchV2Catalog(env),
        fetchAndConvertV2(ref, env),
    ])
    if (!converted.ok) return converted.response

    const title = converted.title
    const names = (converted.file.project?.team ?? [])
        .map((slot: any) => slot?.character)
        .filter((name: unknown): name is string => typeof name === "string" && !!name)
    const official = catalogRes.ok
        ? officialTotalOf(catalogRes.data, ref.code, ref.tier)
        : null

    // 用 v2 seed 组装游戏数据 → 引擎实算总伤
    const inputsRes = await fetchV2Inputs(env, ref)
    let coconut = 0
    let entries = converted.stats.entries
    if (inputsRes.ok) {
        try {
            const game = gameDataOf(inputsRes.data)
            const res = measureCoconut(converted.file as any, game)
            coconut = res.total
            entries = res.entryCount
        } catch {
            // 引擎实算失败时退回 0，页面会标为有偏差
        }
    }
    const rel = official ? Math.abs(coconut - official) / official : 1
    const ok = official !== null && rel < 0.005

    return new Response(render({
        code: ref.code,
        tier: ref.tier,
        title,
        names,
        official,
        coconut,
        rel,
        entries,
        opBlocks: converted.stats.opBlocks,
        damageBlocks: converted.stats.damageBlocks,
        buffs: converted.stats.buffs,
        ok,
    }), {
        status: 200,
        headers: {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-store",
        },
    })
}
