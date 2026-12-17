# 转换

转接器把鸣算屋方案转换为椰果工具箱工程文件（`{ version, exportedAt, project }`）。转换只做格式转换、字段映射、Buff
拆分与绑定，不包含伤害计算引擎。

| 文件                                 | 内容                                                    |
| ------------------------------------ | ------------------------------------------------------- |
| `src/convert-project/index.ts`       | v1 四阶段编排、默认配置档位选择、伤害类型兜底、信封组装 |
| `src/convert-project/team.ts`        | 队伍配置转换                                            |
| `src/convert-project/timeline.ts`    | 排轴、操作块、参考线、伤害条目派生                      |
| `src/convert-project/calculation.ts` | Buff 拆分、乘区映射、条件与绑定                         |
| `src/convert-project/config.ts`      | 声骸词条、敌怪与环境配置                                |
| `src/convert-project/tables.ts`      | 运行时名称表                                            |
| `src/convert-project/data/`          | 固定词表、乘区、效应层数表、面板来源、伤害类型          |
| `src/convert-v2-project.ts`          | v2 工程适配与排轴整理                                   |

## v1 流程

### 入口与配置档位

`convertWuwaCalcProjectParts` 读取
`detail.payload.data`，按顺序执行队伍、排轴、拉表、配置四阶段，`buildCoconutProjectFile`
组装工程信封。

| 项       | 行为                                                                                                                      |
| -------- | ------------------------------------------------------------------------------------------------------------------------- |
| 默认档位 | `summary.configVariants` 中查找全队 `0+1` 变体；找不到时使用 `payload` 主配置                                             |
| 档位改写 | 复制成员并改写 `resonanceUnlocked`、`weaponSelection.refinement`，不改输入对象                                            |
| 工程信息 | `id` 取参数、`detail.id`、`share_code`；`name` 取 `detail.title`、`meta.name`；`createdAt` 取 `approved_at`、`updated_at` |
| 链阶对比 | `summary.configVariants` 转换后至少 2 个点时写入 `project.comparison`                                                     |
| 工程版本 | `version` 为 `4`，工具箱导入时沿迁移链升级                                                                                |
| 体积     | 产物只写转换结果，不携带上游原始快照                                                                                      |

### 阶段一：队伍配置

落点：`project.team`、`lockedTeamKey`、`lockedTeamNames`、`conditionProfile`；`phases.team.data`
固定为 `null`。

| 目标字段           | 上游来源                                | 说明                                              |
| ------------------ | --------------------------------------- | ------------------------------------------------- |
| `character`        | `members[i].name`                       | 队伍固定补足 3 个站位                             |
| `chain`            | `members[i].resonanceUnlocked`          |                                                   |
| `refinement`       | `members[i].weaponSelection.refinement` |                                                   |
| `weapon`           | `members[i].weaponSelection.id`         | 通过 `weapons.json` 查名称                        |
| `echoes[0]`        | `echoConfig.slots[mainSlotIndex]`       | 只写首位声骸；名称缺失时用 `echo-catalog.json` 补 |
| `triggerSets`      | `echoConfig.setLoadout[]`               | 按 `echo-sets.json` 的套装档位输出达到件数的条目  |
| `lockedTeamKey`    | 完整站位（角色与武器均存在）排序后拼接  |                                                   |
| `conditionProfile` | 队伍站位顺序的链与精炼                  |                                                   |

### 阶段二：排轴

落点：`phases.timeline`；同时派生伤害条目与逐条目的状态快照
`entryState`，供拉表阶段绑定。

#### 轮次与来源

| 项       | 规则                                                                                     |
| -------- | ---------------------------------------------------------------------------------------- |
| 启用轮次 | 任一成员 `cycleConfig.enabled` 为真时，按 `cycleConfig.rounds` 逐轮展开                  |
| 单轮数据 | 未启用轮次时读取顶层 `phases`、`rotationCatalog`、`globalBuffStacks`、`globalBuffActive` |
| 轮内目录 | 每轮使用该轮 `rotationCatalog`、`catalogStacks`、`specialSkills`                         |
| 时间坐标 | 上游像素按 `40px = 1 秒` 换算；轮次起始秒按前面轮次 `duration` 累加                      |
| 排序     | 成员内按轮内秒数排序；成员按站位顺序排列                                                 |

#### 直伤条目

