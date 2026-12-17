# 真实鸣算屋方案样本

| 文件 | 说明 |
| --- | --- |
| `MC-XXXX.json` | `GET https://wuwacalc.cn/api/schemes/{code}` 的原始响应（含 `payload.data`） |
| `manifest.json` | 已抓取方案清单（标题、摘要、成员） |

这些文件只作为人工核对 / 抽样调查用的上游原始数据；转换器不依赖其中任何样本，
也不再保存旧计算引擎生成的金标准。
