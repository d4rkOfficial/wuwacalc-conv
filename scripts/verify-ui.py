#!/usr/bin/env python3
"""
统一新 UI 的端到端验收（Playwright）。

先本地起服务，再运行：
    BASE=http://127.0.0.1:8899 OUT=./screenshots python3 scripts/verify-ui.py

校验：
1. 首页全屏立绘背景：左下/右下各一个随机角色，取色写入 --p1/--p2，主题按钮跟随；
2. 首页 v1/v2 双广场、作者标注 v1@ / v2@，无使用方法截图；
3. 卡片右上角为三角色的圆形头像，不再是单个立绘角标；
4. 广场标题栏实心不透明贴顶，不透出背后立绘瀑布；
3. 报告页（v1 + v2）设计完全一致：同一套报告头 + 两类卡片，数据类型一模一样；
4. 编队详情卡：队伍三行 + 角色头像；对比卡：Buff/参考线/操作块，且无「官方」一词；
5. 卡片立绘左 / 右，文字贴对侧，取色跟随，无下载链接；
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

    # ── 聚合 API：/api/public/projects = v1 + v2；/api/v2/projects 已移除 ──
    api_res = page.request.get(BASE + "/api/public/projects?perPage=50")
    check("聚合列表接口 200", api_res.status == 200)
    api = api_res.json()
    codes = [p.get("code", "") for p in api.get("projects", [])]
    check("聚合列表含 v1 与 v2 工程",
          any("__" not in c for c in codes) and any("__" in c for c in codes),
          f"v1={sum('__' not in c for c in codes)} v2={sum('__' in c for c in codes)}")
    legacy = page.request.get(BASE + "/api/v2/projects")
    check("/api/v2/projects 已移除（404）", legacy.status == 404, str(legacy.status))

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

    # 卡片右上角三角色头像：不再是单个立绘角标
    avatar_counts = page.eval_on_selector_all(
        ".card", "els => els.map(e => e.querySelectorAll('.card-avatar').length)")
    check("卡片右上角三角色头像",
          len(avatar_counts) > 0 and all(n == 3 for n in avatar_counts),
          str(avatar_counts[:6]))
    check("卡片无单立绘角标",
          page.evaluate("document.querySelectorAll('.card-portrait').length") == 0)

    # 全屏立绘背景：左右下角各一个随机角色
    figs = page.eval_on_selector_all(".canvas-art .art-figure", "els => els.length")
    check("首页全屏背景两随机角色", figs == 2, f"{figs} 个立绘")
    bg_palette = page.eval_on_selector(
        ".canvas-art", "e => e.getAttribute('data-palette')")
    check("背景随机角色取色作用域",
          bool(bg_palette) and "|" in (bg_palette or ""), str(bg_palette))
    page.wait_for_timeout(2500)
    c1 = painted_colors(page, ".canvas-art")
    painted = [c for c in c1 if c.lower() != "#4f8a86"]
    check("首页背景运行时取色生效 (--p1)", len(painted) > 0, f"取到 {painted[:3]}")
    # 主题色按钮跟随随机角色取色（渐变取自 --p1/--p2，不再是兜底色）
    page.wait_for_timeout(800)
    btn_bg = page.eval_on_selector(
        ".btn-toolbox", "e => getComputedStyle(e).backgroundImage")
    body_p1 = page.eval_on_selector("body", "e => e.style.getPropertyValue('--p1')")
    check("主题按钮用取色而非兜底",
          "gradient" in btn_bg
          and "rgb(79, 138, 134)" not in btn_bg
          and bool(body_p1),
          f"body --p1={body_p1} btn={btn_bg[:70]}")
    # 广场标题栏：未吸顶时常规宽度（与卡片对齐），吸顶才通栏贴顶，实心不透背景
    head_box = page.eval_on_selector(
        ".plaza-head", "e => ({w: e.getBoundingClientRect().width, pos: getComputedStyle(e).position, bg: getComputedStyle(e.querySelector('.plaza-head-surface')).backgroundColor, surfW: e.querySelector('.plaza-head-surface').getBoundingClientRect().width})")
    view_w = page.evaluate("window.innerWidth")
    check("未吸顶时标题栏常规宽度（不铺满视口）",
          head_box["w"] < view_w - 40 and abs(head_box["surfW"] - head_box["w"]) <= 2,
          f'head={head_box["w"]:.0f} surf={head_box["surfW"]:.0f} view={view_w}')
    check("标题栏 sticky 定位", head_box["pos"] == "sticky", head_box["pos"])
    check("标题栏背景层实心不透明",
          head_box["bg"] not in ("transparent", "rgba(0, 0, 0, 0)"), head_box["bg"])
    # 滚动到 v2 广场时标题栏真正贴到屏幕顶端 top≈0，且背景层通栏铺满视口
    page.eval_on_selector("#plaza-v2", "e => window.scrollTo(0, e.offsetTop)")
    page.wait_for_timeout(500)
    heads = page.eval_on_selector_all(
        ".plaza-head", "els => els.map(e => ({top: e.getBoundingClientRect().top, w: e.getBoundingClientRect().width, z: +getComputedStyle(e).zIndex, surfW: e.querySelector('.plaza-head-surface').getBoundingClientRect().width}))")
    stuck = [h for h in heads if abs(h["top"]) <= 2]
    check("吸顶时标题栏真正贴顶(top≈0)",
          len(stuck) >= 1, str([round(h["top"]) for h in heads]))
    check("吸顶时标题栏背景层通栏铺满视口",
          any(abs(h["surfW"] - view_w) <= 2 for h in stuck),
          str([(round(h["top"]), round(h["surfW"])) for h in heads]))
    check("标题栏层级高于导航(z>30)",
          all(h["z"] > 30 for h in heads), str([h["z"] for h in heads]))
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
    structure = {}

    def verify_report(url, label, shot):
        page.goto(url, wait_until="networkidle", timeout=120000)
        page.wait_for_timeout(1800)
        # 统一报告头
        check(f"{label} 报告头", page.query_selector(".rv-head") is not None)
        # 两张卡片
        cards = page.eval_on_selector_all(".rv-card", "els => els.length")
        check(f"{label} 两张卡片", cards == 2, f"{cards} 张")
        labels = page.eval_on_selector_all(
            ".rv-card-label", "els => els.map(e => e.textContent.trim())")
        expect_labels = ["编队详情", "鸣潮屋和椰果工具箱对比"]
        check(f"{label} 卡片为编队详情/对比", labels == expect_labels, str(labels))
        structure[label] = labels
        # 编队详情：三行 + 角色头像
        members = page.eval_on_selector_all(".rv-member", "els => els.length")
        check(f"{label} 编队三行", members == 3, f"{members} 行")
        avatars = page.eval_on_selector_all(".rv-member .rv-avatar", "els => els.length")
        check(f"{label} 每行角色头像", avatars == 3, f"{avatars} 个")
        # 对比卡：Buff/参考线/操作块三行，顺序一致
        rows = page.eval_on_selector_all(
            ".rv-row-label", "els => els.map(e => e.textContent.trim())")
        check(f"{label} 对比项为 Buff/参考线/操作块",
              rows == ["Buff 实例", "参考线", "操作块"], str(rows))
        structure[label + "_rows"] = rows
        # 无「官方」一词
        body = page.evaluate("document.body.innerText")
        check(f"{label} 无『官方』一词", "官方" not in body)
        # 角色左、右
        sides = page.eval_on_selector_all(
            ".rv-card", "els => els.map(e => e.classList.contains('rv-left') ? 'L' : 'R')")
        check(f"{label} 角色左/右", sides == ["L", "R"], str(sides))
        # 每卡一张立绘
        figs = page.eval_on_selector_all(".rv-card .art-figure", "els => els.length")
        check(f"{label} 每卡一张立绘", figs == 2, f"{figs} 张")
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
    verify_report(BASE + "/share/v2/" + V2_CODE, "v2", "04-v2-audit.png")

    # v1 / v2 数据类型一模一样
    check("v1/v2 卡片类型一致", structure.get("v1") == structure.get("v2"))
    check("v1/v2 对比项一致",
          structure.get("v1_rows") == structure.get("v2_rows"))

    browser.close()

print("\n" + ("全部通过" if not failures else f"失败 {len(failures)} 项: {failures}"))
sys.exit(1 if failures else 0)