| 项       | 规则                                                                                    |
| -------- | --------------------------------------------------------------------------------------- |
| 倍率     | 使用目录条目的 `multComponents` 段数求和；无分段时使用 `baseMult`                       |
| 固定伤害 | `fixedDamage` 为真时写纯数值倍率                                                        |
| 缩放属性 | `hp`、`def` 写入 `生命`、`防御` 后缀                                                    |
| 命中名   | 使用轴上的短名；装备声骸技能使用 `伤害1`                                                |
| 技能类型 | 优先使用 `character-skills.json` 的 `skillType`，缺失时按 `damageType` 与名称关键词推导 |
| 分裂命中 | `skill.split` 存在时逐 Hit 生成条目，各 Hit 持有独立状态                                |
| 多段技能 | 一个技能生成一条倍率命中，命中数写入 `hits`                                             |
| 追加倍率 | `multAdd` 另生成 `（额外）` 条目，倍率为占位值、命中数为 `1`，供 `extraRatio` 单独绑定  |

#### 特殊条目

`specialSkills.items[]` 按 `kind`、名称与 `baseMult`
转换为非直伤条目或系数直伤命中。

| 输入                                           | 输出                                                                                       |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `kind: effect`                                 | 非直伤条目，分类为 `效应`                                                                  |
| 通用效应名（空、`效应`、`${effectType}效应`）  | 规范名 `${effectType}效应`                                                                 |
| 具名效应                                       | 保留原名称                                                                                 |
| 效应倍率                                       | `baseMult / 100`；缺失时按 `data/effects.ts` 的层数表推导，电磁效应叠加爆发层              |
| 效应层数与段数                                 | `effectLayers`、`effectCount`                                                              |
| 效应属性                                       | 条目 `element`，缺失时按效应类型查表                                                       |
| 处决（`处决`、`谐度破坏`，倍率为 1600 或缺失） | 非直伤条目，分类 `处决`，名称 `谐度破坏`                                                   |
| 恒谐条目                                       | 非直伤条目，分类 `响应`，名称 `恒谐响应`                                                   |
| 具名处决、响应（含自定义倍率）                 | 系数直伤命中，倍率 `${baseMult}%偏谐系数`，保留名称与 `skillType`，`damageTypes` 为 `处决` |
| 无倍率的响应名                                 | 非直伤条目，分类 `响应`，名称按关键词落到 `震谐响应`、`骇破响应`                           |
| 其它 `kind: execution`                         | 系数直伤命中                                                                               |
| 未知条目                                       | 直伤命中，倍率取 `baseMult`                                                                |

爱弥斯 6 链聚爆模态下，聚爆效应的条目写入
`critRate: 80`、`critDmg: 275`，拉表阶段生成覆盖型双暴 Buff。

#### 特殊技能快照与状态

特殊技能条目携带逐项 `buffActive`、`buffStacks`；顶层与每轮
`specialSkills.characters` 保存特殊技能面板独立的角色快照。

| 数据                                            | 用途                                                                                                     |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| 成员 `phaseActive`、`defaultStacks`             | 特殊条目的基础开关与层数                                                                                 |
| 特殊角色 `globalBuffActive`、`globalBuffStacks` | 特殊技能专属 Buff 的开关与层数                                                                           |
| 条目 `buffActive`、`buffStacks`                 | `buffMode: custom` 时覆盖基础状态                                                                        |
| 特殊快照 `buffs[]`                              | 拉表阶段补入专属 Buff；带 `personalSourceId` 且功能字段与已有 Buff 相同的条目作为别名映射                |
| 特殊集谐 Buff                                   | 通过 `personalSourceId` 对应成员集谐 Buff；数值不同（如 6 链增强）时保留独立条目并使特殊条目使用快照版本 |

#### 操作块与参考线

排轴结果包含 `opBlocks`、`damageBlocks`、`refLines`。

| 项         | 规则                                                                         |
| ---------- | ---------------------------------------------------------------------------- |
| 操作块     | 位于角色轨，`key` 为空字符串，`desc` 为倍率名                                |
| 操作块位置 | `clamp(48 + seconds × 60, 48, 10848)`                                        |
| 操作块共享 | 同一技能的倍率、`（额外）`、分裂命中共用；处决与响应与前一条非效应非直伤共用 |
| 伤害块轨道 | 固定为末轨 `伤害绑定`（`trackIndex = 3`）                                    |
| 伤害块来源 | `sourceType: 'op'`，`sourceId` 指向操作块                                    |
| 记点参考线 | 每轮边界输出一条 `roundN`（标签 `+Ns`），秒数为累计轴长                      |
| 结束线     | id 固定 `right`，标签 `结束`，位置在所有操作块与前置参考线右侧并额外留白     |
| 参考线秒数 | `analysis.timings` 收录所有轮次线与结束线（`seconds > 0`）                   |
| 附件字段   | `roundIndex` 记录条目所在轮次                                                |

