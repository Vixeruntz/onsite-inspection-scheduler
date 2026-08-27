import type {
  AssigneePoolMode,
  BusinessRuleItem,
  RuleEvidence,
  SchedulingRun,
  Task
} from "@inspection/domain";
import { businessRuleByTechnicalId, isRunLocked, latestRunEndDate } from "@inspection/scheduler";

/**
 * 业务语言映射与纯格式化函数。
 *
 * 这一层不含任何 React、状态或图标依赖，页面组件只消费它。抽出来是为了让
 * page.tsx 回到「只画界面」，也让这些业务文案能被单独测试和复用。
 */

export const taskStatusLabel: Record<Task["status"], string> = {
  pending: "已排期",
  completed: "已完成",
  delayed: "已延期",
  exempted: "人工确认不安排",
  unplaceable: "需人工改期",
  manual_needed: "待人工确认"
};

export const runStatusLabel: Record<SchedulingRun["status"], string> = {
  draft: "草案待确认",
  published: "已正式发布",
  archived: "历史方案",
  abandoned: "已作废"
};

/**
 * 这个待人工任务为什么要人来定——用制度原话，不用引擎的内部说法。
 *
 * 引擎在 `onsiteCount === null` 这一支给所有任务盖了同一句
 * 「规则已覆盖但次数需人工确定」。但这一支底下躺着七条规则，其中 R1/R3/R4/OFF-3/OFF-4
 * 的制度口径是「部门确认**是否**安排检查」，跟次数没关系。业务正要做决定的时候
 * 看到一句错的提示，只会更迷惑。这里改从命中的业务规则取原文。
 */
export const manualDecisionBasis = (task: Task, run: SchedulingRun) => {
  const ruleId = run.decisionLogs.find((log) => log.taskId === task.id && log.ruleHit && log.ruleHit !== "override")?.ruleHit ?? null;
  const outcome = businessRuleByTechnicalId(ruleId)?.businessOutcome;
  if (outcome) return `${ruleId} · ${outcome}`;
  return "制度未给出固定口径，需要业务人员确认后才能进入正式发布。";
};

export const gateTone = {
  ready: "pass",
  needs_attention: "warn",
  blocked: "block",
  not_started: "warn"
} as const;

export const formatBusinessDateTime = (value: string) => value.slice(0, 16).replace("T", " ");

export const officialRunName = (run: SchedulingRun, index: number) =>
  `${run.planPeriod.year} 年正式排期 ${String(index + 1).padStart(2, "0")}`;

export const runEditState = (run: SchedulingRun) => {
  const latestEndDate = latestRunEndDate(run);
  const locked = isRunLocked(run);
  return {
    latestEndDate,
    locked,
    editable: !locked,
    reason: locked
      ? `已超过最晚计划结束日${latestEndDate ? ` ${latestEndDate}` : ""}，排期已锁定`
      : "未超过最晚计划结束日，仍可编辑"
  };
};

export const ruleSetBusinessLabel = (version?: string | null) =>
  version?.includes("+business-v") ? "已补充业务口径" : "基础业务口径";

export const trialStateLabel = (runId?: string | null) => (runId ? "已完成试算" : "待试算");

export const businessFieldLabel = (field?: string | null) => {
  const labels: Record<string, string> = {
    customerName: "客户名称",
    projectName: "融资项目名称",
    customerType: "客户类型",
    riskGrade: "风险分类",
    industry: "行业",
    bizType: "业务类型",
    exposureBalance: "剩余风险敞口",
    exposureInit: "初始风险敞口",
    groupId: "归属集团编号",
    groupName: "归属集团名称",
    partyType: "检查对象",
    onsiteMaintainerId: "现场维护人",
    offsiteMaintainerId: "非现场维护人",
    memberCount: "集团旗下存量客户数",
    relatedPartyStockCount: "旗下存量客户数",
    gridConnected: "是否并网",
    accountMonitored: "是否账户监管",
    realtimeMonitored: "是否实时监控",
    repayClean3y: "近三年还款正常",
    powerBillEvidence6m: "近6个月电费结算单和发票",
    firstDrawdownDate: "首次放款日",
    isOverdue: "是否逾期",
    tagIds: "标签"
  };
  return field ? labels[field] ?? field : "整行";
};

export const projectChangeStatusLabel = (status: string) => {
  const labels: Record<string, string> = {
    in_pool: "已纳入项目池",
    pending_review: "待确认",
    confirmed: "已确认",
    ignored: "不纳入"
  };
  return labels[status] ?? status;
};

