#!/usr/bin/env python3
"""
统一新 UI 的端到端验收（Playwright）。

先本地起服务，再运行：
    BASE=http://127.0.0.1:8899 OUT=./screenshots python3 scripts/verify-ui.py

校验：
1. 首页全屏立绘背景：左下 v1 主C / 右下 v2 主C，取色写入 --p1/--p2；
2. 首页 v1/v2 双广场、作者标注 v1@ / v2@，无使用方法截图；
3. 报告页（v1 + v2）设计完全一致：同一套报告头 + 三卡片（编队/一致性/统计明细）；
4. 三卡片角色立绘左/右/左，文字贴对侧，取色跟随，且无下载链接；
5. v2 总伤一致 / 逐位一致可见；
6. 逐页截图供人工查看。

依赖：Python playwright + 系统 Chromium（沙箱已预装）。
"""

import os
import sys
from playwright.sync_api import sync_playwright

BASE = os.environ.get("BASE", "http://127.0.0.1:8899").rstrip("/")
OUT = os.environ.get("OUT", "./screenshots")
V2_CODE = os.environ.get("V2_CODE", "MC-23GLXE__base")
V1_CODE = os.environ.get("V1_CODE", "MC-J2UPE8")

os.makedirs(OUT, exist_ok=True)
failures = []


def check(name, cond, detail=""):
    mark = "OK  " if cond else "FAIL"
    print(f"[{mark}] {name}" + (f" — {detail}" if detail else ""))
    if not cond:
        failures.append(name)


def painted_colors(page, selector):
    return page.eval_on_selector_all(
        selector,
        "els => els.map(e => e.style.getPropertyValue('--p1')).filter(Boolean)",
    )


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, args=["--no-sandbox"])
    ctx = browser.new_context(
        viewport={"width": 1360, "height": 1000},
        device_scale_factor=1,
        locale="zh-CN",
        color_scheme="light",
    )
    page = ctx.new_page()

    # ── 首页 ───────────────────────────────────────────────────────────────
    page.goto(BASE + "/", wait_until="networkidle", timeout=120000)
    page.wait_for_timeout(1200)

    check("首页 v1 广场", page.query_selector("#plaza-v1") is not None)
    check("首页 v2 广场", page.query_selector("#plaza-v2") is not None)
    v1_auth = page.eval_on_selector_all(
        "#plaza-v1 .card-author", "els => els.slice(0,3).map(e => e.textContent.trim())")
    v2_auth = page.eval_on_selector_all(
        "#plaza-v2 .card-author", "els => els.slice(0,3).map(e => e.textContent.trim())")
    check("v1@ 作者标注", all(a.startswith("v1@") for a in v1_auth), str(v1_auth[:2]))
    check("v2@ 作者标注", all(a.startswith("v2@") for a in v2_auth), str(v2_auth[:2]))
    check("无使用方法截图 img", page.evaluate("document.querySelectorAll('img[src*=\"usage-\"]').length") == 0)

    # 全屏立绘背景：左右下角各一个角色
    figs = page.eval_on_selector_all(".canvas-art .art-figure", "els => els.length")
    check("首页全屏立绘背景两角色", figs == 2, f"{figs} 个立绘")
    page.wait_for_timeout(2500)
    c1 = painted_colors(page, ".canvas-art")
    painted = [c for c in c1 if c.lower() != "#4f8a86"]
    check("首页主C运行时取色生效 (--p1)", len(painted) > 0, f"取到 {painted[:3]}")
    # 卡片全队取色作用域
    card_scopes = page.eval_on_selector_all(".card[data-palette]", "els => els.length")
    check("首页卡片全队取色作用域", card_scopes > 0, f"{card_scopes} 张卡")

    page.evaluate("window.scrollTo(0,0)")
    page.wait_for_timeout(400)
    page.screenshot(path=f"{OUT}/01-home-v1.png")
    page.eval_on_selector("#plaza-v2", "e => window.scrollTo(0, e.offsetTop - 60)")
    page.wait_for_timeout(500)
    page.screenshot(path=f"{OUT}/02-home-v2.png")

    # ── 报告页通用结构（v1 + v2 必须完全一致）───────────────────────────
    def verify_report(url, label, shot):
        page.goto(url, wait_until="networkidle", timeout=120000)
        page.wait_for_timeout(1800)
        # 统一报告头
        check(f"{label} 报告头", page.query_selector(".rv-head") is not None)
        # 三张卡片
        cards = page.eval_on_selector_all(".rv-card", "els => els.length")
        check(f"{label} 三张卡片", cards == 3, f"{cards} 张")
        labels = page.eval_on_selector_all(
            ".rv-card-label", "els => els.map(e => e.textContent.trim())")
        check(f"{label} 卡片为编队/一致性/统计明细",
              labels == ["编队详情", "一致性", "统计明细"], str(labels))
        # 角色左、右、左
        sides = page.eval_on_selector_all(
            ".rv-card", "els => els.map(e => e.classList.contains('rv-left') ? 'L' : 'R')")
        check(f"{label} 角色左/右/左", sides == ["L", "R", "L"], str(sides))
        # 每卡一张立绘
        figs = page.eval_on_selector_all(".rv-card .art-figure", "els => els.length")
        check(f"{label} 每卡一张立绘", figs == 3, f"{figs} 张")
        # 无下载链接
        check(f"{label} 无下载链接",
              page.evaluate("document.querySelectorAll('a[href*=\"/download\"]').length") == 0)
        # 无衬线
        ff = page.eval_on_selector("body", "e => getComputedStyle(e).fontFamily")
        check(f"{label} 无衬线字体", "sans-serif" in ff.lower(), ff[:50])
        # 取色跟随
        page.wait_for_timeout(1500)
        cols = painted_colors(page, ".rv-card")
        painted = [c for c in cols if c.lower() != "#4f8a86"]
        check(f"{label} 卡片运行时取色生效", len(painted) > 0, f"取到 {painted[:3]}")
        page.evaluate("window.scrollTo(0,0)")
        page.wait_for_timeout(300)
        page.screenshot(path=f"{OUT}/{shot}", full_page=True)

    verify_report(BASE + "/share/" + V1_CODE, "v1", "03-v1-report.png")

    # v2 额外验收总伤一致
    page.goto(BASE + "/share/v2/" + V2_CODE, wait_until="networkidle", timeout=120000)
    page.wait_for_timeout(2000)
    text = page.evaluate("document.body.innerText")
    check("v2 总伤一致", "总伤一致" in text)
    check("v2 逐位一致", "逐位一致" in text)
    verify_report(BASE + "/share/v2/" + V2_CODE, "v2", "04-v2-audit.png")

    browser.close()

print("\n" + ("全部通过" if not failures else f"失败 {len(failures)} 项: {failures}"))
sys.exit(1 if failures else 0)
