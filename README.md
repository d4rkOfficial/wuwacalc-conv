<div align="center">

<h1>鸣算屋转接器</h1>

<p><i>把鸣算屋 v1、v2 方案转换为椰果工具箱工程</i></p>

<p>
<img src="https://img.shields.io/badge/Deno-000000?logo=deno&logoColor=white" alt="Deno" />
<img src="https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white" alt="TypeScript" />
<img src="https://img.shields.io/badge/Cloudflare%20Workers-F38020?logo=cloudflare&logoColor=white" alt="Cloudflare Workers" />
<a href="https://wuwacalc-conv.200503.xyz"><img src="https://img.shields.io/badge/%E5%9C%A8%E7%BA%BF%E8%AE%BF%E9%97%AE-wuwacalc--conv-4c6ef5" alt="在线访问" /></a>
</p>

</div>

---

读取 [鸣算屋](https://wuwacalc.cn) 的公开方案与 v2 静态工程，转换为
[椰果工具箱](https://github.com/d4rkOfficial/wuwa-afyg-tool)
可导入的工程文件，并实现
[椰果工坊](https://github.com/d4rkOfficial/wuwa-afyg-share) 最小集接口。

### 访问

[转接器](https://wuwacalc-conv.200503.xyz) |
[椰果工具箱](https://wuwa-afyg-tool.200503.xyz) |
[椰果工坊](https://wuwa-afyg-share.200503.xyz)

## 功能

| 能力     | 内容                                                     |
| -------- | -------------------------------------------------------- |
| **v1**   | 列表、四阶段工程转换、配置档位与链阶对比、转换报告       |
| **v2**   | 列表、工程适配、无键位操作块排轴、伤害类型回填、转换报告 |
| **首页** | v1、v2 双广场，角色立绘叠底与主题色                      |

转换器只做格式转换、字段映射与 Buff 绑定，不内置伤害计算引擎。规则见
[docs/conversion.md](docs/conversion.md)。

## 端点

| 方法  | 路径                                | 说明          |
| ----- | ----------------------------------- | ------------- |
| `GET` | `/`                                 | v1、v2 双广场 |
| `GET` | `/api/public/projects`              | v1 列表       |
| `GET` | `/share/{code}/download`            | 下载 v1 工程  |
| `GET` | `/share/{code}`                     | v1 报告       |
| `GET` | `/api/v2/projects`                  | v2 列表       |
| `GET` | `/share/v2/{code}__{tier}/download` | 下载 v2 工程  |
| `GET` | `/share/v2/{code}__{tier}`          | v2 报告       |

## 开发

需要 Deno 2：

```sh
deno task dev
deno task test
deno task check
```

上游基址可用 `WUWACALC_API_BASE`、`WUWACALC_V2_BASE` 覆盖，默认均为
`https://wuwacalc.cn`。

## 声明

数据来自鸣算屋公开接口，仅供学习交流，请以鸣算屋原站为准。
