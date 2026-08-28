import type {
  AssignmentPriorityKey,
  Conflict,
  DecisionExplanation,
  DecisionLog,
  FrequencyValue,
  Project,
  RuleEvidence,
  Task
} from "@inspection/domain";
import {
  assignmentChainPosition,
  assignmentPriorityLabels,
  explainAssignmentBasis
} from "./assignment-explanation.js";
import { businessRuleByTechnicalId, evidenceForRule } from "./business-rules.js";

const labels = {
  riskGrade: {
    normal: "正常",
    watch: "关注",
    substandard: "次级",
    doubtful: "可疑",
    loss: "损失"
  },
  customerType: {
    internal: "内部",
    collab_a: "协同A",
    collab_b: "协同B",
    external: "外部"
  },
  industry: {
    energy: "能源环保",
    healthcare: "医疗健康",
    public_services: "民生公用",
    other: "其他类"
  },
  bizType: {
    leaseback: "回租",
    direct_lease: "直租",
    factoring: "保理"
  },
  partyType: {
    lessee: "承租人",
    group: "集团",
    guarantor: "担保人"
  },
  planCycle: {
    annual: "年度检查计划",
    q1_new: "一季度新增项目计划",
    h1_new: "上半年新增项目计划"
  },
  checkType: {
    onsite: "现场检查",
    offsite: "非现场检查"
  }
} as const;

type ExplanationInput = {
  project: Project;
  logs: DecisionLog[];
  tasks: Task[];
  conflicts?: Conflict[];
};

const stepTitles: Record<DecisionLog["step"], string> = {
  scope: "是否纳入检查计划",
  frequency: "检查频次安排",
  assignee: "人员安排",
  time: "时间安排",
  validation: "发布校验",
  override: "人工调整留痕"
};

const stepQuestions: Record<DecisionLog["step"], string> = {
  scope: "这个项目是否需要纳入本年度检查计划？",
  frequency: "本年度需要安排几次检查任务？",
  assignee: "这项检查由谁负责更合适？",
  time: "检查应安排在什么时间窗口？",
  validation: "这个项目当前能否进入正式发布？",
  override: "是否有人对系统建议做过人工调整？"
};

/**
 * 五步依据卡片上的「关键事实」是给业务看的，不是技术追溯——技术追溯在 trace 里。
 * 缺译名的键此前会退回英文原名，于是每个项目的卡片上都并排出现
 * 「集团存量客户数：未填」和「memberCount：未填」，同一个事实中英各说一遍。
 */
const factLabels: Record<string, string> = {
  exposureBalance: "风险敞口",
  exposureInit: "初始敞口",
  creditStart: "授信开始日",
  partyType: "检查对象",
  relatedPartyStockCount: "担保人/母公司旗下存量客户数",
  manualFrequencyRequested: "要求人工配置次数",
  checkType: "检查形式",
  planCycle: "计划类型",
  groupId: "归属集团",
  windowStart: "计划窗口起",
  windowEnd: "计划窗口止",
  isSettledThisYear: "当年结清",
  isNewWithin1y: "当年新增短期限",
  isOverdue: "是否逾期",
  riskGrade: "风险分类",
  customerType: "客户类型",
  industry: "行业",
  bizType: "业务类型",
  hospitalType: "医院类型",
  groupMemberCount: "集团存量客户数",
  dept: "业务部门",
  isNpl: "不良类",
  maintainer: "样表维护人",
  anchorMonth: "参考月份",
  targetMonth: "目标月份",
  halfReq: "半年度要求",
  taskCount: "任务数",
  siteMonths: "现场月份",
  scheduledDate: "开始日期",
  endDate: "结束日期",
  status: "状态",
  conflicts: "校验问题"
};

const dateBasisLabels: Record<Task["dateBasis"], string> = {
  history: "参考历史检查节奏",
  term_half: "参考项目中期时间安排",
  credit_anniversary: "参考授信起始周年",
  balanced: "按全年负荷均衡安排",
  balanced_shift: "因容量调整后安排",
  completion_window: "非现场 5 个工作日完成窗口",
  unplaceable: "全年可用窗口不足",
  manual_needed: "需要人工确定时间",
  manual_override: "发布前人工确认"
};

