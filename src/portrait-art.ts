/**
 * 角色立绘艺术装饰：数据来自 wuwa-afyg-share 的公开接口
 * `/api/game/batch-images?entity=character-portrait`（63 名角色的 696×960 透明立绘），
 * 由 scripts/build-portrait-art.ts 生成角色→URL 映射（见 src/portrait-data.ts）。
 *
 * 取色绝不在服务端写死：页面加载后由 ART_PAINT_SCRIPT 把每个角色的立绘画到 canvas，
 * 读像素聚类算出主题色，写入其所在 `[data-palette]` 作用域的 --p1/--p2/--p3…
 * 于是一号位主色、二号位/三号位辅色全部由立绘实时算出，立绘一更新配色自动跟随。
 *
 * 两种叠底用法：
 * - `artFigure(name, "bottom-left"|"bottom-right")` —— 主页整屏背景角落的立绘；
 * - `artFigure(name, "card-left"|"card-right")`      —— 报告卡片内一左一右的立绘。
 * 全部纯装饰（pointer-events:none / aria-hidden），不参与任何数据转换。
 */

import { PORTRAITS } from "./portrait-data.ts"

const PILE_BASE =
    "https://static.nanoka.cc/assets/ww/UIResources/Common/Image/IconRolePile/"
const HEAD_BASE =
    "https://static.nanoka.cc/assets/ww/UIResources/Common/Image/IconRoleHead256/"

/** 取色失败兜底（灰蓝 / 暖褐 / 青），运行时一定会被 canvas 结果覆盖 */
const FALLBACK = ["#4f8a86", "#2a4a52", "#8a6a3a"]

type PortraitEntry = { p: string; h: number }

const artOf = (name: string): PortraitEntry | undefined => {
    const key = String(name ?? "").trim()
    const found = (PORTRAITS as Record<string, PortraitEntry>)[key] ??
        (PORTRAITS as Record<string, PortraitEntry>)[key.replace(/·.*$/, "")]
    return found
}

/** 立绘大图 URL（透明 PNG/WebP）；无立绘返回空串 */
export const portraitUrl = (name: string): string => {
    const art = artOf(name)
    return art ? PILE_BASE + art.p : ""
}

/** 头像 URL；无数据返回空串 */
export const avatarUrl = (name: string): string => {
    const art = artOf(name)
    return art?.h ? HEAD_BASE + `T_IconRoleHead256_${art.h}_UI.webp` : ""
}

/** 是否有该角色的立绘 */
export const hasPortrait = (name: string): boolean => !!artOf(name)

const esc = (value: unknown): string =>
    String(value ?? "").replace(/[&<>"']/g, (c) =>
        (({
            "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
        }) as Record<string, string>)[c] ?? c
    )

/**
 * 取色作用域属性：把角色名列表挂到容器上，脚本逐个取色后写入 --p1/--p2/--p3…
 * 只保留有立绘的角色（无立绘无法取色），最多 6 个。
 */
export const paletteAttr = (names: string[], max = 6): string => {
    const list = (names ?? []).filter(hasPortrait).slice(0, max)
    return list.length ? ` data-palette="${esc(list.join("|"))}"` : ""
}

/** 从角色名列表里取前 max 个有立绘的角色名 */
export const portraitNames = (names: string[], max = 6): string[] =>
    (names ?? []).filter(hasPortrait).slice(0, max)

/**
 * 从全部有立绘的角色里随机取 count 个不同角色（主页背景叠底用）。
 * 每次渲染重新洗牌，因此刷新页面会换一组角色；主色由前端 canvas 从这两张立绘
 * 实时算出，所以按钮/标题主题色自动跟随这两个随机角色，无需维护色表。
 */
export const randomPortraitNames = (count = 2): string[] => {
    const pool = Object.keys(PORTRAITS).filter((name) => hasPortrait(name))
    for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        const tmp = pool[i]
        pool[i] = pool[j]
        pool[j] = tmp
    }
    return pool.slice(0, count)
}

/**
 * 立绘叠底元素。placement：
 * - bottom-left / bottom-right：主页整屏背景角落
 * - card-left / card-right：报告卡片内一侧
 */
export const artFigure = (
    name: string,
    placement: "bottom-left" | "bottom-right" | "card-left" | "card-right",
): string => {
    const url = portraitUrl(name)
    if (!url) return ""
    return `<span class="art-figure art-figure-${placement}" style="background-image:url('${esc(url)}')" aria-hidden="true"></span>`
}

