# 第五部分　收尾

## 15. 待确认事项清单

已解决的关键决策已落入正文（计划单元=项目、决策日志 B-2、规则 DSL 双视图、时间留空+日级校验等）。以下为仍需推进的开放项：

<lark-table column-widths="60,300,250,120" header-row="true">
<lark-tr>
<lark-td>

**编号**

</lark-td>
<lark-td>

**待确认事项**

</lark-td>
<lark-td>

**影响**

</lark-td>
<lark-td>

**责任方**

</lark-td>
</lark-tr>
<lark-tr>
<lark-td>

O-1

</lark-td>
<lark-td>

§8.3 待补充频次规则 P1–P7 的具体次数口径

</lark-td>
<lark-td>

命中这些情形的项目会被阻断发布，必须明确

</lark-td>
<lark-td>

业务方

</lark-td>
</lark-tr>
<lark-tr>
<lark-td>

O-2

</lark-td>
<lark-td>

业务系统能否导出"上次现场检查完成日期"、何时导入

</lark-td>
<lark-td>

H-3（每两年间隔 24 个月）首期准确性

</lark-td>
<lark-td>

业务方 + 研发

</lark-td>
</lark-tr>
<lark-tr>
<lark-td>

O-3

</lark-td>
<lark-td>

能源环保豁免三条件所需字段（并网/账户监管/近3年还款）主数据是否齐全

</lark-td>
<lark-td>

R5 能否自动判定，否则需人工标注

</lark-td>
<lark-td>

风控 + 资产部

</lark-td>
</lark-tr>
<lark-tr>
<lark-td>

O-4

</lark-td>
<lark-td>

半年度计划"减半"的取整规则（如年 1 次减半如何处理）

</lark-td>
<lark-td>

7.31 下半年计划次数计算

</lark-td>
<lark-td>

业务方

</lark-td>
</lark-tr>
<lark-tr>
<lark-td>

O-5

</lark-td>
<lark-td>

7 月起第 7 名资产经理到位后的分工规则

</lark-td>
<lark-td>

人员分派 A-2 专项标签

</lark-td>
<lark-td>

业务方

</lark-td>
</lark-tr>
<lark-tr>
<lark-td>

O-6

</lark-td>
<lark-td>

"资产部负责人酌情增减次数"是否统一走人工覆写流程

</lark-td>
<lark-td>

P7 / 覆写日志设计

</lark-td>
<lark-td>

业务方

</lark-td>
</lark-tr>
<lark-tr>
<lark-td>

O-7

</lark-td>
<lark-td>

✅ 已确认：所有项目现场统一按整周 5 天

</lark-td>
<lark-td>

时间生成与负荷测算

</lark-td>
<lark-td>

已确认

</lark-td>
</lark-tr>
<lark-tr>
<lark-td>

O-8

</lark-td>
<lark-td>

✅ 已确认：非现场也按固定 5 个工作日

</lark-td>
<lark-td>

时间生成（非现场）

</lark-td>
<lark-td>

已确认

</lark-td>
</lark-tr>
<lark-tr>
<lark-td>

O-9

</lark-td>
<lark-td>

✅ 已确认：采用中国法定节假日（含调休）

</lark-td>
<lark-td>

H-5 落地

</lark-td>
<lark-td>

已确认

</lark-td>
</lark-tr>
<lark-tr>
<lark-td>

O-10

</lark-td>
<lark-td>

非现场的 5 天是"独占人力"还是"完成窗口"（本设计暂按非独占完成窗口建模）

</lark-td>
<lark-td>

产能测算与冲突模型

</lark-td>
<lark-td>

业务方

</lark-td>
</lark-tr>
</lark-table>

---

## 16. 附录

### 附录 A：《实施细则》频次规则 → 系统规则对照