#### 伤害条目派生

| 条目类型 | id 形式                  |
| -------- | ------------------------ |
| 直伤     | `${blockId}-${skillType} |
| 非直伤   | `${blockId}-nd           |
| 响应     | `${blockId}-nd           |

`baseType` 由倍率字符串推导：无后缀为 `攻击`，`%生命`、`%防御` 取后缀，纯数值为
`固定`，`%偏谐系数` 为 `偏谐系数`。条目保存 `sourceTimelineBlockId`（操作块
id）、`skillNames`、`damageType`、`alsoAsEffect` 等字段。

### 阶段三：拉表

落点：`phases.calculation.data` 与 `project.buffs`。

#### Buff 收集

| 来源                               | 处理                                                                                             |
| ---------------------------------- | ------------------------------------------------------------------------------------------------ |
| `team.sharedBuffs.buffs`           | 队伍级 Buff，`scope` 为 `all`；`tm_` 成员副本的数值合并回共享条目                                |
| `members[].buffs`                  | 成员级 Buff；跳过共享 Buff 的 `tm_` 副本                                                         |
| `echo_main_buff_*`                 | 跳过原始条目，按 `echo-specimens.json` 重建主位声骸面板效果                                      |
| `specialSkills.characters[].buffs` | 补入成员与共享列表没有的专属 Buff；同 id 镜像与功能相同的别名映射到原 Buff                       |
| 角色面板来源                       | 由 `panel.ts` 收集成 Buff；跳过基础属性、声骸主副词条、武器副词条及 `char_def_harmony_break_amp` |

#### 乘区映射

| 上游类别或 zone                                   | 椰果 `zoneId`                                  | 条件                               |
| ------------------------------------------------- | ---------------------------------------------- | ---------------------------------- |
| `generalAttack`                                   | `atkPct`                                       |                                    |
| `generalDefPct`                                   | `defPct`                                       |                                    |
| `generalCritRate`、`critRateSet`                  | `critRate`                                     |                                    |
| `generalCritDmg`                                  | `critDmg`                                      |                                    |
| `generalBonus`                                    | `bonusDmg`                                     |                                    |
| `elementBonus`                                    | `bonusDmg`                                     | `elements`                         |
| `typeBonus`                                       | `bonusDmg`                                     | `damageTypes`                      |
| `generalDeep`                                     | `deepenDmg`                                    |                                    |
| `elementDeep`                                     | `deepenDmg`                                    | `elements`                         |
| `typeDeep`                                        | `deepenDmg`                                    | `damageTypes`                      |
| `generalVulnerability`、`typeVulnerability`       | `dmgTakenInc`                                  | 类型易伤带 `damageTypes`           |
| `convergence`                                     | `finalDmg`                                     | 独立乘区，按层数与谐度破坏增幅缩放 |
| `elementResReduce`、`typeResReduce`               | `resDown`                                      | 元素或类型条件                     |
| `generalDefense`、`elementDefense`、`typeDefense` | `defPen`；`defenseKind: 'ignore'` 为 `defDown` | 元素或类型条件                     |
| `multAdd`                                         | `extraRatio`                                   |                                    |
| `multBoost`                                       | `specialFinal1`                                |                                    |
| `multBoostExtra`                                  | `specialFinal2`                                |                                    |
| `offsetHarmonyEff`                                | `offTuneBuildupRate`                           |                                    |
| `harmonyBreakAmp`                                 | `tuneBreakBoost`                               |                                    |
| `energyRegenPct`                                  | `recharge`                                     |                                    |
| `extraVulnerability`                              | `finalDmg`                                     |                                    |
| `typeCritRate`、`typeCritDmg`                     | `critRate`、`critDmg`                          | `damageTypes`                      |

#### 拆条与绑定

| 项           | 规则                                                                                                           |
| ------------ | -------------------------------------------------------------------------------------------------------------- |
| 拆条         | 同乘区、同条件、同技能限定、同链阶门槛合并为一个变体                                                           |
| 层数         | 按轴上出现过的层数拆成多条，值取该层累计值                                                                     |
| 固定段       | 不按层拆，`minStacks` 作为绑定门槛                                                                             |
| 链阶条件     | 写入 `condition.chains`、`condition.refinements`；`rules` 为最新版工具箱条件格式                               |
| 作用范围     | 队伍级为 `all`，成员级为站位数组；扣除 `excludeSource` 与成员分配覆盖                                          |
| 归属门       | 根据 id、`personalSourceId`、武器与角色模板信息写参考本体、参考武器或参考共鸣链条件                            |
| 技能限定     | 按 `skillNames` 匹配条目名、显示名与 `skillNames`                                                              |
| 追加倍率     | 只绑定到携带匹配 `extraRatioKeys` 的 `（额外）` 条目                                                           |
| 效应条目     | 绑定缺少 `效应伤害` 条件的加深 Buff 时跳过；绑定仅含 `defDown` 的 Buff 时跳过                                  |
| 条件判定     | 按元素、伤害类型（全名）判定 Buff 是否对条目生效                                                               |
| 集谐最终伤害 | 按受益角色谐度破坏增幅生成独立 `finalDmg` Buff                                                                 |
| 效应覆盖     | 目标倍率与效应表差值写成 `extraRatio`；双暴覆盖写成 `override: true` 的 `critRate`、`critDmg` Buff             |
| 伤害类型     | 条目写入 `damageEntryDamageTypes`；命中侧按上游类型、名称与技能类型推导，仍为空时用 `workshopDamageTypes` 兜底 |

### 阶段四：词条与环境配置

落点：`phases.config`，`locked: false`。

| 目标                  | 规则                                                     |
| --------------------- | -------------------------------------------------------- |
| `enemy.type`          | 固定 `BOSS`                                              |
| `enemy.level`         | `team.monsterLevel`，缺省 `100`                          |
| `enemy.defense`       | `792 + 8 × level`                                        |
| `enemy.resistances`   | 所有元素取 `team.monsterRes`，缺省 `0`                   |
| `enemy.dmgReduction`  | 固定 `0`                                                 |
| `characters[].echoes` | 固定 5 槽；cost 缺省 `1`                                 |
| `mainStat`            | `main1`、`main1Element` 映射到椰果满级上限               |
| `secondMainStat`      | 4 cost 为攻击 150；3 cost 为攻击 100；1 cost 为生命 2280 |
| `substats`            | `subs[]` 按 id 与伤害类型映射，数值吸附到合法档位        |

## v2 适配

v2 工程 `project.json` 本身为椰果工程格式，`convertV2Project`
保留信封版本与工程数据，执行以下处理。

| 步骤         | 内容                                                                                                                                                      |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 深拷贝       | 复制工程后改写，避免污染上游缓存                                                                                                                          |
| 伤害类型回填 | 从拉表 `damageEntryDamageTypes` 按条目 id 取并集写入 `skillHits[].damageTypes`；缺失的类型用 seed `damageTypes` 与工坊 info 兜底                          |
| 排轴         | 伤害块按原来源与角色轨分组生成无键位操作块；`key: ''`，`desc` 为倍率名；参考线保留记点线，结束线统一为 `right` 并放在最右侧，同步 `analysis.timings` 引用 |
| 对比变体     | `comparison` 至少 2 个点时写入 `project.comparison`，并给武器 Buff 补 `refinement ≥ 1` 规则                                                               |
| 条件兼容     | 由 `buff.rules` 派生 `buff.condition`，保留 `rules`                                                                                                       |
| 统计         | 返回参考线、操作块、伤害块、伤害条目、Buff 数与带类型的命中数                                                                                             |

操作块分组键为 `${sourceType}:${sourceId}:${trackIndex}`；角色轨优先按
`skillHits[].character` 或 `nonDirectEntries[].character` 在 `project.team`
中查找，找不到时取 `0`。

## 名称表与缓存

| 数据         | 来源                    | 用途                                         |
| ------------ | ----------------------- | -------------------------------------------- |
| 武器         | `weapons.json`          | 武器名称与面板数值                           |
| 套装         | `echo-sets.json`        | 套装名称与生效档位                           |
| 声骸         | `echo-catalog.json`     | 声骸名称与 cost                              |
| 角色技能     | `character-skills.json` | 技能库 `skillType`、`damageType`、面板基础值 |
| 主位声骸效果 | `echo-specimens.json`   | `mainEffects` 面板效果                       |

名称表运行时拉取并缓存 6
小时；拉取失败返回空表，工程仍可完成转换。下载端对转换产物使用边缘缓存与已有副本兜底，缓存键绑定
Worker 自身 origin。