export const projectChangeTypeLabel = (type: string) => {
  const labels: Record<string, string> = {
    added: "新增",
    changed: "变更",
    removed: "移出",
    unchanged: "无变化"
  };
  return labels[type] ?? "其他变化";
};

export const poolLabels: Record<AssigneePoolMode, string> = {
  asset5: "核心检查人员池",
  asset7: "资产管理部主责池",
  sampleMaintainers: "样表回归池",
  all26: "全员容量评估池",
  businessSupport: "业务部门协同池"
};

export const poolDescriptions: Record<AssigneePoolMode, string> = {
  asset7: "正式排期默认场景，承接资产管理部主责范围内检查。",
  asset5: "保守容量场景，用于高负荷周或核心人员排期试算。",
  sampleMaintainers: "冷启动和样表回归场景，不作为正式业务口径。",
  all26: "容量评估和 What-If 场景，用于观察全员承接能力。",
  businessSupport: "业务部门主责或配合检查场景，用于制度第二章职责协同。"
};

export const poolOrder: AssigneePoolMode[] = ["asset7", "asset5", "businessSupport", "sampleMaintainers", "all26"];

export const poolListLabel = (pool: AssigneePoolMode[]) => pool.map((mode) => poolLabels[mode]).join(" / ");

export const businessRuleLabel = (ruleId?: string | null) => {
  if (!ruleId || ruleId === "RULE_GAP") return "检查口径待补全";
  if (ruleId === "override") return "人工调整";
  return businessRuleByTechnicalId(ruleId)?.businessTitle ?? "业务规则";
};

export const scheduleDiffKindLabel = (kind: string) => {
  const labels: Record<string, string> = {
    status: "项目状态变化",
    frequency: "检查频次变化",
    assignee: "负责人变化",
    time: "检查时间变化",
    new_in_scope: "新增纳入检查",
    removed: "不再纳入检查"
  };
  return labels[kind] ?? "安排变化";
};

export const impactTypeLabel: Record<NonNullable<BusinessRuleItem["impactType"]>, string> = {
  exclude: "影响免检/入池",
  frequency: "影响检查频次",
  method_manual: "影响检查形式/人工",
  assignee_policy: "影响分配人",
  time_constraint: "影响时间约束",
  publish_block: "影响正式方案"
};

export const assignmentPriorityLabel: Record<string, string> = {
  ownership_project: "长期负责项目",
  ownership_group: "长期负责集团",
  healthcare_default: "医疗健康默认负责人",
  direct_default: "直租默认负责人",
  capability: "专项能力",
  maintainer: "历史维护人",
  load_balance: "负荷均衡"
};

export const checkTypeText = (type: Task["checkType"]) => (type === "onsite" ? "现场检查" : "非现场检查");

export const isManualTask = (task: Task) => task.status === "manual_needed" || task.status === "unplaceable";

export const taskMissingItems = (task: Task) => {
  const items = [];
  if (!task.assigneeId) items.push("负责人");
  if (!task.scheduledDate) items.push("开始日期");
  if (task.status === "unplaceable") items.push("可用完整工作周");
  return items.length ? items : ["人工复核"];
};

export const taskShortTitle = (task: Task) =>
  `${task.checkType === "onsite" ? "现场" : "非现场"}第 ${task.occurrenceIndex} 次`;

/** 人员在检查流程中承担的职责（制度第二章职责与分工）。 */
export const personResponsibilityLabels: Record<string, string> = {
  asset_management_owner: "资产管理部主责",
  business_owner: "业务部门主责",
  business_support: "业务部门配合",
  report_owner: "检查报告填写",
  rectification_owner: "整改跟进"
};

export const evidenceLabel = (evidence: RuleEvidence) => {
  const citation = evidence.policyCitation;
  return [citation.articleNo, citation.articleTitle, citation.clauseLabel].filter(Boolean).join(" · ");
};

/** 制度引用的显示格式：完整条文标签、以及卡片上用的短引用。 */
export const compactDocName = (source: string) => source.replace(" CRL/ZC-2024-001-07", "");

export const citationLabel = (evidence: RuleEvidence | undefined) =>
  evidence?.policyCitation?.citationLabel ?? evidence?.sourceParagraph ?? "待补充依据";

export const shortCitation = (evidence: RuleEvidence | undefined) => {
  if (!evidence) return "待补充依据";
  const citation = evidence.policyCitation;
  return citation ? `${citation.chapterTitle} · ${citation.articleNo}` : evidence.sourceParagraph;
};