const formatCurrency = (value: number) => {
  if (Math.abs(value) >= 100_000_000) return `${(value / 100_000_000).toFixed(2)} 亿元`;
  if (Math.abs(value) >= 10_000) return `${(value / 10_000).toFixed(2)} 万元`;
  return `${value} 元`;
};

const formatValue = (key: string, value: unknown): string => {
  if (value === null || value === undefined) return "未填";
  if (typeof value === "boolean") return value ? "是" : "否";
  if (typeof value === "number" && (key.includes("exposure") || key.includes("Balance") || key.includes("Init"))) return formatCurrency(value);
  if (key === "customerType" && typeof value === "string") return labels.customerType[value as keyof typeof labels.customerType] ?? value;
  if (key === "riskGrade" && typeof value === "string") return labels.riskGrade[value as keyof typeof labels.riskGrade] ?? value;
  if (key === "industry" && typeof value === "string") return labels.industry[value as keyof typeof labels.industry] ?? value;
  if (key === "bizType" && typeof value === "string") return labels.bizType[value as keyof typeof labels.bizType] ?? value;
  if (key === "partyType" && typeof value === "string") return labels.partyType[value as keyof typeof labels.partyType] ?? value;
  if (key === "planCycle" && typeof value === "string") return labels.planCycle[value as keyof typeof labels.planCycle] ?? value;
  if (key === "checkType" && typeof value === "string") return labels.checkType[value as keyof typeof labels.checkType] ?? value;
  if (key === "hospitalType" && value === "public_hospital") return "公立医院";
  if (key === "hospitalType" && value === "private_hospital") return "民营医院";
  if (key === "halfReq" && value === "H1") return "上半年";
  if (key === "halfReq" && value === "H2") return "下半年";
  if (key === "siteMonths" && Array.isArray(value)) return value.length ? value.map((month) => `${month}月`).join("、") : "无现场月份";
  if (key === "conflicts" && Array.isArray(value)) return value.length ? `${value.length} 项问题` : "无问题";
  if (Array.isArray(value)) return value.length ? value.map(String).join("、") : "无";
  if (typeof value === "object") return "见系统追溯";
  return String(value);
};

/**
 * 这几个键不是漏了译名，是同一张抽屉里另有更好的表达，再列一遍只是噪音：
 *  - projectTags：「标签归一」卡片已经把标签显示成中文名了
 *  - priority：「匹配链位置 第 3/7 步」和「未命中的更高优先级」已经说清
 *  - maintainerId / memberCount：与 maintainer / groupMemberCount 是同一个事实
 */
const redundantFactKeys = new Set(["projectTags", "priority", "maintainerId", "memberCount"]);

/** 计划窗口只对季度/半年新增计划有意义，年度计划下恒为空，空了就别占一行。 */
const isEmptyWindow = (key: string, value: unknown) =>
  (key === "windowStart" || key === "windowEnd") && (value === null || value === undefined || value === "");

const factsFrom = (record: Record<string, unknown>) =>
  Object.entries(record)
    .filter(([key, value]) => value !== undefined && !redundantFactKeys.has(key) && !isEmptyWindow(key, value))
    .map(([key, value]) => ({
      label: factLabels[key] ?? key,
      value: formatValue(key, value)
    }));

const formatFrequency = (value: FrequencyValue | undefined): string => {
  if (!value) return "未安排";
  if (value.special === "manual_warning_plan") return "按预警处理方案人工确定";
  if (value.special === "not_mandatory") return "原则上不强制";
  if (value.special === "asset_department_decides") return "由用户自行配置";
  if (!value.count) return "不安排";
  return value.period === "two_years" ? `每两年 ${value.count} 次` : `每年 ${value.count} 次`;
};

const formatTask = (task: Task) => {
  const type = task.checkType === "onsite" ? "现场检查" : "非现场检查";
  if (!task.scheduledDate) return `${type}暂未自动排期，需要人工确认。`;
  const end = task.endDate ? ` 至 ${task.endDate}` : "";
  const assignee = task.assigneeName ? `，由${task.assigneeName}负责` : "";
  const basis = dateBasisLabels[task.dateBasis];
  return `安排第 ${task.occurrenceIndex}/${task.occurrenceTotal} 次${type}${assignee}，计划 ${task.scheduledDate}${end}，${basis}。`;
};

