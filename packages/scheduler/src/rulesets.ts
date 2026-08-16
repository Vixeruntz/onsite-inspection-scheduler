import type { Project, Rule, RuleSet } from "@inspection/domain";
import { projectTenureYears } from "./rule-engine.js";
import { businessRuleByTechnicalId } from "./business-rules.js";

const rulesetId = "due-diligence-2026";

const rule = (input: Omit<Rule, "rulesetId" | "enabled">): Rule => {
  const businessRule = businessRuleByTechnicalId(input.id);
  return {
    ...input,
    businessTitle: businessRule?.businessTitle,
    businessCondition: businessRule?.businessCondition,
    businessOutcome: businessRule?.businessOutcome,
    businessOrderGroup: businessRule?.businessOrderGroup,
    evidenceRefs: businessRule?.evidenceRefs,
    technicalRuleId: input.id,
    tagRefs: businessRule?.tagRefs,
    impactType: businessRule?.impactType,
    assignmentPriority: businessRule?.assignmentPriority,
    rulesetId,
    enabled: true
  };
};

export const defaultRuleSet: RuleSet = {
  id: rulesetId,
  version: "1.0.0",
  effectiveAt: "2026-01-01",
  status: "published",
  createdBy: "system",
  createdAt: "2026-05-29T00:00:00.000Z",
  sourceNote: "授信后检查管理实施细则 + 2026 授信检查计划样表",
  rules: [
    rule({
      id: "IN-1",
      group: "in_scope",
      priority: 10,
      name: "低风险无敞口",
      when: { field: "exposureBalance", op: "<=", value: 0 },
      then: { inScope: false, reason: "计划时剩余风险敞口≤0" },
      source: "实施细则 §3 只针对一般风险业务"
    }),
    rule({
      id: "IN-2",
      group: "in_scope",
      priority: 20,
      name: "当年结清",
      when: { field: "isSettledThisYear", op: "=", value: true },
      then: { inScope: false, reason: "当年结清项目排除" },
      source: "实施细则 §3 免除条件"
    }),
    rule({
      id: "IN-3",
      group: "in_scope",
      priority: 30,
      name: "当年新增且期限≤1年",
      when: { field: "isNewWithin1y", op: "=", value: true },
      then: { inScope: false, reason: "当年新增且期限≤1年" },
      source: "实施细则 §3 免除条件"
    }),
    rule({
      id: "R1",
      group: "frequency",
      priority: 10,
      name: "风险预警项目",
      when: { field: "isWarning", op: "=", value: true },
      then: {
        onsite: { special: "manual_warning_plan", note: "按预警方案由部门确认是否安排" },
        offsite: { count: 0, period: "year" }
      },
      source: "实施细则 §3 现场检查(三)"
    }),
    rule({
      id: "R0",
      group: "frequency",
      priority: 8,
      name: "逾期项目",
      when: { field: "isOverdue", op: "=", value: true },
      then: {
        onsite: { count: 2, period: "year" },
        offsite: { count: 0, period: "year" }
      },
      source: "业务反馈 2026-06-29 逾期项目每年2次现场检查"
    }),
    rule({
      id: "R2",
      group: "frequency",
      priority: 20,
      name: "不良类客户",
      when: { field: "isNpl", op: "=", value: true },
      then: {
        onsite: { count: 2, period: "year" },
        offsite: { count: 0, period: "year" }
      },
      source: "实施细则 §3 现场检查(一)"
    }),
    rule({
      id: "R3",
      group: "frequency",
      priority: 30,
      name: "内部客户",
      when: { field: "customerType", op: "=", value: "internal" },
      then: {
        onsite: { special: "not_mandatory", note: "内部项目无强制检查要求，由部门确认是否安排" },
        offsite: { count: 0, period: "year" }
      },
      source: "业务反馈 2026-06-29 内部项目部门确认"
    }),
    rule({
      id: "R4",
      group: "frequency",
      priority: 40,
      name: "协同A客户",
      when: { field: "customerType", op: "=", value: "collab_a" },
      then: {
        onsite: { special: "not_mandatory", note: "协同A无强制检查要求，由部门确认是否安排" },
        offsite: { count: 0, period: "year" }
      },
      source: "业务反馈 2026-06-29 协同A部门确认"
    }),
    rule({
      id: "R5",
      group: "frequency",
      priority: 50,
      name: "能源环保≤3亿且满足豁免",
      // 细则第十三条（1）给的是**三组并列**条件，满足任意一组即可免除现场检查。
      // 公共前提：已并网 + 近三年还款正常（未发生单次逾期超过7天）。
      when: {
        all: [
          { field: "industry", op: "=", value: "energy" },
          { field: "exposureBalance", op: "<=", value: 300_000_000 },
          { field: "gridConnected", op: "=", value: true },
          { field: "repayClean3y", op: "=", value: true },
          {
            any: [
              // 1）项目存续期超过3年（翻单续做自第一次放款起算）
              { field: "tenureYears", op: ">", value: 3 },
              // 2）能够进行实时监控 且 进行账户监管
              {
                all: [
                  { field: "realtimeMonitored", op: "=", value: true },
                  { field: "accountMonitored", op: "=", value: true }
                ]
              },
              // 3）近6个月能提供电费结算单和发票 且 进行账户监管
              {
                all: [
                  { field: "powerBillEvidence6m", op: "=", value: true },
                  { field: "accountMonitored", op: "=", value: true }
                ]
              }
            ]
          }
        ]
      },
      then: {
        onsite: { count: 0, period: "year" },
        offsite: { count: 0, period: "year" }
      },
      source: "实施细则 §3 第十三条（1）1)2)3) 三组并列豁免条件；能源三项仅用于免现场判断"
    }),
    rule({
      id: "R7",
      group: "frequency",
      priority: 70,
      name: "医疗健康敞口>5000万",
      when: {
        all: [
          { field: "industry", op: "=", value: "healthcare" },
          { field: "exposureBalance", op: ">", value: 50_000_000 }
        ]
      },
      then: {
        onsite: { count: 1, period: "year" },
        offsite: { count: 0, period: "year" }
      },
      source: "业务反馈 2026-06-29 医疗健康分档"
    }),
    rule({
      id: "R6",
      group: "frequency",
      priority: 75,
      name: "医疗健康敞口≤5000万",
      when: {
        all: [
          { field: "industry", op: "=", value: "healthcare" },
          { field: "exposureBalance", op: "<=", value: 50_000_000 }
        ]
      },
      then: {
        onsite: { count: 0, period: "year" },
        offsite: { count: 0, period: "year" }
      },
      source: "业务反馈 2026-06-29 医疗健康分档"
    }),
    rule({
      id: "P5",
      group: "frequency",
      priority: 78,
      name: "集团存量数据待补齐",
      when: {
        all: [
          { field: "partyType", op: "=", value: "group" },
          { field: "industry", op: "!=", value: "energy" },
          { field: "industry", op: "!=", value: "healthcare" },
          { field: "customerType", op: "not_in", value: ["internal", "collab_a"] },
          { field: "groupMemberCount", op: "is_null" }
        ]
      },
      then: { gap: true, reason: "集团检查对象缺少 member_count（旗下我司存量客户数）" },
      source: "待业务确认 P5"
    }),
    rule({
      id: "R13",
      group: "frequency",
      priority: 80,
      name: "集团存量≤3且敞口>10亿",
      when: {
        all: [
          { field: "partyType", op: "=", value: "group" },
          { field: "groupMemberCount", op: "<=", value: 3 },
          { field: "exposureBalance", op: ">", value: 1_000_000_000 }
        ]
      },
      then: {
        onsite: { count: 2, period: "year" },
        offsite: { count: 0, period: "year" }
      },
      source: "业务反馈 2026-06-29 集团客户"
    }),
    rule({
      id: "R8",
      group: "frequency",
      priority: 82,
      name: "集团合并管理且存量>3",
      when: {
        all: [
          { field: "groupMemberCount", op: ">", value: 3 },
          { field: "partyType", op: "=", value: "group" }
        ]
      },
      then: {
        onsite: { count: 2, period: "year" },
        offsite: { count: 0, period: "year" }
      },
      source: "业务反馈 2026-06-29 集团客户"
    }),
    rule({
      id: "R9",
      group: "frequency",
      priority: 90,
      name: "集团合并管理且存量≤3",
      when: {
        all: [
          { field: "groupMemberCount", op: "<=", value: 3 },
          { field: "partyType", op: "=", value: "group" }
        ]
      },
      then: {
        onsite: { count: 1, period: "year" },
        offsite: { count: 0, period: "year" }
      },
      source: "业务反馈 2026-06-29 集团客户"
    }),
    rule({
      id: "R10",
      group: "frequency",
      priority: 100,
      name: "外部/协同B敞口>3亿",
      when: {
        all: [
          { field: "customerType", op: "in", value: ["external", "collab_b"] },
          { field: "exposureBalance", op: ">", value: 300_000_000 }
        ]
      },
      then: {
        onsite: { count: 2, period: "year" },
        offsite: { count: 1, period: "year" }
      },
      source: "业务反馈 2026-07-07 外部/协同B原则上每年一次非现场"
    }),
    rule({
      id: "R11",
      group: "frequency",
      priority: 110,
      name: "外部/协同B 1亿<敞口≤3亿",
      when: {
        all: [
          { field: "customerType", op: "in", value: ["external", "collab_b"] },
          { field: "exposureBalance", op: ">", value: 100_000_000 },
          { field: "exposureBalance", op: "<=", value: 300_000_000 }
        ]
      },
      then: {
        onsite: { count: 1, period: "year" },
        offsite: { count: 1, period: "year" }
      },
      source: "业务反馈 2026-07-07 外部/协同B原则上每年一次非现场"
    }),
    rule({
      id: "R12",
      group: "frequency",
      priority: 120,
      name: "外部/协同B 3000万<敞口≤1亿",
      when: {
        all: [
          { field: "customerType", op: "in", value: ["external", "collab_b"] },
          { field: "exposureBalance", op: ">", value: 30_000_000 },
          { field: "exposureBalance", op: "<=", value: 100_000_000 }
        ]
      },
      then: {
        onsite: { count: 1, period: "year" },
        offsite: { count: 1, period: "year" }
      },
      source: "业务反馈 2026-07-07 外部/协同B原则上每年一次非现场"
    }),
    rule({
      id: "R15",
      group: "frequency",
      priority: 130,
      name: "外部/协同B敞口≤3000万人工配置",
      when: {
        all: [
          { field: "customerType", op: "in", value: ["external", "collab_b"] },
          { field: "exposureBalance", op: "<=", value: 30_000_000 }
        ]
      },
      then: {
        onsite: { special: "asset_department_decides", note: "外部/协同B小额项目由用户自行配置检查次数" },
        offsite: { count: 0, period: "year" }
      },
      source: "业务反馈 2026-06-29 小额项目人工配置"
    }),
    rule({
      id: "P7",
      group: "frequency",
      priority: 5,
      name: "资产部酌情增减待覆写",
      when: { field: "manualFrequencyRequested", op: "=", value: true },
      then: {
        onsite: { special: "asset_department_decides", note: "资产部负责人酌情增减次数，由用户自行配置" },
        offsite: { count: 0, period: "year" }
      },
      source: "待业务确认 P7"
    }),

    // ---- 非现场轴 ----
    // 实施细则第十三条「全面检查 · 非现场检查」只按客户类型和风险分类判断，没有行业维度。
    // 这组规则只有 then.offsite 会被读取（见 evaluateFrequencyAxis），then.onsite 仅为类型占位。
    rule({
      id: "OFF-1",
      group: "frequency_offsite",
      priority: 10,
      name: "集团/担保人检查对象不做非现场",
      when: { field: "partyType", op: "in", value: ["group", "guarantor"] },
      then: {
        onsite: { count: 0, period: "year" },
        offsite: { count: 0, period: "year" }
      },
      source: "实操口径 2026 样表 42/42 零例外：非现场核查针对具体法人主体，集团/担保人由成员企业层面覆盖"
    }),
    rule({
      id: "OFF-2",
      group: "frequency_offsite",
      priority: 20,
      name: "不良类客户仅做现场检查",
      when: { field: "isNpl", op: "=", value: true },
      then: {
        onsite: { count: 0, period: "year" },
        offsite: { count: 0, period: "year" }
      },
      source: "实施细则 §3 第十三条 全面检查·非现场检查：不良类客户非现场已无法实质把握风险，仅做现场检查要求"
    }),
    rule({
      id: "OFF-3",
      group: "frequency_offsite",
      priority: 30,
      name: "内部客户非现场不强制",
      when: { field: "customerType", op: "=", value: "internal" },
      then: {
        onsite: { count: 0, period: "year" },
        offsite: { special: "not_mandatory", note: "内部客户不做非现场检查强制要求，由部门确认是否安排" }
      },
      source: "实施细则 §3 第十三条 全面检查·非现场检查：内部客户不做非现场检查强制要求"
    }),
    rule({
      id: "OFF-4",
      group: "frequency_offsite",
      priority: 40,
      name: "协同A非现场部门确认",
      when: { field: "customerType", op: "=", value: "collab_a" },
      then: {
        onsite: { count: 0, period: "year" },
        offsite: { special: "not_mandatory", note: "协同A非现场由部门确认是否安排" }
      },
      source: "业务反馈 2026-06-29 协同A改为人工确认（制度归入「其他类型客户」应为每年一次）"
    }),
    rule({
      id: "OFF-5",
      group: "frequency_offsite",
      priority: 50,
      name: "其他类型客户每年一次非现场",
      when: { field: "id", op: "not_null" },
      then: {
        onsite: { count: 0, period: "year" },
        offsite: { count: 1, period: "year" }
      },
      source: "实施细则 §3 第十三条 全面检查·非现场检查：其他类型客户每年进行一次非现场检查"
    })
  ]
};

