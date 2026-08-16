import type {
  BusinessRuleItem,
  FrequencyValue,
  PendingRuleDecision,
  Project,
  ReadinessGate,
  RuleDecisionDraft,
  RuleEvidence,
  RuleSimulationResult,
  TagDefinition
} from "@inspection/domain";

/**
 * 规则口径草稿的状态机与文案。
 *
 * 「待补口径」是发布闸门的主要来源，这里定义草稿从待处理 → 已试算 → 已纳入
 * 的判定，以及每条待办在业务侧该怎么称呼。接口返回体的形状也放在这里。
 */

export type RuleImpactResponse = {
  technicalRuleId: string;
  businessRule: BusinessRuleItem | null;
  evidence: RuleEvidence[];
  tags: TagDefinition[];
  affectedProjectCount: number;
  affectedProjects: Array<{
    id: string;
    name: string;
    customerType: Project["customerType"];
    riskGrade: Project["riskGrade"];
    exposureBalance: number;
    tagIds: string[];
  }>;
  affectedPersonCount: number;
  affectedSchedulerStep: string;
  influences: Array<{ target: string; schedulerStep: string; description: string }>;
};

export type RuleSubmitResult = {
  draft: RuleDecisionDraft;
  rulesetVersion: string;
  validationRunId: string;
  publishable: boolean;
  blockers: string[];
  simulation: RuleSimulationResult;
  readiness: ReadinessGate | undefined;
};

/**
 * 两个宿主的错误结构不同：NestJS 放在 message，Next 路由处理器放在 error。
 * 只认其中一个，另一边的报错就会以原始 JSON 字符串直接显示给用户。
 */
export const readableApiError = (message: string) => {
  try {
    const parsed = JSON.parse(message) as { message?: string | string[]; error?: string | string[] };
    const candidate = parsed.message ?? parsed.error;
    if (Array.isArray(candidate)) return candidate.join("；");
    if (typeof candidate === "string" && candidate.trim()) return candidate;
  } catch {
    return message;
  }
  return message;
};

export const frequencyCount = (value: FrequencyValue) => value.special ? "" : String(value.count ?? 0);
export const frequencyPeriod = (value: FrequencyValue) => value.period ?? "year";
export const frequencyLabel = (value: FrequencyValue) => {
  if (value.special) {
    const specialLabel = {
      manual_warning_plan: "按预警方案",
      not_mandatory: "不强制，待人工确认",
      asset_department_decides: "资产部明确"
    } satisfies Record<NonNullable<FrequencyValue["special"]>, string>;
    return specialLabel[value.special];
  }
  return `${value.count ?? 0} 次 / ${value.period === "two_years" ? "两年" : "年"}`;
};

export const valueFromCountPeriod = (countText: string, period: FrequencyValue["period"]): FrequencyValue => {
  const count = Math.max(0, Number(countText || 0));
  return { count, period: period ?? "year" };
};

export const createDefaultDraft = (decision: PendingRuleDecision): RuleDecisionDraft => ({
  id: `draft-${decision.technicalRuleId}`,
  pendingDecisionId: decision.id,
  technicalRuleId: decision.technicalRuleId,
  status: "draft",
  onsite: { special: "asset_department_decides", note: "待补充现场检查次数" },
  offsite: { special: "asset_department_decides", note: "待补充非现场检查次数" },
  businessNote: decision.currentGap,
  confirmerNote: "",
  simulationRunId: null,
  updatedAt: new Date().toISOString(),
  submittedAt: null
});

export const isResolvedFrequencyValue = (value: FrequencyValue) =>
  value.special === undefined && typeof value.count === "number" && Boolean(value.period);

export const isDraftReadyForRuleAction = (draft: RuleDecisionDraft | null | undefined) =>
  Boolean(draft && isResolvedFrequencyValue(draft.onsite) && isResolvedFrequencyValue(draft.offsite));

export const draftActionSignature = (draft: RuleDecisionDraft | null | undefined) =>
  draft
    ? JSON.stringify({
        onsite: draft.onsite,
        offsite: draft.offsite,
        businessNote: draft.businessNote,
        confirmerNote: draft.confirmerNote
      })
    : "";

export const processingReasonFor = (decision: PendingRuleDecision, draft?: RuleDecisionDraft) => {
  if (draft?.suggestionMeta?.reviewStatus === "needs_review") return "已有建议待审核";
  if (draft?.suggestionMeta?.reviewStatus === "accepted") return "建议已采纳";
  if (draft?.suggestionMeta?.reviewStatus === "edited") return "已人工调整";
  if (isDataGapDecision(decision)) return "需补项目数据";
  if (decision.publishImpact === "manual_needed") return "需确认安排";
  if (decision.technicalRuleId.startsWith("P")) return "需补检查次数";
  return "需补制度口径";
};

export const processingImpactFor = (decision: PendingRuleDecision) =>
  decision.publishImpact === "blocks_publish" ? "影响正式发布" : "进入发布前待办";

export const dataGapRuleIds = new Set(["P5"]);

export const isDataGapDecision = (decision: PendingRuleDecision | null | undefined) =>
  Boolean(decision && dataGapRuleIds.has(decision.technicalRuleId));

export const decisionWorkflowStatusFor = (draft?: RuleDecisionDraft, decision?: PendingRuleDecision | null) => {
  if (draft?.status === "submitted") {
    return {
      className: "submitted",
      label: "已纳入规则",
      detail: "已纳入正式排期规则"
    };
  }
  if (draft?.status === "simulated") {
    return {
      className: "simulated",
      label: "已试算",
      detail: "已试算，待纳入规则"
    };
  }
  if (isDataGapDecision(decision)) {
    return {
      className: "data",
      label: "待补数据",
      detail: "需先补项目数据"
    };
  }
  return {
    className: "pending",
    label: "待处理",
    detail: "待处理"
  };
};

export type PendingDecisionTitle = {
  problemType: string;
  subject: string;
  confirmationTarget: string;
};

export const pendingDecisionTitleMap: Record<string, PendingDecisionTitle> = {
  R1: {
    problemType: "预警方案待确认",
    subject: "预警客户检查安排",
    confirmationTarget: "按处理方案安排检查次数和时间"
  },
  P7: {
    problemType: "特殊调整待确认",
    subject: "资产部负责人酌情增减",
    confirmationTarget: "审批依据、现场/非现场最终次数"
  },
  R3: {
    problemType: "检查安排待确认",
    subject: "内部客户",
    confirmationTarget: "是否安排检查及人工留痕要求"
  },
  R4: {
    problemType: "检查安排待确认",
    subject: "协同A客户",
    confirmationTarget: "是否安排检查及人工留痕要求"
  },
  P5: {
    problemType: "基础数据待补齐",
    subject: "集团检查对象",
    confirmationTarget: "member_count / 集团旗下存量客户数"
  },
  R15: {
    problemType: "检查安排待确认",
    subject: "外部/协同B小额敞口",
    confirmationTarget: "是否检查、检查类型、次数、负责人和日期"
  }
};

export const pendingDecisionTitleFor = (decision: PendingRuleDecision): PendingDecisionTitle =>
  pendingDecisionTitleMap[decision.technicalRuleId] ?? {
    problemType: decision.publishImpact === "manual_needed" ? "检查安排待确认" : "业务口径待确认",
    subject: decision.title,
    confirmationTarget: decision.requiredInput.replace(/[。；]$/, "")
  };