| 实施细则原文（摘） | 系统规则 |
|------|------|
| 风险分类为不良类客户，现场按需进行，年度不少于 2 次 | R2 |
| 内部客户不做非现场强制要求，重点监控股权、控制权变化 | R3 |
| 协同 A 类客户，现场检查不做要求 | R4 |
| 能源环保项目敞口≤3亿且满足并网/监管/还款条件，可免现场 | R5 |
| 能源环保敞口>3亿，每年 1 次现场 | R6 |
| 公立医院初始敞口>6000万，1 次（项目中期） | R7 |
| 集团客户（担保人/母公司）旗下存量>3 则每年 2 次、≤3 则每年 1 次 | R8 / R9 |
| 外部及协同 B 类：敞口>3亿每半年1次、1-3亿每年1次、3000万-1亿每两年1次、≤3000万资产部定 | R10 / R11 / R12 / P1 |
| 其他类型客户每年进行一次非现场检查 | 各行非现场列 |
| 当年结清、当年新增且期限≤1年、无风险敞口 → 免检 | IN-1 / IN-2 / IN-3 |
| 非现场需与现场检查时间错开 | H-2 |

### 附录 B：样表字段 → 系统 schema 映射

| 样表列 | 系统字段 | 用于 |
|------|------|------|
| 商业伙伴名称 | project.name（脱敏→编号） | 标识 |
| 类型 | project.party_type | 聚合 |
| 所属集团 | project.group（脱敏→编号） | R8/R9 集团判定 |
| 现场维护人 / 非现场维护人 | person 分派 | A-3 |
| 业务部门 | project.dept | 上海分公司特例 |
| 五级分类 | project.risk_grade | R2 |
| 医院类型 | project.hospital_type | R7 |
| 业务类型（回租/直租/保理） | project.biz_type | A-2 专项、P4 |
| 初始风险敞口 / 计划时剩余风险敞口 | project.exposure_init / exposure_balance | R5–R12 分档 |
| 客户类型（内部/协同A/协同B/外部） | project.customer_type | R3–R6、R10–R12 |
| 行业 | project.industry | R5/R6 |
| 是否连入监控 | project.realtime_monitored | R5 豁免 |
| 最早授信开始日 / 最晚授信结束日 / 期限过半时 | project.* dates | IN-3、R7 中期 |
| 现场检查次数 / 非现场检查次数 | （引擎产出，用作回归基线） | 测试校验 |

### 附录 C：规则集 YAML 完整示例（节选）

```yaml
ruleset:
  id: due-diligence-2026
  version: "1.0"
  effective_at: 2026-01-01
  groups:
    - id: in_scope
      strategy: all-match-exclude
      rules:
        - id: IN-1
          when: { field: exposure_balance, op: "<=", value: 0 }
          then: { in_scope: false, reason: "低风险无敞口" }
          source: "§3 只针对一般风险业务"
        - id: IN-3
          when:
            all:
              - { field: is_new_this_year, op: "=", value: true }
              - { field: term_months, op: "<=", value: 12 }
          then: { in_scope: false, reason: "当年新增且期限≤1年" }
          source: "§3 免除条件"

    - id: frequency
      strategy: first-match
      rules:
        - id: R2
          when: { field: risk_grade, op: in, value: ["次级","可疑","损失"] }
          then:
            on_site:  { count: 2, period: year, note: "年度不少于2次" }
            off_site: { count: 0 }
          source: "§3 现场检查(一)"
        - id: R11
          when:
            all:
              - { field: customer_type, op: in, value: ["外部","协同B"] }
              - { field: exposure_balance, op: ">", value: 100000000 }
              - { field: exposure_balance, op: "<=", value: 300000000 }
          then:
            on_site:  { count: 1, period: year }
            off_site: { count: 1, period: year }
          source: "§3 敞口分档表"

    - id: time_constraints
      rules:
        - id: H-1
          type: hard
          rule: "现场2次/年 → 上半年1 + 下半年1"
        - id: H-2
          type: hard
          rule: "非现场与现场间隔 >= 1 month"
        - id: S-1
          type: soft
          rule: "非现场与现场间隔建议 >= 1 quarter"
```

<callout emoji="✅" background-color="light-green" border-color="green">
**下一步**：① 业务方回收 §15 待确认项（尤其 O-1、O-2）；② 用脱敏样表对附录 C 规则做回归测试，校准 §8.2 决策表；③ 进入原型与详细设计。
</callout>