const taskFacts = (task: Task | undefined) =>
  task
    ? [
        { label: "检查类型", value: task.checkType === "onsite" ? "现场检查" : "非现场检查" },
        { label: "负责人", value: task.assigneeName ?? "待人工" },
        { label: "计划窗口", value: task.scheduledDate ? `${task.scheduledDate}${task.endDate ? ` 至 ${task.endDate}` : ""}` : "待人工" },
        { label: "排期依据", value: dateBasisLabels[task.dateBasis] }
      ]
    : [];

const impactFor = (log: DecisionLog, publishImpact?: DecisionExplanation["impact"]): DecisionExplanation["impact"] => {
  if (log.result === "block") return "blocks_publish";
  if (log.result === "warn") return "manual_needed";
  if (log.result === "excluded") return "excluded";
  return publishImpact ?? "can_publish";
};

const operatorMessageFor = (impact: DecisionExplanation["impact"], log: DecisionLog) => {
  if (impact === "blocks_publish") return "不允许正式发布：请先补全业务口径或处理硬性冲突，再重新生成方案。";
  if (impact === "manual_needed") return "可形成草案，但需要业务人员确认后再进入正式发布。";
  if (impact === "excluded") return "本项目无需生成检查任务。";
  if (log.step === "validation") return "本项目未发现发布阻断。";
  return "无需额外处理，继续下一步判断。";
};

/**
 * 人员匹配这一步最该说清的三件事：命中了哪种关系、在匹配链上走到第几步、
 * 前面哪几步没匹配上。业务问「为什么不是原维护人」，答案就在「跳过」里。
 */
const assigneeFacts = (log: DecisionLog): DecisionExplanation["keyFacts"] => {
  const explanation = explainAssignmentBasis(log.ruleText);
  const priority = Array.isArray(log.inputs.priority) ? (log.inputs.priority as AssignmentPriorityKey[]) : undefined;
  const position = assignmentChainPosition(log.ruleText, priority);
  const facts: DecisionExplanation["keyFacts"] = [
    { label: "匹配依据", value: explanation.title, tone: explanation.requiresManual ? "warn" : "good" }
  ];
  if (position) {
    facts.push({ label: "匹配链位置", value: `第 ${position.step}/${position.totalSteps} 步` });
    if (position.skipped.length) {
      facts.push({
        label: "未命中的更高优先级",
        value: position.skipped.map((key) => assignmentPriorityLabels[key] ?? key).join("、")
      });
    }
  }
  return facts;
};

const answerFor = (log: DecisionLog, project: Project, task: Task | undefined) => {
  const businessRule = businessRuleByTechnicalId(log.ruleHit);
  if (businessRule) {
    if (log.result === "block") return `不允许正式发布：${businessRule.businessOutcome}`;
    if (log.step === "frequency") {
      const axis = log.inputs.checkType === "offsite" ? "非现场" : "现场";
      return `${businessRule.businessOutcome} 本项目${axis}建议为：${formatFrequency(log.output.value as FrequencyValue | undefined)}。`;
    }
    return businessRule.businessOutcome;
  }

  if (log.step === "assignee") {
    const assigneeName = typeof log.output.assigneeName === "string" ? log.output.assigneeName : "待人工";
    // log.ruleText 保留了完整的匹配依据（如「A-1 同集团原维护人」），
    // 而 ruleHit 只有 A-1 前缀 —— 业务要看的正是前缀之后的那部分。
    const explanation = explainAssignmentBasis(log.ruleText);
    const priority = Array.isArray(log.inputs.priority) ? (log.inputs.priority as AssignmentPriorityKey[]) : undefined;
    const position = assignmentChainPosition(log.ruleText, priority);
    const chainText = position ? `（人员匹配第 ${position.step}/${position.totalSteps} 步命中）` : "";
    if (explanation.requiresManual || assigneeName === "待人工") {
      return `${explanation.title}：${explanation.why}${chainText}`;
    }
    return `建议由${assigneeName}负责。${explanation.title}：${explanation.why}${chainText}`;
  }

  if (log.step === "time") return task ? formatTask(task) : log.result === "warn" ? "本步骤需要人工确定时间。" : "系统已完成时间安排。";

  if (log.step === "validation") {
    const conflicts = Array.isArray(log.output.conflicts) ? log.output.conflicts : [];
    if (log.result === "block") return "存在正式发布前必须处理的问题，当前项目不能直接发布。";
    if (log.result === "warn") return "存在需要业务关注的提示，建议发布前确认。";
    return conflicts.length ? "存在提示项，但未发现硬性阻断。" : "未发现硬性冲突或待补全规则。";
  }

  if (log.step === "override" && log.override) {
    return `${log.override.operator} 已进行人工调整，原因：${log.override.reason}。`;
  }

  return log.result === "pass" ? "本步骤已通过。" : "本步骤需要业务人员关注。";
};

