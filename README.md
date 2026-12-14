# WuwaCalc-Conv · 椰果工坊 · 鸣算屋转接器

把 [鸣算屋 v1](https://wuwacalc.cn) 与 [鸣算屋 v2](https://wuwacalc.cn/v2) 的方案数据翻译成**椰果工坊 / 椰果工具箱**认得的格式，让最新版工具箱能直接浏览、导入两个版本的工程。

- **v1 列表接口**：`/api/public/projects` 转发到鸣算屋
  `/api/public-schemes`，响应体按工坊「工程广场」的字段口径转换。
- **v1 下载接口**：`/share/{code}/download`
  取 v1 方案详情，把**队伍配置、排轴、拉表、词条/环境配置**四个阶段分别转换后合成椰果工程文件（`{ version, exportedAt, project }`），当附件下载。产物保持 `version=4`，由最新版工具箱导入时自动迁移到 v11。
  伤害类型同时写进排轴的 `skillHits[].damageTypes` 与旧拉表的 `damageEntryDamageTypes`：v11 导入时会丢弃旧表，只写旧表会让整轴归「其它类型伤害」。取值顺序是上游 `damageType` → 命中名 / 技能类型推导 → 工坊 info（`/api/game/info/character`，仅在前两步都推不出时才请求）。
  鸣算屋设了多档链阶（`summary.configVariants`）时，各档的链/精链写成工具箱的 `project.comparison`，导入后「链/阶对比」直接带上这些变体（至少 2 档才写）。
- **v2 列表接口**：`/api/v2/projects`
  读 v2 官方目录 `/v2/api/library/catalog.json`，把每个 tier 展开成一张卡。
- **v2 下载接口**：`/share/v2/{code}__{tier}/download`
  取 v2 官方工程（`project.json`，本身即椰果 v7 格式）与 seed，保持信封版本，排轴全部保留参考线（不生成操作块）；官方工程只把伤害类型写在旧拉表里，下载时按条目 id 回填到 `skillHits[].damageTypes`（seed 兜底），拿不到类型的命中先按鸣算屋数据推导、仍推不出才查工坊 info，否则导入 v11 后同样归「其它」。
  目录里同一方案有多档 tier 时，各档的链/精炼写成 `project.comparison`；官方工程的武器 buff 没有阶规则（工具箱会因此禁用对比入口），转换时补一条恒成立的 `精炼 ≥ 1` 规则，数值不变。
- **主页**：`GET /`
  服务端渲染的双广场展示页：上半 `v1 鸣算屋`、下半 `v2 鸣算屋`，作者标注为 `v1@作者` / `v2@作者`，无前端框架、无使用方法截图。
  从 [wuwa-afyg-share](https://wuwa-afyg-share.200503.xyz) 拉取的角色立绘**叠底到整页背景**：左下 v1 一号位主 C、右下 v2 一号位主 C，大标题与按钮渐变取这两个角色的主题色；每张卡片的装饰色取该队伍全队渐变（一号位主色、其余辅色）。
  所有主色都由前端 canvas 在运行时从立绘像素聚类算出（不写死，立绘更新后配色自动跟随），结果缓存在 localStorage。
- **报告页**：`/share/{code}` 与 `/share/v2/{code}__{tier}` 共用 `report-view.ts` 的同一套设计，**两边完全一致**：报告头 + 三张卡片（编队详情 / 鸣潮屋和椰果工具箱对比 / 作者备注），三卡角色立绘按左 / 右 / 左叠底、文字贴对侧（作者备注卡叠底三号位角色），配色随角色取色，无下载链接、无衬线、无浏览器重算。

## 使用方法

在椰果工具箱主页点击 **设置 - 连接配置**，在 **工坊 / 分享源** 输入
`https://wuwacalc-conv.200503.xyz` 新建配置，然后切换到新建的配置。
此时「从工坊导入」便会展示鸣算屋的方案列表并可供下载。

## 端点

| 方法  | 路径                                  | 说明                                                                  |
| ----- | ------------------------------------- | --------------------------------------------------------------------- |
| `GET` | `/api/public/projects`                | v1 工坊列表口径：`page` / `perPage` / `sort` / `q`                     |
| `GET` | `/share/{code}/download`              | 下载 v1 转换后的椰果工程文件                                          |
| `GET` | `/share/{code}`                       | v1 人类可读的转换报告（HTML，报告头 + 编队详情 / 对比 / 作者备注三卡片） |
| `GET` | `/api/v2/projects`                    | v2 工坊列表口径：`page` / `perPage` / `q`                              |
| `GET` | `/share/v2/{code}__{tier}/download`   | 下载 v2 适配后的椰果工程（排轴全部参考线）                             |
| `GET` | `/share/v2/{code}__{tier}`            | v2 转换验收报告：服务端椰果引擎实算总伤 vs 官方目录 total（HTML）     |

两个报告页共用同一个渲染器（`src/report-view.ts`），视觉与结构完全一致：

- **报告头**：双方共通的 kicker / 标题 / 元信息，标题与短线取角色主题色渐变；
- **编队详情卡片**：队伍成员、武器、链阶 / 精炼 / 套装；
- **对比卡片**：总伤结论 + 转换结果三项（Buff 实例 / 参考线 / 操作块）；
- **作者备注卡片**：原方案作者写的备注（v1 `description` / v2 目录 `scheme.description`），保留换行；没写备注时显示「作者很懒，没写备注。」；
- 三卡片的角色立绘按左 / 右 / 左叠底（作者备注卡固定取三号位角色）、正文贴对侧，颜色由各自立绘运行时取色。

页面不含下载链接，也不在浏览器里做在线重算；总伤一致性由服务端引擎实算（v2）与差分测试（v1）保证。

URL 里的 `code` 是鸣算屋分享码（例如 `MC-J2UPE8`）。

示例：

```text
https://wuwacalc-conv.200503.xyz/share/MC-J2UPE8
```

## 开发

```sh
deno task dev     # 本地起 wrangler dev
deno task test    # 单元测试 + 转换差分验收
deno task test:parity  # 只跑真实工程差分（4 个 gate + 6 个诊断）
deno fmt src && deno lint src && deno check src/
```

上游基址可用 `WUWACALC_API_BASE`（v1，默认 `https://wuwacalc.cn`）与
`WUWACALC_V2_BASE`（v2，默认 `https://wuwacalc.cn`）覆盖。

角色立绘 / 头像映射由脚本从 wuwa-afyg-share 生成（源数据变了重跑即可，主色无需维护）：

```sh
deno run -A scripts/build-portrait-art.ts   # 重新生成 src/portrait-data.ts
```

UI 端到端验收用项目内的 Playwright 脚本（需先起 `deno task dev -- --port 8899`）：

```sh
BASE=http://127.0.0.1:8899 OUT=./screenshots python3 scripts/verify-ui.py
```

它校验双广场、作者标注、无使用方法截图、首页全屏立绘与运行时取色、两个报告页设计完全一致（三卡片左 / 右 / 左、无下载链接、无衬线、取色生效），以及 v2 总伤逐位一致，并逐页截图。

## 文档

v1 字段级映射规则（乘区对照、`ratio` 与伤害条目 id、轮次与参考线、叠层拆条）见
[`docs/convert-phase-mapping.md`](docs/convert-phase-mapping.md)。

v2 与 v1 的工程结构不同：v2 官方 `project.json` 本身就是椰果格式（`version=7`），
因此无需重跑四阶段转换，只做信封适配 + 伤害类型回填。v2 的时间线**全部保留参考线**：
官方工程里即使带了操作块也会清空，原 `op` 块按 `pos` 回绑同位置参考线（无同位置则取最近）。
伤害条目 id 由「块 id + 技能类型 + 命中名 + 基础类型」派生，与来源类型无关，
因此回绑不改变总伤与 Buff 绑定。验收报告页（`/share/v2/...`）会在服务端
用椰果引擎实算总伤并与官方目录 `total` 逐位对比。

**计算引擎与差分验收**见 [`engines/README.md`](engines/README.md)：

- `engines/wuwacalc/`：鸣算屋线上前端快照 + jsdom 跑法，导出逐技能乘区金标准；
- `engines/coconut/`：椰果工具箱 `compute.ts` 等原样抽取，喂转换后的工程；
- `fixtures/wuwacalc/`：多份真实方案 + 金标准；
- `src/convert-project/parity_test.ts`：总伤 / 逐条目 / 逐乘区 TDD；
- `src/convert-project/data/`：固定词表 / 乘区对照 /
  面板来源；转换核心不再内联这些魔法字符串。

## 说明

- 数据来自鸣算屋公开接口，仅供学习交流；转换结果可能有偏差，请以鸣算屋原站为准。
- 详情接口单条可达 MB 级、实测 27~66s 才返回，因此下载侧做了边缘缓存 +
  快速失败重试 + 旧副本兜底。