/**
 * R5 能源豁免的判定字段与谓词，供规则引擎之外的界面和服务复用。
 *
 * 这段逻辑此前在 rulesets.ts（规则条件）、apps/api 的 workspace.service.ts（批量补录）
 * 和 apps/web 的 page.tsx（预览「预计命中 R5 免现场 N 个」）里各写了一份，三份的口径
 * 已经漂移。判定只留这一处，界面提示与实际排期结果必然一致。
 */
export const energyExemptionFields = [
  "gridConnected",
  "accountMonitored",
  "realtimeMonitored",
  "repayClean3y",
  "powerBillEvidence6m"
] as const;

export type EnergyExemptionField = (typeof energyExemptionFields)[number];

export const energyExemptionFieldLabels: Record<EnergyExemptionField, string> = {
  gridConnected: "并网情况",
  accountMonitored: "账户监管",
  realtimeMonitored: "实时监控",
  repayClean3y: "近三年还款正常",
  powerBillEvidence6m: "近6个月电费结算单和发票"
};

/** 敞口不超过 3 亿的能源环保项目才进入豁免判断射程。 */
export const isEnergyExemptionScope = (project: Project) =>
  project.industry === "energy" && project.exposureBalance <= 300_000_000;

/**
 * 是否满足细则第十三条（1）的三组并列条件之一。
 * 公共前提：已并网 + 近三年还款正常。
 */