const systemActionFor = (log: DecisionLog, task: Task | undefined) => {
  if (log.step === "scope") return log.result === "excluded" ? "系统不再为该项目生成检查任务。" : "系统继续计算检查频次。";
  if (log.step === "frequency") return log.result === "block" ? "系统阻断正式发布，并记录待补全口径。" : "系统按该频次生成后续任务。";
  if (log.step === "assignee") return "系统为后续检查任务写入建议负责人。";
  if (log.step === "time") return task?.scheduledDate ? "系统写入计划开始和结束日期。" : "系统生成待人工处理的占位任务。";
  if (log.step === "validation") return log.result === "pass" ? "系统允许进入后续发布审计。" : "系统将问题带入发布前审计。";
  return "系统追加人工调整记录，不覆盖原始决策。";
};

/**
 * 频次这一步现在有两条独立的记录（现场轴、非现场轴），必须在标题和问题上区分开，
 * 否则业务在五步依据里会看到两条一模一样的「检查频次安排」，分不清哪条对应哪种检查。
 */
const axisOf = (log: DecisionLog) =>
  log.inputs.checkType === "onsite" || log.inputs.checkType === "offsite"
    ? (log.inputs.checkType as "onsite" | "offsite")
    : null;

const stepTitleFor = (log: DecisionLog) => {
  if (log.step !== "frequency") return stepTitles[log.step];
  const axis = axisOf(log);
  if (!axis) return stepTitles.frequency;
  return axis === "onsite" ? "现场检查频次" : "非现场检查频次";
};

const stepQuestionFor = (log: DecisionLog) => {
  if (log.step !== "frequency") return stepQuestions[log.step];
  const axis = axisOf(log);
  if (!axis) return stepQuestions.frequency;
  return axis === "onsite" ? "本年度需要安排几次现场检查？" : "本年度需要安排几次非现场检查？";
};

export const createDecisionExplanations = ({ project, logs, tasks }: ExplanationInput): DecisionExplanation[] =>
  logs.map((log) => {
    const businessRule = businessRuleByTechnicalId(log.ruleHit);
    const task = log.taskId ? tasks.find((item) => item.id === log.taskId) : undefined;
    const impact = impactFor(log, businessRule?.publishImpact);
    const policyBasis: RuleEvidence[] = evidenceForRule(log.ruleHit);
    const baseFacts = log.step === "time" ? taskFacts(task) : factsFrom(log.inputs);

    return {
      id: log.id,
      step: log.step,
      result: log.result,
      businessStepTitle: stepTitleFor(log),
      businessQuestion: stepQuestionFor(log),
      businessAnswer: answerFor(log, project, task),
      keyFacts:
        log.step === "scope" || log.step === "frequency"
          ? [{ label: "项目", value: project.name }, ...baseFacts]
          : log.step === "assignee"
            ? [...assigneeFacts(log), ...baseFacts]
            : baseFacts,
      policyBasis,
      systemAction: systemActionFor(log, task),
      impact,
      operatorMessage: operatorMessageFor(impact, log),
      trace: {
        logId: log.id,
        technicalRuleId: log.ruleHit,
        ruleText: log.ruleText,
        inputs: log.inputs,
        output: log.output,
        rawLog: log,
        chainPrev: log.chainPrev,
        chainNext: log.chainNext
      }
    };
  });
