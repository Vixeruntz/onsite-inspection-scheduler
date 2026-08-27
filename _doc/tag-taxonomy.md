# 统一标签体系：对象值关系标签版

## 1. 核心结论

现场检查排期里的标签不能只做“分类”，还必须表达“关系”。项目、人员、规则三类模块应共用一套标签体系，但标签要分成两大类：

- 属性标签：描述对象自身是什么，例如外部客户、不良类、直租、能源环保。
- 关系标签：描述对象和另一个业务对象的关系，例如项目归属集团 G001、人员长期负责集团 G001。

排期的关键不是“项目标签和人员标签同名”，而是“项目需求侧标签”和“人员供给侧标签”围绕同一个对象值形成匹配。

```text
项目：归属集团 G001
人员：长期负责集团 G001
规则：大型/集团项目优先按长期归属分派
结果：命中 A-1，优先给长期负责 G001 的人员
```

因此，标签体系的主线应是：

```text
项目事实标签 + 项目关系标签
        ↓
规则读取属性、关系、数值阈值，判断入池与频次
        ↓
项目需求标签 与 人员关系/能力标签匹配负责人
        ↓
时间约束生成排期
        ↓
发布闸门汇总阻断、待人工和软提示
```

## 2. 标签语义模型

现有 `TagDefinition` 可以继续作为基础定义，但需要在业务语义上区分标签类型。

| 类型 | 作用 | 示例 | 来源 |
| --- | --- | --- | --- |
| 属性标签 | 描述对象自身分类或状态 | `customer.external`、`risk.npl`、`biz.direct_lease` | 字段绑定或系统派生 |
| 关系标签 | 描述对象和另一个业务对象的关系 | `project.group.G001`、`person.ownership.group.G001` | 主数据字段动态生成 |
| 需求标签 | 描述项目对人员的要求 | `project.requires.direct_specialist`、`project.requires.npl_specialist` | 规则派生 |
| 能力标签 | 描述人员可承接能力 | `person.specialist.direct_lease`、`person.specialist.npl` | 人员维护 |
| 规则标签 | 描述规则阶段、影响和口径状态 | `rule.step.frequency`、`rule.publish.blocks` | 规则维护 |
| 输出标签 | 描述排期或审计结果 | `schedule.manual_time_needed`、`schedule.unplaceable` | 排期生成 |

## 3. 关系标签规范

关系标签必须带对象类型和对象 ID，不能只写“长期归属人”“集团客户”这种泛化标签。

推荐编码：

```text
<subject>.<relation>.<objectType>.<objectId>
```

其中：

- `subject`：标签贴在哪类对象上，例如 `project`、`person`、`rule`。
- `relation`：关系类型，例如 `group`、`ownership`、`maintains`、`region`。
- `objectType`：被关联对象类型，例如 `group`、`project`、`person`、`org`。
- `objectId`：稳定业务 ID，例如 `G001`、`P001`、`asset-001`。

现有集团关系已按这个思路落地：

| 关系 | 项目侧标签 | 人员侧标签 | 事实字段 |
| --- | --- | --- | --- |
| 集团归属 | `project.group.G001`：归属集团：崖州湾集团 | `person.ownership.group.G001`：长期负责集团：崖州湾集团 | `Project.groupId`、`Person.longTermGroupIds` |

建议后续补齐：

| 关系 | 项目侧标签 | 人员侧标签 | 用途 |
| --- | --- | --- | --- |
| 项目长期归属 | `project.identity.P001` | `person.ownership.project.P001` | 指定项目长期负责人优先 |
| 项目维护人 | `project.maintainer.person.asset-001` | `person.identity.asset-001` | 样表维护人或历史维护人优先 |
| 业务部门 | `project.org.asset_management` | `person.org.asset_management` | 部门归属或自检边界 |
| 区域/基地 | `project.region.hainan` | `person.region.shenzhen` | 后续考虑差旅和地域优先 |
| 人员池 | `run.pool.asset7` | `person.pool.asset7` | 当前排期场景过滤候选人 |

治理原则：

- 关系标签应由主数据动态生成，不建议人工直接创建。
- 匹配必须用对象 ID，不用展示名；展示名只用于 UI。
- 项目侧和人员侧可以名称不同，但 `objectType + objectId` 必须一致。
- 关系标签只做展示、筛选、规则地图和审计解释；计算仍以主数据字段为事实来源。