/** 角色名 → 立绘 URL 映射，内联进取色脚本，脚本因此完全自包含 */
const URL_MAP: Record<string, string> = {}
for (const [name, art] of Object.entries(PORTRAITS) as [string, PortraitEntry][]) {
    URL_MAP[name] = PILE_BASE + art.p
}

/**
 * 运行时取色脚本：扫描所有 [data-palette]，逐个角色取主色写入 --pN。
 * localStorage 缓存避免重复解码；失败时用中性兜底色。
 */
/**
 * 取色亮度钳制：把 RGB 的 HSL 明度夹进 [0.34, 0.68]，避免太偏黑（角色描边）
 * 或太偏白（头发高光）；保持色相与饱和度不变，只重写明度。
 * 供前端脚本注入与单元测试共用同一份实现。
 *
 * @internal 注入到浏览器脚本里执行，必须是自包含、无外部依赖的普通函数。
 */
export function clampColor(r: number, g: number, b: number): [number, number, number] {
    r = Math.max(0, Math.min(255, r))
    g = Math.max(0, Math.min(255, g))
    b = Math.max(0, Math.min(255, b))
    const mx = Math.max(r, g, b)
    const mn = Math.min(r, g, b)
    const l = (mx + mn) / 2 / 255
    const lo = 0.34
    const hi = 0.68
    if (l >= lo && l <= hi) return [r, g, b]

    const t = l < lo ? lo : hi
    const d = mx - mn
    if (d < 1) return [Math.round(t * 255), Math.round(t * 255), Math.round(t * 255)]

    const s = Math.max(0, Math.min(1, d / (1 - Math.abs(2 * l - 1) || 1)))
    let h: number
    if (mx === r) h = ((g - b) / d) % 6
    else if (mx === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h = (h / 6 + 1) % 1

    const c = (1 - Math.abs(2 * t - 1)) * s
    const x = c * (1 - Math.abs(((h * 6) % 2) - 1))
    const m = t - c / 2
    const seg = h * 6
    let rr: number, gg: number, bb: number
    if (seg < 1) { rr = c; gg = x; bb = 0 }
    else if (seg < 2) { rr = x; gg = c; bb = 0 }
    else if (seg < 3) { rr = 0; gg = c; bb = x }
    else if (seg < 4) { rr = 0; gg = x; bb = c }
    else if (seg < 5) { rr = x; gg = 0; bb = c }
    else { rr = c; gg = 0; bb = x }
    return [(rr + m) * 255, (gg + m) * 255, (bb + m) * 255]
}

/**
 * 运行时取色脚本：扫描所有 [data-palette]，逐个角色取主色写入 --pN。
 * localStorage 缓存避免重复解码；失败时用中性兜底色。
 * clampColor 由 TS 函数序列化注入，与单元测试共用同一份实现。
 */
export const ART_PAINT_SCRIPT = `(function(){
var MAP=${JSON.stringify(URL_MAP)};
var FALL=${JSON.stringify(FALLBACK)};
var clampColor=${clampColor.toString()};
function hx(r,g,b){return '#'+[r,g,b].map(function(v){return ('0'+Math.max(0,Math.min(255,Math.round(v))).toString(16)).slice(-2)}).join('')}
function palette(url){
  return new Promise(function(resolve){
    var img=new Image(); img.crossOrigin='anonymous';
    img.onload=function(){
      try{
        var c=document.createElement('canvas'); c.width=40; c.height=40;
        var x=c.getContext('2d',{willReadFrequently:true}); x.drawImage(img,0,0,40,40);
        var d=x.getImageData(0,0,40,40).data, buckets={};
        for(var i=0;i<d.length;i+=4){
          var a=d[i+3]; if(a<150) continue;
          var r=d[i],g=d[i+1],b=d[i+2],mx=Math.max(r,g,b),mn=Math.min(r,g,b);
          if(mx<45||mx-mn<18) continue;
          var k=(r>>5)+','+(g>>5)+','+(b>>5);
          var q=buckets[k]||(buckets[k]={n:0,r:0,g:0,b:0});
          q.n++; q.r+=r; q.g+=g; q.b+=b;
        }
        var arr=Object.keys(buckets).map(function(k){var q=buckets[k];return {n:q.n,c:clampColor(q.r/q.n,q.g/q.n,q.b/q.n)}});
        arr.sort(function(a,b){return b.n-a.n});
        var top=arr.slice(0,3).map(function(q){return hx(q.c[0],q.c[1],q.c[2])});
        while(top.length<3) top.push(top[top.length-1]||FALL[0]);
        resolve(top);
      }catch(e){ resolve(null); }
    };
    img.onerror=function(){ resolve(null); };
    img.src=url;
  });
}
var cache={}; try{ cache=JSON.parse(localStorage.getItem('portrait-palettes')||'{}')||{}; }catch(e){}
function get(url){
  if(cache[url]) return Promise.resolve(cache[url]);
  return palette(url).then(function(p){ if(p){cache[url]=p;} return p; });
}
function paint(el){
  var names=(el.getAttribute('data-palette')||'').split('|').filter(function(x){return !!x});
  if(!names.length) return Promise.resolve();
  return Promise.all(names.map(function(n){ var u=MAP[n]; return u?get(u):Promise.resolve(null); })).then(function(cols){
    var base=(cols[0]&&cols[0][0])||FALL[0];
    for(var i=0;i<3;i++){
      var pal=cols[i];
      var c=(pal&&pal[0])||base;
      el.style.setProperty('--p'+(i+1), c);
      el.style.setProperty('--p'+(i+1)+'b', (pal&&pal[1])||c);
      el.style.setProperty('--p'+(i+1)+'c', (pal&&pal[2])||c);
    }
    el.setAttribute('data-painted','1');
  });
}
try{
  var scopes=[].slice.call(document.querySelectorAll('[data-palette]'));
  Promise.all(scopes.map(paint)).then(function(){
    try{ localStorage.setItem('portrait-palettes', JSON.stringify(cache)); }catch(e){}
  });
}catch(e){}
})();`

/** 通用样式：兜底色 + 主页整屏背景 + 报告卡片立绘叠底 */
export const ART_CSS = `
:root{
  --p1:#4f8a86; --p1b:#3a6a68; --p1c:#8a6a3a;
  --p2:#2a4a52; --p2b:#2a4a52; --p2c:#2a4a52;
  --p3:#8a6a3a; --p3b:#8a6a3a; --p3c:#8a6a3a;
}
/* 主页整屏背景：左下 v1 主C / 右下 v2 主C */
.canvas-art{position:fixed;inset:0;z-index:0;pointer-events:none;overflow:hidden;}
.canvas-figure{position:absolute;bottom:-2vh;width:min(48vw,660px);height:min(94vh,940px);background-repeat:no-repeat;background-position:bottom center;background-size:contain;opacity:.34;filter:saturate(1.1);-webkit-mask-image:linear-gradient(to top,#000 32%,transparent 94%);mask-image:linear-gradient(to top,#000 32%,transparent 94%);}
.art-figure-bottom-left{left:-5vw;}
.art-figure-bottom-right{right:-5vw;}
.canvas-wash{position:absolute;inset:0;background:radial-gradient(90% 70% at 6% 100%,color-mix(in srgb,var(--p1) 46%,transparent),transparent 60%),radial-gradient(90% 70% at 94% 100%,color-mix(in srgb,var(--p2) 46%,transparent),transparent 60%),linear-gradient(180deg,color-mix(in srgb,var(--paper) 82%,transparent),color-mix(in srgb,var(--paper) 30%,transparent));}
.canvas-grid{position:absolute;inset:0;opacity:.12;background-image:linear-gradient(color-mix(in srgb,var(--ink) 30%,transparent) 1px,transparent 1px),linear-gradient(90deg,color-mix(in srgb,var(--ink) 30%,transparent) 1px,transparent 1px);background-size:64px 64px;-webkit-mask-image:linear-gradient(180deg,transparent,#000 60%,transparent);mask-image:linear-gradient(180deg,transparent,#000 60%,transparent);}
@media (prefers-color-scheme:dark){.canvas-figure{opacity:.42;mix-blend-mode:screen;}}
/* 报告卡片立绘叠底：左侧或右侧，渐变主题色描边 */
.art-figure{position:absolute;top:0;bottom:0;width:47%;background-repeat:no-repeat;background-position:bottom center;background-size:contain;opacity:.5;pointer-events:none;filter:saturate(1.12);-webkit-mask-image:linear-gradient(180deg,#000 0%,#000 55%,transparent 100%);mask-image:linear-gradient(180deg,#000 0%,#000 55%,transparent 100%);}
.art-figure-card-left{left:-2%;}
.art-figure-card-right{right:-2%;}
@media (prefers-color-scheme:dark){.art-figure{opacity:.66;mix-blend-mode:screen;}}
@media (prefers-reduced-motion:no-preference){.canvas-figure,.art-figure{animation:art-drift 16s ease-in-out infinite alternate;}}
@keyframes art-drift{from{transform:translateY(0) scale(1)}to{transform:translateY(-12px) scale(1.02)}}
@media (prefers-reduced-motion:reduce){.canvas-figure,.art-figure{animation:none;}}
`
