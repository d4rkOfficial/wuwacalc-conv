/**
 * v2 转换报告：展示转接器对 v2 工程的时间线与伤害类型适配结果。
 *
 * v2 工程本身就是椰果工具箱格式，转换只做格式适配与排轴增强
 * （伤害块改挂无键位操作块、参考线只留时长、伤害类型回填）；
 * 服务端不再内置计算引擎，报告只统计转换产物。
 */

import { fetchV2Catalog } from "./wuwacalc-v2.ts"
import { fetchAndConvertV2 } from "./convert-v2-project.ts"
import { resolveV2Scheme } from "./convert-v2-list.ts"
import { decodeShareCode } from "./share-code.ts"
import { errorResponse } from "./http.ts"
import type { Bindings } from "./http.ts"
import {
    renderReportView,
    type ReportCompareRow,
    type ReportTeamMember,
} from "./report-view.ts"

export const V2_REPORT_PATTERN = /^\/share\/(v2-[^/]+)$/

const esc = (v: unknown) =>
    String(v ?? "").replace(/[&<>"']/g, (c) =>
        (({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;",
        }) as Record<string, string>)[c] ?? c)

const render = (input: {
    code: string
    title: string
    team: ReportTeamMember[]
    entries: number
    refLines: number
    opBlocks: number
    damageBlocks: number
    buffs: number
    /** 原方案作者备注（目录 `description`） */
    authorNote?: string
}): string => {
    const names = input.team.map((member) => member.name)
    const pick = (i: number): string => names[i] ?? names[0] ?? ""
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
            note: "仅保留时长标记",
        },
        {
            label: "操作块",
            value: `${input.opBlocks} 个`,
            note: "无键位操作块 · desc 为倍率名",
        },
    ]

    return renderReportView({
        version: "v2",
        kicker: "WUWACALC V2 → COCONUT / CONVERSION AUDIT",
        title: input.title,
        code: input.code,
        meta: [
            `v2 分享码 <code>${esc(input.code)}</code>`,
            "鸣潮屋工程经转接器适配为椰果工具箱工程",
        ],
        team: input.team,
        verdictLabel: "转换完成",
        verdictOk: true,
        verdictHeadline:
            `伤害条目 ${input.entries} · Buff ${input.buffs} · 操作块 ${input.opBlocks}`,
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
            .map((slot) => ({
                name: String(
                    (slot as { character?: unknown })?.character ?? "",
                ),
            }))
            .filter((m: ReportTeamMember) => !!m.name)
    })()

    return new Response(
        render({
            code: shareCode,
            title: converted.title,
            team,
            entries: converted.stats.entries,
            refLines: converted.stats.refLines,
            opBlocks: converted.stats.opBlocks,
            damageBlocks: converted.stats.damageBlocks,
            buffs: converted.stats.buffs,
            authorNote,
        }),
        {
            status: 200,
            headers: {
                "content-type": "text/html; charset=utf-8",
                "cache-control": "no-store",
            },
        },
    )
}