## 4. 项目标签体系

项目视图应展示基础字段和标签，标签分四层。

### 4.1 项目属性标签

| 分类 | 标签 | 用途 |
| --- | --- | --- |
| 客户类型 | `customer.external`、`customer.collab_b`、`customer.collab_a`、`customer.internal` | 决定客户类型规则路径 |
| 风险状态 | `risk.normal`、`risk.watch`、`risk.substandard`、`risk.doubtful`、`risk.loss`、`risk.npl` | 不良类优先判断 |
| 行业专项 | `industry.energy`、`industry.healthcare`、`industry.public_services`、`industry.other` | 能源、医院等专项口径 |
| 医院类型 | `hospital.public`、`hospital.private` | 公立/民营医院规则 |
| 业务类型 | `biz.leaseback`、`biz.direct_lease`、`biz.factoring` | 直租、保理等规则 |
| 检查对象 | `party.lessee`、`party.group`、`party.guarantor` | 承租人、集团、担保人/母公司 |
| 特殊状态 | `flag.warning`、`flag.settled_this_year`、`flag.new_within_1y` | 预警、免检、待人工 |
| 能源条件 | `energy.grid_connected`、`energy.account_monitored`、`energy.realtime_monitored`、`energy.repay_clean_3y` | 能源豁免判断 |

### 4.2 项目关系标签

| 分类 | 标签 | 用途 |
| --- | --- | --- |
| 归属集团 | `project.group.<groupId>` | 与人员长期负责集团匹配 |
| 项目身份 | `project.identity.<projectId>` | 与人员长期负责项目匹配 |
| 历史维护人 | `project.maintainer.person.<personId>` | 与人员身份匹配，沿用维护人 |
| 业务部门 | `project.org.<orgId>` | 部门自检或责任边界 |

### 4.3 项目派生标签

| 分类 | 标签 | 用途 |
| --- | --- | --- |
| 剩余敞口分档 | `exposure.balance.gt_300m`、`exposure.balance.100m_300m`、`exposure.balance.30m_100m`、`exposure.balance.le_30m` | 外部/协同B频次规则 |
| 初始敞口分档 | `exposure.init.gt_60m`、`exposure.init.le_60m` | 公立医院规则 |
| 集团存量分档 | `group.member.gt_3`、`group.member.2_3`、`group.member.unknown` | 集团合并管理规则 |
| 检查需求 | `project.requires.direct_specialist`、`project.requires.npl_specialist` | 人员专项匹配 |
| 时间锚点 | `schedule.anchor.term_half`、`schedule.anchor.credit_anniversary` | 现场排期时间 |

### 4.4 项目待补/审计标签

| 标签 | 用途 |
| --- | --- |
| `rule.asset_department_decides` | 资产部待定口径 |
| `schedule.manual_time_needed` | 时间需要人工确认 |
| `schedule.unplaceable` | 当前自动排期无法落位 |

## 5. 人员标签体系

人员视图应展示基础字段和标签，标签分三层。

### 5.1 人员属性标签

| 分类 | 标签 | 用途 |
| --- | --- | --- |
| 人员池 | `person.pool.sample`、`person.pool.asset5`、`person.pool.asset7`、`person.pool.all26` | 当前排期候选集合 |
| 状态 | `person.status.active`、`person.status.inactive` | 是否可参与排期 |
| 地域 | `person.region.<regionId>` | 后续差旅/区域优先 |
| 部门 | `person.org.<orgId>` | 责任边界和部门视图 |

### 5.2 人员能力标签

| 标签 | 对应项目需求 |
| --- | --- |
| `person.specialist.direct_lease` | `biz.direct_lease` 或 `project.requires.direct_specialist` |
| `person.specialist.npl` | `risk.npl` 或 `project.requires.npl_specialist` |
| `person.experience.energy` | `industry.energy` |
| `person.experience.healthcare` | `industry.healthcare`、`hospital.public/private` |
| `person.experience.group` | `party.group`、`project.group.<groupId>` |

### 5.3 人员关系标签

