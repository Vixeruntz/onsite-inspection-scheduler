import type { AssigneePoolMode, Person, Project } from "@inspection/domain";
import {
  energyExemptionFieldLabels,
  energyExemptionFields,
  isEnergyExemptionScope,
  needsEnergyExemptionReview,
  type EnergyExemptionField
} from "@inspection/scheduler";
import type { PersonSchedulingStatus, ProjectSchedulingStatus } from "./routing.js";
import { personResponsibilityLabels, poolListLabel } from "./labels.js";

/**
 * 项目与人员的「就绪度」判断。
 *
 * 纯逻辑，不含 React —— 决定一个项目/人员能不能进入排期、还缺哪些字段、
 * 缺的字段各自为什么重要。界面只负责把结果画出来。
 */

export const projectIsExempted = (project: Project) =>
  project.exposureBalance <= 0 || project.isSettledThisYear || (project.isNewWithin1y && !project.companySpecialRequirement);

export const projectNeedsRuleDecision = (_project: Project) => false;

export const stockCountAffectsFrequency = (project: Project) =>
  project.partyType === "group" &&
  !projectIsExempted(project) &&
  !project.isWarning &&
  !project.isNpl &&
  project.customerType !== "internal" &&
  project.customerType !== "collab_a" &&
  project.industry !== "energy" &&
  project.industry !== "healthcare";

export const projectFrequencyBasis = (project: Project) => {
  if (projectIsExempted(project)) return "免检/不入池";
  if (project.isOverdue) return "逾期项目：年度2次现场";
  if (project.isNpl) return "不良类：年度不少于2次现场";
  if (project.isWarning) return "预警客户：部门确认是否检查";
  if (project.customerType === "internal") return "内部客户：部门确认是否检查";
  if (project.customerType === "collab_a") return "协同A：部门确认是否检查";
  if (project.industry === "energy") return "能源环保：满足条件免现场，否则继续分档";
  if (project.industry === "healthcare") return project.exposureBalance > 50_000_000 ? "医疗健康：>5000万安排1次现场" : "医疗健康：≤5000万不生成任务";
  if (project.partyType === "group") return "集团客户：按旗下存量客户数分档";
  if (project.customerType === "external" || project.customerType === "collab_b") return "外部/协同B敞口分档";
  return "普通全面检查";
};

export type ProjectFieldSection = "basic" | "scope" | "frequency" | "owner" | "schedule";
export const coreProjectFieldSections: ProjectFieldSection[] = ["basic", "scope", "frequency", "owner"];
export type ProjectFieldRequirement = {
  key: string;
  label: string;
  fieldNames: string[];
  reason: string;
  section: ProjectFieldSection;
  severity: "block" | "warn";
  actionLabel: string;
};

export const requirement = (
  key: string,
  label: string,
  section: ProjectFieldSection,
  fieldNames: string[],
  reason: string,
  actionLabel = `补充${label}`,
  severity: ProjectFieldRequirement["severity"] = "block"
): ProjectFieldRequirement => ({ key, label, section, fieldNames, reason, actionLabel, severity });

export const getProjectFieldRequirements = (project: Project): ProjectFieldRequirement[] => [
  !project.name ? requirement("name", "项目名称", "basic", ["name"], "项目名称用于识别检查对象、导入差异和后续排期任务。") : null,
  !project.dept ? requirement("dept", "业务部门", "basic", ["dept"], "业务部门用于定位项目来源和协同责任。") : null,
  !project.creditStart ? requirement("creditStart", "授信开始日", "scope", ["creditStart"], "授信开始日用于判断当年新增和项目期限。") : null,
  !project.creditEnd ? requirement("creditEnd", "授信结束日", "scope", ["creditEnd"], "授信结束日用于判断项目期限和是否满足免检条件。") : null,
  !project.primaryResponsibleDept ? requirement("primaryResponsibleDept", "主责部门", "owner", ["primaryResponsibleDept"], "主责部门用于确定检查责任主体。") : null,
  project.partyType === "group" && stockCountAffectsFrequency(project) && (project.memberCount === null || project.memberCount === undefined)
    ? requirement("memberCount", "集团旗下存量客户数", "frequency", ["memberCount"], "集团检查对象需要填写旗下我司存量客户数，用于判断集团客户现场检查次数。")
    : null,
  needsEnergyExemptionReview(project)
    ? requirement("energyExemption", "豁免判断待补", "frequency", [...energyExemptionFields], "制度给了三组并列的免现场条件（存续期超3年／实时监控+账户监管／电费凭证+账户监管），公共前提是已并网且近三年还款正常。字段缺失只是无法判断能否豁免，不阻断发布。", "补充豁免判断字段", "warn")
    : null,
  project.isWarning && !project.warningPlan ? requirement("warningPlan", "预警处理方案", "frequency", ["warningPlan"], "预警客户按处理方案及时安排检查，需要先补充处理方案。") : null,
  project.companySpecialRequirement && !project.approvalRequirement ? requirement("approvalRequirement", "特殊要求依据", "frequency", ["approvalRequirement"], "公司或批复存在特殊要求时，需要记录依据，后续排期才可追溯。") : null
].filter((item): item is ProjectFieldRequirement => Boolean(item));

