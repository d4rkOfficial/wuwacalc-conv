<div align="center">

<h1>鸣算屋转接器</h1>

<p><i>把鸣算屋 v1、v2 方案转换为椰果工具箱工程</i></p>

<p>
<img src="https://img.shields.io/badge/Deno-000000?logo=deno&logoColor=white" alt="Deno" />
<img src="https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white" alt="TypeScript" />
<img src="https://img.shields.io/badge/Cloudflare%20Workers-F38020?logo=cloudflare&logoColor=white" alt="Cloudflare Workers" />
<a href="https://wuwacalc-conv.200503.xyz"><img src="https://img.shields.io/badge/%E5%9C%A8%E7%BA%BF%E8%AE%BF%E9%97%AE-200503.xyz-4c6ef5" alt="在线访问" /></a>
</p>

</div>

---

读取 [鸣算屋](https://wuwacalc.cn) 的公开方案列表、方案详情与 v2
静态工程，转换为 [椰果工具箱](https://github.com/d4rkOfficial/wuwa-afyg-tool)
可直接导入的工程文件，并实现
[椰果工坊](https://github.com/d4rkOfficial/wuwa-afyg-share) 的工坊最小集接口。

### 访问

[转接器](https://wuwacalc-conv.200503.xyz) |
[椰果工具箱](https://wuwa-afyg-tool.200503.xyz) |
[椰果工坊](https://wuwa-afyg-share.200503.xyz)

## 功能

| 能力        | 内容                                                                                        |
| ----------- | ------------------------------------------------------------------------------------------- |
| **v1 列表** | `GET /api/public/projects` 转发鸣算屋公开方案列表，输出工坊格式的分页、排序、搜索与角色预览 |
| **v1 下载** | 读取方案详情，按队伍配置、排轴、拉表、词条与环境四阶段转换，输出椰果工程文件                |
| **v1 配置** | 摘要存在全队 `0+1` 变体时按该档转换；多档链阶写入 `project.comparison`                      |
| **v1 报告** | 展示编队、伤害条目、Buff 绑定与乘区汇总                                                     |
| **v2 列表** | 读取 v2 目录并按 tier 展开成工坊列表卡片                                                    |
| **v2 下载** | 适配 v2 椰果工程：伤害块挂无键位操作块、参考线只留时长、伤害类型回填、补齐武器精炼规则      |
| **v2 报告** | 展示适配后的 Buff、参考线与操作块统计                                                       |
| **首页**    | 服务端渲染 v1、v2 双广场，卡片立绘叠底与角色主题色由运行时取色                              |

转换规则见 [docs/conversion.md](docs/conversion.md)。转换器只负责格式转换、Buff
绑定与字段映射，不内置伤害计算引擎。

## 端点

| 方法  | 路径                                | 说明                                             |
| ----- | ----------------------------------- | ------------------------------------------------ |
| `GET` | `/`                                 | v1、v2 双广场展示页                              |
| `GET` | `/api/public/projects`              | v1 工坊列表，支持 `page`、`perPage`、`sort`、`q` |
| `GET` | `/share/{code}/download`            | 下载 v1 转换后的椰果工程                         |
| `GET` | `/share/{code}`                     | v1 转换报告                                      |
| `GET` | `/api/v2/projects`                  | v2 工坊列表，支持 `page`、`perPage`、`q`         |
| `GET` | `/share/v2/{code}__{tier}/download` | 下载 v2 适配后的椰果工程                         |
| `GET` | `/share/v2/{code}__{tier}`          | v2 转换报告                                      |

`code` 为鸣算屋分享码，例如 `MC-J2UPE8`。列表、下载与报告共用 `report-view.ts`
的卡片设计，报告页不含下载链接与浏览器重算。

## 文档

| 文档                                     | 内容                                           |
| ---------------------------------------- | ---------------------------------------------- |
| [docs/conversion.md](docs/conversion.md) | v1 四阶段转换、v2 工程适配、排轴结构与拉表绑定 |

## 开发

需要 Deno 2：

```sh
deno task dev      # 本地 wrangler dev
deno task test     # 单元测试
deno task check    # 类型检查
deno fmt src docs README.md
deno lint src
```

| 环境变量            | 默认                  | 说明           |
| ------------------- | --------------------- | -------------- |
| `WUWACALC_API_BASE` | `https://wuwacalc.cn` | 鸣算屋 v1 基址 |
| `WUWACALC_V2_BASE`  | `https://wuwacalc.cn` | 鸣算屋 v2 基址 |

名称表与角色立绘映射由脚本生成：

```sh
deno run -A scripts/build-portrait-art.ts
```

## 声明

数据来自鸣算屋公开接口，仅供学习交流，请以鸣算屋原站为准。鸣算屋的站点与数据版权归其作者所有。