| 分类 | 标签 | 对应项目标签 |
| --- | --- | --- |
| 长期负责集团 | `person.ownership.group.<groupId>` | `project.group.<groupId>` |
| 长期负责项目 | `person.ownership.project.<projectId>` | `project.identity.<projectId>` |
| 人员身份 | `person.identity.<personId>` | `project.maintainer.person.<personId>` |
| 部门归属 | `person.org.<orgId>` | `project.org.<orgId>` |

## 6. 规则标签体系

规则标签用于解释“哪些标签触发了什么规则”，而不是替代规则条件。

| 分类 | 标签 | 用途 |
| --- | --- | --- |
| 规则阶段 | `rule.step.scope`、`rule.step.frequency`、`rule.step.assignee`、`rule.step.time`、`rule.step.validation` | 规则地图和审计归因 |
| 发布影响 | `rule.publish.can_publish`、`rule.publish.manual_needed`、`rule.publish.blocks` | 发布闸门 |
| 输出类型 | `rule.outcome.excluded`、`rule.outcome.covered`、`rule.outcome.manual`、`rule.outcome.rule_gap` | 解释结果 |
| 适用对象 | 规则引用项目/人员属性标签和关系标签 | 说明规则命中范围 |
| 待补口径 | `rule.asset_department_decides` | 阻断发布和一键建议 |

规则维护时建议展示：

- 规则关联的项目属性标签。
- 规则关联的项目关系标签。
- 规则关联的人员能力/关系标签。
- 规则输出：频次、人工、阻断、免检。
- 发布影响：可发布、待人工提示、阻断发布。

## 7. 排期匹配优先级

人员分派应按“强关系优先，能力其次，普通分派最后”。

| 优先级 | 匹配逻辑 | 示例 |
| --- | --- | --- |
| A-0 | 特殊责任主体 | 上海分公司自检，不进入资产部人员池 |
| A-1 | 对象值关系匹配 | `project.group.G001` 匹配 `person.ownership.group.G001` |
| A-1 | 项目级长期归属 | `project.identity.P001` 匹配 `person.ownership.project.P001` |
| A-2 | 项目需求与人员能力匹配 | 直租项目匹配直租专员，不良项目匹配问题项目专员 |
| A-3 | 历史维护人/样表维护人 | 项目维护人匹配人员身份 |
| A-4 | 当前人员池内负荷均衡 | `person.pool.asset7` 内按现场周负荷分配 |

大型集团项目应走这条路径：

```text
项目含 project.group.G001
  → 频次阶段读取 groupMemberCount，命中 R8/R9/P5
  → 人员阶段先查 person.ownership.group.G001
  → 找到长期负责人则直接命中 A-1
  → 找不到才进入 A-2/A-3/A-4
```

## 8. 数据准备要求

项目准备必须维护：

- 基础属性字段：客户类型、风险分类、行业、业务类型、检查对象、敞口、日期、能源条件。
- 关系字段：`groupId/groupName`、项目 ID、维护人 ID、业务部门 ID。
- 派生字段：集团存量客户数、敞口分档、免检状态、待补状态。

人员准备必须维护：

- 基础属性字段：姓名、部门、城市、是否有效、生效日期。
- 人员池字段：参与哪些排期场景。
- 能力字段：直租、不良、行业专项经验。
- 关系字段：长期负责集团 ID、长期负责项目 ID、人员身份 ID。

规则准备必须维护：

- 适用标签：项目属性、项目关系、人员能力、人员关系。
- 数值阈值：敞口、存量客户数、时间间隔。
- 输出动作：免检、频次、人工确认、阻断发布。
- 制度依据和口径状态。

## 9. 当前实现与下一步

当前已实现：

- `project.group.<groupId>`：从项目 `groupId/groupName` 动态生成。
- `person.ownership.group.<groupId>`：从人员 `longTermGroupIds` 动态生成。
- `A-1 长期归属人`：按项目 `groupId` 与人员 `longTermGroupIds` 优先匹配。
- 项目/人员页面优先展示归属关系标签。

下一步建议：

1. 补 `project.identity.<projectId>` 与 `person.ownership.project.<projectId>`。
2. 将维护人从姓名字段升级为人员 ID，生成 `project.maintainer.person.<personId>`。
3. 补敞口分档、集团存量分档等派生标签。
4. 规则维护页改成“标签条件 + 数值条件 + 输出动作”的结构。
5. 排期视图增加关系标签筛选，例如按集团、长期负责人、人员池、专项能力筛选。