export const projectPendingItems = (project: Project) => [
  ...getProjectFieldRequirements(project).map((item) => item.label)
].filter((item): item is string => Boolean(item));

export type ProjectSchedulingReadiness = {
  status: ProjectSchedulingStatus;
  statusLabel: string;
  inSchedule: boolean;
  fieldRequirements: ProjectFieldRequirement[];
  missingFields: string[];
  needsRuleDecision: boolean;
  completenessLabel: string;
  frequencyBasis: string;
  canFreeze: boolean;
};

export type ProjectSaveState = "idle" | "saving" | "success" | "error";
export type ProjectPostSaveNextAction = "freeze_projects" | "continue_fields" | "none";

export type EnergyFieldKey = EnergyExemptionField;
export type EnergyMissingFilter = "any" | EnergyFieldKey;
export type EnergyBulkValue = "keep" | "true" | "false";

export const energyFieldKeys: EnergyFieldKey[] = [...energyExemptionFields];
export const emptyEnergyBulkValues = () =>
  Object.fromEntries(energyExemptionFields.map((field) => [field, "keep"])) as Record<EnergyFieldKey, EnergyBulkValue>;
export const energyFieldLabels = energyExemptionFieldLabels;
export const energyFilterLabels: Record<EnergyMissingFilter, string> = {
  any: "任一判断字段缺失",
  ...(Object.fromEntries(
    energyExemptionFields.map((field) => [field, `缺${energyExemptionFieldLabels[field]}`])
  ) as Record<EnergyFieldKey, string>)
};

export const energyBooleanLabel = (value: boolean | null | undefined) => (value === null || value === undefined ? "待确认" : value ? "是" : "否");
// R5 的判定统一由 scheduler 提供，界面预览与实际排期结果必然一致。
export const isEnergyR5ScopeProject = isEnergyExemptionScope;
export const energyFieldMissing = (project: Project, field: EnergyFieldKey) => project[field] === null;

export const applyEnergyPreviewUpdates = (project: Project, values: Record<EnergyFieldKey, EnergyBulkValue>) => {
  const patch = Object.fromEntries(
    energyFieldKeys
      .filter((field) => values[field] !== "keep")
      .map((field) => [field, values[field] === "true"])
  ) as Partial<Pick<Project, EnergyFieldKey>>;
  return { ...project, ...patch };
};

export const projectSchedulingReadiness = (project: Project): ProjectSchedulingReadiness => {
  const fieldRequirements = getProjectFieldRequirements(project);
  const blockingRequirements = fieldRequirements.filter((item) => item.severity === "block");
  const missingFields = blockingRequirements.map((item) => item.label);
  const needsRuleDecision = projectNeedsRuleDecision(project);
  const excluded = projectIsExempted(project);
  const status: ProjectSchedulingStatus = missingFields.length
    ? "missing_fields"
    : excluded
      ? "excluded"
      : "ready";
  return {
    status,
    statusLabel: status === "ready" ? "可排期" : status === "missing_fields" ? "字段待补" : "免检",
    inSchedule: status === "ready",
    fieldRequirements,
    missingFields,
    needsRuleDecision,
    completenessLabel: missingFields.length ? `待补 ${missingFields.length} 项` : "规则完整",
    frequencyBasis: projectFrequencyBasis(project),
    canFreeze: missingFields.length === 0
  };
};

