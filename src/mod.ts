/**
 * Worker 入口：只做路由，端点实现在各自的文件里。
 *
 * | 方法 | 路径 | 实现 |
 * | --- | --- | --- |
 * | `GET` | `/` | `home.ts`（工程广场展示页，HTML） |
 * | `GET` | `/assets/usage-{dark\|light}.jpg` | `home.ts`（使用方法附图） |
 * | `GET` | `/api/public/projects` | `convert-project-list.ts`（聚合 v1 + v2 工程） |
 * | `GET` | `/share/{code}/download` | 下载工程（按 code 的 v1-/v2- 前缀分发） |
 * | `GET` | `/share/{code}` | HTML 报告（按 code 的 v1-/v2- 前缀分发） |
 *
 * 分享码自带版本前缀，`/share/{code}...` 是与 wuwa-afyg-share 对齐的统一地址空间。
 */

import { handleDownloadProject, SHARE_DOWNLOAD_PATTERN } from "./convert-project-download.ts"
import { handleListProjects } from "./convert-project-list.ts"
import { handleV2DownloadProject } from "./convert-v2-download.ts"
import { handleV2Report, V2_REPORT_PATTERN } from "./convert-v2-report.ts"
import {
    handleProjectReport,
    REPORT_HTML_PATTERN,
} from "./convert-project-report-endpoint.ts"
import { handleHome, handleUsageImage, USAGE_IMAGE_ROUTE } from "./home.ts"
import { CORS_HEADERS, errorResponse } from "./http.ts"
import { decodeShareCode, isV2Code } from "./share-code.ts"
import {
    handleCsfRequest,
    handleSchemeRequest,
    handleWuwacalcAsset,
    isCsfRequest,
    isSchemeRequest,
    isWuwacalcAsset,
} from "./wuwacalc-proxy.ts"
import type { Bindings } from "./http.ts"

export default {
    async fetch(req, env) {
        const url = new URL(req.url)

        if (req.method === "OPTIONS") {
            return new Response(null, { status: 204, headers: CORS_HEADERS })
        }
        if (req.method !== "GET") return errorResponse(405, "仅支持 GET 请求")

        if (url.pathname === "/") return await handleHome(url, env)

        // 报告页里的本地重算 iframe：同源代理鸣算屋站点与 CSF 数据
        if (isWuwacalcAsset(url.pathname)) {
            try {
                return await handleWuwacalcAsset(url)
            } catch {
                return errorResponse(502, "鸣算屋引擎资源加载失败")
            }
        }
        if (isCsfRequest(url.pathname)) {
            try {
                return await handleCsfRequest(url)
            } catch {
                return errorResponse(502, "鸣算屋数据加载失败")
            }
        }
        if (isSchemeRequest(url.pathname)) {
            try {
                return await handleSchemeRequest(url)
            } catch {
                return errorResponse(502, "鸣算屋方案数据加载失败")
            }
        }

        const usage = USAGE_IMAGE_ROUTE.exec(url.pathname)
        if (usage) return handleUsageImage(usage[1] as "dark" | "light")

        if (url.pathname === "/api/public/projects") {
            // 工坊最小集：v1 + v2 聚合成一条列表（对齐 wuwa-afyg-share docs/api.md）
            return await handleListProjects(url, env)
        }

        // 统一分享地址空间（对齐工具箱最小集契约）：
        //   工程下载 GET /share/{code}/download
        //   报告页   GET /share/{code}
        // code 自带版本前缀 v1- / v2-，工具箱把整段当不透明字符串透传。
        const reportHtml = REPORT_HTML_PATTERN.exec(url.pathname)
        const v2Report = V2_REPORT_PATTERN.exec(url.pathname)
        if (v2Report || reportHtml) {
            const raw = v2Report ? v2Report[1] : reportHtml![1]
            let code: string
            try {
                code = decodeURIComponent(raw)
            } catch {
                return errorResponse(400, "分享码格式不合法")
            }
            if (isV2Code(code)) return await handleV2Report(code, env)
            try {
                const configRaw = url.searchParams.get("config")
                const configIndex = configRaw && /^\d+$/.test(configRaw)
                    ? Number(configRaw)
                    : undefined
                return await handleProjectReport(
                    decodeShareCode(code).raw,
                    env,
                    url.origin,
                    configIndex,
                )
            } catch {
                return errorResponse(400, "分享码格式不合法")
            }
        }

        const share = SHARE_DOWNLOAD_PATTERN.exec(url.pathname)
        if (share) {
            let code: string
            try {
                code = decodeURIComponent(share[1])
            } catch {
                return errorResponse(400, "分享码格式不合法")
            }
            if (isV2Code(code)) {
                return await handleV2DownloadProject(code, env, url.origin)
            }
            const configRaw = url.searchParams.get("config")
            const configIndex = configRaw && /^\d+$/.test(configRaw)
                ? Number(configRaw)
                : undefined
            return await handleDownloadProject(
                decodeShareCode(code).raw,
                env,
                url.origin,
                configIndex,
            )
        }

        return errorResponse(404, "接口不存在")
    },
} satisfies ExportedHandler<Bindings>
