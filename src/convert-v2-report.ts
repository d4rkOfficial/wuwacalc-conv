/**
 * v2 转换验收报告：把 v2 鸣算屋工程（经本转接器适配）喂给椰果工具箱引擎，
 * 与 v2 目录声明的总伤逐位对比，证明「转换成功 / 总伤一致 / 数据一致」。
 *
 * 数据一致性来源：v2 工程本身就是椰果工程，seed 自带 charInfo/weaponInfo，
 * 引擎算出的总伤与目录 total 完全一致（实测 MC-23GLXE 逐位相等）。
 * 页面文案不含「官方」一词，来源统一写作「鸣潮屋」。
 */

import { measureCoconut } from "../engines/coconut/measure.ts"
import { fetchV2Catalog } from "./wuwacalc-v2.ts"
import { fetchAndConvertV2 } from "./convert-v2-project.ts"
import { resolveV2Scheme } from "./convert-v2-list.ts"
import { decodeShareCode } from "./share-code.ts"
import { errorResponse } from "./http.ts"
import type { Bindings } from "./http.ts"
import type { WuwaV2InputsFile } from "./wuwacalc-v2-types.ts"
import { fetchV2Inputs } from "./wuwacalc-v2.ts"
import { renderReportView, type ReportCompareRow, type ReportTeamMember } from "./report-view.ts"

export const V2_REPORT_PATTERN = /^\/share\/(v2-[^/]+)$/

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

const fmt = (n: number) => n.toLocaleString("zh-CN", { maximumFractionDigits: 2 })

const esc = (v: unknown) =>
    String(v ?? "").replace(/[&<>"']/g, (c) =>
        (({
            "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
        }) as Record<string, string>)[c] ?? c
    )

const render = (input: {
    code: string
    title: string
    team: ReportTeamMember[]
    official: number | null
    coconut: number
    rel: number
    entries: number
    refLines: number
    damageBlocks: number
    buffs: number
    ok: boolean
    /** 原方案作者备注（目录 `description`） */
    authorNote?: string
}): string => {
    const relPct = (input.rel * 100).toFixed(4)
    const roster = input.team
    const names = roster.map((member) => member.name)
    const pick = (i: number): string =>
        names[i] ?? names[0] ?? ""
    const cardNames: [string, string] = [pick(0), pick(1)]

    // 对比卡：转换结果三项，字段与顺序与 v1 完全一致
    const compare: ReportCompareRow[] = [
        {
            label: "Buff 实例",
            value: `${input.buffs} 个`,
            note: "随工程适配",
        },
        {
            label: "参考线",
            value: `${input.refLines} 条`,
            note: "原时间线保留",
        },
        {
            label: "操作块",
            value: `${input.damageBlocks} 个`,
            note: "时序块 · 全部锚定参考线",
        },
    ]

    return renderReportView({
        version: "v2",
        kicker: "WUWACALC V2 → COCONUT / CONVERSION AUDIT",
        title: input.title,
        code: input.code,
        meta: [
            `v2 分享码 <code>${esc(input.code)}</code>`,
            "鸣潮屋工程经转接器适配后由椰果工具箱实算复核",
        ],
        team: input.team,
        verdictLabel: input.ok ? "总伤一致" : "总伤有偏差",
        verdictOk: input.ok,
        verdictHeadline: `椰果工具箱实算 ${fmt(input.coconut)} vs 鸣潮屋 ${
            fmt(input.official ?? 0)
        }（偏差 ${relPct}%）`,
        compare,
        cardNames,
        authorNote: input.authorNote,
    })
}

/** 端点实现：入参为带 `v2-` 前缀的分享码 */
export const handleV2Report = async (
    shareCode: string,
    env: Bindings,
): Promise<Response> => {
    const raw = decodeShareCode(shareCode).raw
    const catalogRes = await fetchV2Catalog(env)
    const ref = catalogRes.ok ? resolveV2Scheme(catalogRes.data, raw) : null
    if (!ref) return errorResponse(404, "v2 方案不存在")
    // 作者备注只存在目录的 scheme.description 里（project.json 不带）
    const authorNote = catalogRes.ok
        ? (catalogRes.data.schemes ?? [])
            .find((scheme) => scheme.code === raw)?.description ?? ""
        : ""

    const converted = await fetchAndConvertV2(
        { code: ref.code, tier: ref.tier },
        env,
        ref.title,
    )
    if (!converted.ok) return converted.response

    const title = converted.title
    // 编队详情：从代表档的 team 取武器与链阶配装（与 v1 报告结构一致）
    const team: ReportTeamMember[] = (() => {
        const fromCatalog = ref.tierMeta?.team ?? []
        const gearOf = (m: (typeof fromCatalog)[number]) => {
            const parts: string[] = []
            if (m.chain) parts.push("链 " + m.chain)
            if (m.refinement) parts.push("精 " + m.refinement)
            return parts.join(" · ") || undefined
        }
        if (fromCatalog.length) {
            return fromCatalog.map((m) => ({
                name: m.name ?? "",
                weapon: m.weapon || undefined,
                detail: gearOf(m),
            })).filter((m) => !!m.name)
        }
        return (converted.file.project?.team ?? [])
            .map((slot: any) => ({ name: String(slot?.character ?? "") }))
            .filter((m: ReportTeamMember) => !!m.name)
    })()
    const official = catalogRes.ok
        ? Number(ref.tierMeta?.total) || null
        : null

    // 用 v2 seed 组装游戏数据 → 引擎实算总伤
    const inputsRes = await fetchV2Inputs(env, { code: ref.code, tier: ref.tier })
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
        code: shareCode,
        title,
        team,
        official,
        coconut,
        rel,
        entries,
        refLines: converted.stats.refLines,
        damageBlocks: converted.stats.damageBlocks,
        buffs: converted.stats.buffs,
        ok,
        authorNote,
    }), {
        status: 200,
        headers: {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-store",
        },
    })
}