export const validateProjectDraft = (project: Project) => {
  const countFields: Array<[string, number | null | undefined]> = [
    ["集团旗下存量客户数", project.memberCount],
    ["担保人/母公司旗下存量客户数", project.relatedPartyStockCount]
  ];
  const invalid = countFields.find(([, value]) => value !== null && value !== undefined && (!Number.isInteger(value) || value < 0));
  return invalid ? `${invalid[0]}必须填写为非负整数。` : null;
};

export const projectSavePayload = (project: Project): Partial<Project> => {
  const payload: Partial<Project> = { ...project };
  delete payload.tagIds;
  return payload;
};

export const responsibilityRoleNames = (person: Person) =>
  (person.responsibilityRoles ?? []).map((role) => personResponsibilityLabels[role] ?? role);

export type PersonFieldSection = "basic" | "schedule" | "responsibility" | "specialty" | "ownership" | "capacity";
export type PersonFieldRequirement = {
  key: string;
  label: string;
  section: PersonFieldSection;
  fieldNames: string[];
  reason: string;
  severity: "block" | "warn";
};

export const personRequirement = (
  key: string,
  label: string,
  section: PersonFieldSection,
  fieldNames: string[],
  reason: string,
  severity: PersonFieldRequirement["severity"] = "block"
): PersonFieldRequirement => ({ key, label, section, fieldNames, reason, severity });

export const personIsActiveForYear = (person: Person, year: number) => {
  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;
  return person.isActive && (!person.activeFrom || person.activeFrom <= yearEnd) && (!person.activeTo || person.activeTo >= yearStart);
};

export const positiveCapacity = (value: number | undefined) => typeof value === "number" && Number.isFinite(value) && value > 0;

export const getPersonFieldRequirements = (person: Person): PersonFieldRequirement[] => [
  !person.name.trim() ? personRequirement("name", "姓名", "basic", ["name"], "姓名用于排期任务负责人展示和人员匹配。") : null,
  !person.dept.trim() ? personRequirement("dept", "部门", "basic", ["dept"], "部门用于判断资产管理部、业务部门及协同职责。") : null,
  !person.baseCity.trim() ? personRequirement("baseCity", "所在城市", "basic", ["baseCity"], "所在城市用于后续安排现场检查和跨区域协调。") : null,
  !person.pool.length ? personRequirement("pool", "人员池", "schedule", ["pool"], "人员池决定该人员是否参与资产主责、业务协同或容量试算。") : null,
  !(person.responsibilityRoles ?? []).length ? personRequirement("responsibilityRoles", "制度职责", "responsibility", ["responsibilityRoles"], "制度职责用于判断检查主责、配合、报告填写和整改跟进责任。") : null,
  !positiveCapacity(person.annualOnsiteWeekCapacity) ? personRequirement("annualOnsiteWeekCapacity", "年度现场周容量", "capacity", ["annualOnsiteWeekCapacity"], "年度现场周容量用于判断全年是否排得下现场检查。") : null,
  !positiveCapacity(person.monthlyOnsiteLimit) ? personRequirement("monthlyOnsiteLimit", "月度现场上限", "capacity", ["monthlyOnsiteLimit"], "月度现场上限用于避免同一人员月份负荷过高。") : null,
  !positiveCapacity(person.offsiteTaskCapacity) ? personRequirement("offsiteTaskCapacity", "非现场任务容量", "capacity", ["offsiteTaskCapacity"], "非现场任务容量用于估算非现场检查承接能力。") : null
].filter((item): item is PersonFieldRequirement => Boolean(item));

export const personMatchableProjectCount = (person: Person, projects: Project[]) =>
  projects.filter((project) =>
    person.longTermProjectIds.includes(project.id) ||
    (project.groupId ? person.longTermGroupIds.includes(project.groupId) : false) ||
    project.onsiteMaintainerId === person.id ||
    project.offsiteMaintainerId === person.id ||
    project.onsiteMaintainerName === person.name ||
    project.offsiteMaintainerName === person.name ||
    (project.bizType === "direct_lease" && person.specialTags.includes("直租专员")) ||
    (project.isNpl && person.specialTags.includes("问题项目专员"))
  ).length;

