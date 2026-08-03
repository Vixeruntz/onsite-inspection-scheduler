import type { Project } from "@inspection/domain";

/**
 * 项目字段口径的共享层。
 *
 * 纯函数与类型，不依赖任何组件状态，供项目维护抽屉、补录队列以及
 * 后续拆分出的各视图共用——避免出现两套字段判定/校验/保存逻辑。
 * 从 page.tsx 原样迁出，行为未做改动。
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
  project.industry === "energy" && project.exposureBalance <= 300_000_000 && (project.gridConnected === null || project.accountMonitored === null || project.repayClean3y === null)
    ? requirement("energyExemption", "能源豁免条件", "frequency", ["gridConnected", "accountMonitored", "repayClean3y"], "能源环保项目可补充并网、账户监管和近三年还款情况，用于判断是否免现场检查；缺失不阻断发布。", "确认能源豁免条件", "warn")
    : null,
  project.isWarning && !project.warningPlan ? requirement("warningPlan", "预警处理方案", "frequency", ["warningPlan"], "预警客户按处理方案及时安排检查，需要先补充处理方案。") : null,
  project.companySpecialRequirement && !project.approvalRequirement ? requirement("approvalRequirement", "特殊要求依据", "frequency", ["approvalRequirement"], "公司或批复存在特殊要求时，需要记录依据，后续排期才可追溯。") : null
].filter((item): item is ProjectFieldRequirement => Boolean(item));
export const projectPendingItems = (project: Project) => [
  ...getProjectFieldRequirements(project).map((item) => item.label)
].filter((item): item is string => Boolean(item));
export type ProjectSchedulingStatus = "ready" | "missing_fields" | "excluded";
export type ProjectReadinessFilter = "all" | ProjectSchedulingStatus;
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
