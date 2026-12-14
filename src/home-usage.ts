/**
 * 使用方法附图路由（历史保留）。
 *
 * 首页已不再展示「椰果工具箱怎么使用」的截图（见 home.ts），但这些附图端点
 * 仍保留以兼容旧链接 / 缓存。逻辑从原 home.ts 拆出，供 re-export。
 */

import { USAGE_IMAGES } from "./usage-images.ts"
import type { UsageTheme } from "./usage-images.ts"

/** 附图路由：`/assets/usage-dark.jpg` / `/assets/usage-light.jpg` */
export const USAGE_IMAGE_ROUTE = /^\/assets\/usage-(dark|light)\.jpg$/

const decodedUsageImages = new Map<UsageTheme, Uint8Array>()

const decodeBase64 = (base64: string): Uint8Array => {
    const binary = atob(base64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return bytes
}

/** 出图：内容不会变，给一年缓存 + immutable */
export const handleUsageImage = (theme: UsageTheme): Response => {
    let bytes = decodedUsageImages.get(theme)
    if (!bytes) {
        bytes = decodeBase64(USAGE_IMAGES[theme].base64)
        decodedUsageImages.set(theme, bytes)
    }
    return new Response(bytes, {
        status: 200,
        headers: {
            "content-type": USAGE_IMAGES[theme].contentType,
            "cache-control": "public, max-age=31536000, immutable",
        },
    })
}