export type PersonPoolFilter = "all" | AssigneePoolMode;
export type PersonSchedulingReadiness = {
  status: PersonSchedulingStatus;
  statusLabel: string;
  canSchedule: boolean;
  inSelectedPool: boolean;
  activeForYear: boolean;
  fieldRequirements: PersonFieldRequirement[];
  missingFields: string[];
  capabilityNotes: string[];
  matchableProjectCount: number;
  participationLabel: string;
  poolLabel: string;
  capacityLabel: string;
  availabilityLabel: string;
};

export const personSchedulingReadiness = (
  person: Person,
  projects: Project[],
  poolFilter: PersonPoolFilter,
  year: number
): PersonSchedulingReadiness => {
  const fieldRequirements = getPersonFieldRequirements(person);
  const activeForYear = personIsActiveForYear(person, year);
  const inSelectedPool = poolFilter === "all" || person.pool.includes(poolFilter);
  const matchableProjectCount = personMatchableProjectCount(person, projects);
  const hasOwnership = person.longTermProjectIds.length > 0 || person.longTermGroupIds.length > 0;
  const hasSpecialty = person.specialTags.length > 0;
  const capabilityNotes = [
    !hasSpecialty ? "专项能力" : null,
    !hasOwnership && matchableProjectCount === 0 ? "长期归属" : null
  ].filter((item): item is string => Boolean(item));
  const needsCapability = activeForYear && inSelectedPool && !fieldRequirements.length && capabilityNotes.length > 0;
  const status: PersonSchedulingStatus = !activeForYear
    ? "inactive"
    : fieldRequirements.length
      ? "missing_fields"
      : needsCapability
        ? "needs_capability"
        : "ready";
  const canSchedule = activeForYear && inSelectedPool && !fieldRequirements.length;

  return {
    status,
    statusLabel: status === "ready" ? "可排期" : status === "missing_fields" ? "字段待补" : status === "needs_capability" ? "待完善" : "未生效",
    canSchedule,
    inSelectedPool,
    activeForYear,
    fieldRequirements,
    missingFields: fieldRequirements.map((item) => item.label),
    capabilityNotes,
    matchableProjectCount,
    participationLabel: !activeForYear ? "本年度未生效" : inSelectedPool ? "当前人员池" : "池外人员",
    poolLabel: person.pool.length ? poolListLabel(person.pool) : "人员池待维护",
    capacityLabel: `现场 ${person.annualOnsiteWeekCapacity ?? "待补"} 周/年 · 月上限 ${person.monthlyOnsiteLimit ?? "待补"} · 非现场 ${person.offsiteTaskCapacity ?? "待补"}`,
    // 原文是「全年 · 不可用 未配置」——少了「月份」二字，字面意思正好和本意相反：
    // 本意是"没有不可用月份"，业务读成"这个人不可用"。全员都会命中。
    availabilityLabel: `${person.activeFrom ?? "全年"}${person.activeTo ? ` 至 ${person.activeTo}` : ""} · ${
      person.unavailableMonths?.length ? `不可用月份 ${formatMonthList(person.unavailableMonths)}` : "无不可用月份"
    }`
  };
};

export const formatMonthList = (months: number[] | undefined) =>
  months?.length ? months.map((month) => `${month}月`).join("、") : "未配置";

/**
 * 保存成功后应该进入什么状态——补录队列与抽屉共用同一套判定。
 * 抽成纯函数以便直接测试：React 状态编排部分由主链路 E2E 覆盖。
 */
export const nextPostSaveState = (saved: Project) => {
  const readiness = projectSchedulingReadiness(saved);
  const nextRequirement = readiness.fieldRequirements[0] ?? null;
  if (nextRequirement) {
    return {
      nextAction: "continue_fields" as ProjectPostSaveNextAction,
      nextRequirement,
      message: `已保存。仍需补充：${readiness.missingFields.join("、")}`
    };
  }
  return {
    nextAction: "freeze_projects" as ProjectPostSaveNextAction,
    nextRequirement: null,
    message: "项目字段已完整，下一步请重新冻结项目池。"
  };
};