export const satisfiesEnergyExemption = (project: Project, referenceYear = 2026) => {
  if (!isEnergyExemptionScope(project)) return false;
  if (project.gridConnected !== true || project.repayClean3y !== true) return false;
  const tenure = projectTenureYears(project, referenceYear);
  const groupOne = tenure !== null && tenure > 3;
  const groupTwo = project.realtimeMonitored === true && project.accountMonitored === true;
  const groupThree = project.powerBillEvidence6m === true && project.accountMonitored === true;
  return groupOne || groupTwo || groupThree;
};

/** 射程内但字段还没填全，无法判断能否豁免。 */
export const needsEnergyExemptionReview = (project: Project) =>
  isEnergyExemptionScope(project) &&
  !satisfiesEnergyExemption(project) &&
  energyExemptionFields.some((field) => project[field] === null || project[field] === undefined);

export const timeAndConflictRules = [
  { id: "H-0", severity: "hard", label: "现场/非现场均按 5 个工作日" },
  { id: "H-1", severity: "hard", label: "现场 2 次/年必须上下半年各 1 次" },
  { id: "H-2", severity: "hard", label: "同项目现场与非现场至少错开 28 天" },
  { id: "H-3", severity: "hard", label: "每两年 1 次距上次现场满 24 个月" },
  { id: "H-4", severity: "hard", label: "同一人现场整周不重叠" },
  { id: "H-5", severity: "hard", label: "现场整周不含中国法定节假日" },
  { id: "S-1", severity: "soft", label: "现场与非现场建议间隔 1 季度" },
  { id: "S-2", severity: "soft", label: "同一人相邻周现场扎堆" }
] as const;
