/// <reference lib="deno.ns" />
import { deepStrictEqual, strictEqual } from "node:assert/strict"
import {
    decodeShareCode,
    encodeShareCode,
    isV2Code,
} from "./share-code.ts"

Deno.test("统一分享码：v1/v2 加前缀并往返解析", () => {
    strictEqual(encodeShareCode("v1", "MC-U5UNZC"), "v1-MC-U5UNZC")
    strictEqual(encodeShareCode("v2", "MC-23GLXE"), "v2-MC-23GLXE")
    deepStrictEqual(decodeShareCode("v1-MC-U5UNZC"), { version: "v1", raw: "MC-U5UNZC" })
    deepStrictEqual(decodeShareCode("v2-MC-23GLXE"), { version: "v2", raw: "MC-23GLXE" })
})

Deno.test("统一分享码：编码幂等", () => {
    strictEqual(encodeShareCode("v1", "v1-MC-X"), "v1-MC-X")
    strictEqual(encodeShareCode("v2", "v2-MC-X"), "v2-MC-X")
})

Deno.test("统一分享码：无前缀按 v1 兼容历史链接", () => {
    deepStrictEqual(decodeShareCode("MC-LEGACY"), { version: "v1", raw: "MC-LEGACY" })
    deepStrictEqual(decodeShareCode(""), { version: "v1", raw: "" })
})

Deno.test("统一分享码：isV2Code 只认 v2- 前缀", () => {
    strictEqual(isV2Code("v2-MC-X"), true)
    strictEqual(isV2Code("v1-MC-X"), false)
    strictEqual(isV2Code("MC-X"), false)
})

Deno.test("统一分享码：空 raw 不编码", () => {
    strictEqual(encodeShareCode("v1", ""), "")
    strictEqual(encodeShareCode("v2", "   "), "")
})
