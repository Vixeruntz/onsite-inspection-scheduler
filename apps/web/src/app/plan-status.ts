import type {
  DecisionResult,
  IssueBoard,
  Person,
  PlanningYearWorkspace,
  Project,
  PublishIssue,
  SchedulingRun,
  Task
} from "@inspection/domain";
import { isManualTask, taskMissingItems, taskStatusLabel } from "./labels";
import type { ProjectSchedulingReadiness } from "./readiness";
import type { RouteState, View } from "./routing";

/**
 * 方案状态与发布前待办。
 *
 * 每条待办都要能跳到「去哪儿改」，所以 issueTarget 把问题类型映射成路由参数；
 * 这层保证发布闸门上的每一项都有落点，而不是只报一个数字。
 */

export const scheduleMatrixStatusLabel: Record<DecisionResult, string> = {
  pass: "已覆盖",
  warn: "待确认",
  block: "阻断",
  excluded: "免检"
};

export const projectInfoComplete = (project: Project) =>
  Boolean(
    project.name &&
      project.dept &&
      project.creditStart &&
      project.creditEnd &&
      project.customerType &&
      project.riskGrade &&
      project.industry &&
      project.bizType &&
      project.onsiteMaintainerName &&
      project.offsiteMaintainerName &&
      project.exposureBalance >= 0 &&
      project.exposureInit >= 0
  );

export const taskWindowText = (task: Task) =>
  task.status === "exempted"
    ? "本年不安排"
    : task.scheduledDate
      ? `${task.scheduledDate}${task.endDate ? ` 至 ${task.endDate}` : ""}`
      : "待人工确认";

export const missingItemsBusinessText = (task: Task) =>
  taskMissingItems(task)
    .map((item) => item.startsWith("缺") ? item : `缺${item}`)
    .join("、");

export const assigneeFormValueForTask = (task: Task | null, people: Person[]) =>
  task?.assigneeId ?? (task?.assigneeName ? people.find((person) => person.name === task.assigneeName)?.id : undefined) ?? "";

export const taskArrangementStatus = (task: Task | null) => {
  if (!task) return "暂无任务";
  if (task.status === "exempted") return "人工确认不安排";
  if (isManualTask(task)) return "待人工确认";
  if (task.isPlaced) return "已排入排期";
  return taskStatusLabel[task.status];
};

export const matrixTaskStatusLabel = (status: DecisionResult, tasks: Task[]) => {
  if (tasks.some(isManualTask)) return "待人工确认";
  if (tasks.some((task) => task.status === "exempted")) {
    return tasks.every((task) => task.status === "exempted") ? "人工确认不安排" : "部分不安排";
  }
  if (status === "block") return "阻断";
  if (tasks.length && tasks.every((task) => task.isPlaced)) return "已排入";
  return scheduleMatrixStatusLabel[status];
};

export const taskBusinessReason = (run: SchedulingRun, task: Task | null) => {
  if (!task) return "暂无任务需要处理。";
  const taskLogs = run.decisionLogs.filter((log) => log.projectId === task.projectId && (!log.taskId || log.taskId === task.id));
  const manualLog =
    taskLogs.find((log) => log.step === "time" && log.result === "warn") ??
    taskLogs.find((log) => log.step === "frequency" && log.result === "warn") ??
    taskLogs.find((log) => log.step === "assignee" && log.result === "warn");
  return manualLog?.reason ?? (task.status === "exempted" ? "员工已确认本年度不安排该任务。" : "需要发布前人工确认。");
};

export const releaseStatus = (run: SchedulingRun, planning: PlanningYearWorkspace) => {
  if (!planning.canGenerateOfficial) {
    return {
      className: "danger",
      disabled: true,
      label: "暂不可发布：准备闸门未通过"
    };
  }
  if (!run.audit.publishable) {
    return {
      className: "danger",
      disabled: true,
      label: "暂不可发布：待处理未清零"
    };
  }
  if (run.audit.pendingManual) {
    return {
      className: "warn",
      disabled: false,
      label: "可发布但有待人工提示"
    };
  }
  return {
    className: "primary",
    disabled: false,
    label: "可正式发布"
  };
};

export type ReleaseTodo = {
  id: string;
  group: "block" | "manual" | "hint";
  title: string;
  objectLabel: string;
  description: string;
  meta: string;
  actionLabel: string;
  target: { view: View; params: RouteState };
};

export const releaseTodoGroups: Array<{ id: ReleaseTodo["group"]; label: string }> = [
  { id: "block", label: "阻断" },
  { id: "manual", label: "待人工" },
  { id: "hint", label: "提示" }
];

export const issueTarget = (issue: PublishIssue): { view: View; params: RouteState } =>
  issue.kind === "rule_gap"
    ? { view: "rulesInput", params: { rule: issue.technicalRuleId ?? undefined, project: issue.projectId ?? undefined, panel: "draft", section: "ruleIssues" } }
    : issue.kind === "project_data_gap"
      ? { view: "projectInput", params: { project: issue.projectId ?? undefined, field: issue.field ?? undefined, section: "projectTable" } }
      : issue.kind === "manual_confirm"
        ? { view: "schedule", params: { filter: "manual", project: issue.projectId ?? undefined, task: issue.taskId ?? undefined, section: "manualQueue" } }
        : { view: "schedule", params: { filter: issue.kind === "time_conflict" ? "issues" : undefined, project: issue.projectId ?? undefined, task: issue.taskId ?? undefined, section: "scheduleMatrix" } };

export const releaseTodoFromIssue = (issue: PublishIssue): ReleaseTodo => {
  const group: ReleaseTodo["group"] = issue.kind === "manual_confirm" ? "manual" : issue.kind === "hint" ? "hint" : "block";
  const target = issueTarget(issue);
  const actionLabel =
    issue.kind === "rule_gap"
      ? "补充检查口径"
      : issue.kind === "project_data_gap"
        ? "补充项目数据"
        : issue.kind === "manual_confirm"
          ? "处理人工项"
          : "查看提示";
  const meta = issue.affectedProjectCount > 1
    ? `影响 ${issue.affectedProjectCount} 个项目`
    : issue.projectName ? `项目：${issue.projectName}` : "当前方案";
  return {
    id: issue.id,
    group,
    title: issue.title,
    objectLabel: issue.objectLabel,
    description: issue.description,
    meta,
    actionLabel,
    target
  };
};

export const buildReleaseTodos = (issueBoard: IssueBoard): ReleaseTodo[] =>
  issueBoard.issues.map(releaseTodoFromIssue);

/**
 * 「这一行要不要我管、管什么」——项目列表与排期矩阵共用的待办结论。
 *
 * 待办的真相只有一份：IssueBoard。它已经记好了每条待办属于哪个项目、缺哪个字段、
 * 由谁确认、以及用业务语言写的处理说明；issueTarget 又把每类待办映射到落点。
 * 这里只做归并与措辞，不重新判断什么是待办。
 *
 * 一条边界：**有待办看 IssueBoard，没有待办看 readiness**。因为「本年免检」不是
 * 待办，却是业务必须看到的状态——列表要回答的是「要不要我管」，免检是「不用管」
 * 的一种，不能显示成「已就绪」。
 *
 * 两个列表共用同一个函数，不各写一遍：这个仓库被「同一逻辑两份实现」坑过两次
 * （两份路由表让 task-count 在生产 404；R5 判定散在三处导致口径漂移）。
 */
export type ProjectTodoTone = "block" | "warn" | "good" | "muted";

export type ProjectTodo = {
  tone: ProjectTodoTone;
  /** 一眼能读的结论，如「待人工确认 2 项」「本年免检」 */
  label: string;
  /** 一句话说清要做什么，取自 IssueBoard 的业务语言说明 */
  detail: string;
  /** 该由谁拍板；制度未量化的口径才有，其余为 null */
  owner: string | null;
  actions: Array<{ text: string; target: { view: View; params: RouteState } }>;
};

/** 待办按项目建索引。口径类待办是跨项目聚合的，必须按 projectIds 展开，不能只看 projectId。 */
export const issuesByProject = (issueBoard: IssueBoard) => {
  const byProject = new Map<string, PublishIssue[]>();
  for (const issue of issueBoard.issues) {
    const ids = issue.projectIds.length ? issue.projectIds : issue.projectId ? [issue.projectId] : [];
    for (const projectId of ids) {
      byProject.set(projectId, [...(byProject.get(projectId) ?? []), issue]);
    }
  }
  return byProject;
};

/** 界面上只用业务说法，不出现 manual_confirm / rule_gap 这类内部标识。 */
const todoKindLabel: Record<PublishIssue["kind"], string> = {
  manual_confirm: "待人工确认",
  project_data_gap: "待补客户数据",
  rule_gap: "待补检查口径",
  time_conflict: "时间冲突",
  hint: "提示"
};

/** 越靠前越需要先处理，决定整行显示哪一类。 */
const todoKindOrder: PublishIssue["kind"][] = ["project_data_gap", "rule_gap", "time_conflict", "manual_confirm", "hint"];

const toneOfKind = (kind: PublishIssue["kind"]): ProjectTodoTone =>
  kind === "hint" ? "muted" : kind === "manual_confirm" ? "warn" : "block";

export const projectTodoSummary = (
  issues: PublishIssue[],
  readiness: Pick<ProjectSchedulingReadiness, "status" | "statusLabel" | "frequencyBasis">
): ProjectTodo => {
  if (!issues.length) {
    return readiness.status === "excluded"
      ? { tone: "muted", label: "本年免检", detail: readiness.frequencyBasis, owner: null, actions: [] }
      : { tone: "good", label: "已就绪", detail: "无需处理，可纳入正式排期。", owner: null, actions: [] };
  }

  const counts = new Map<PublishIssue["kind"], number>();
  for (const issue of issues) counts.set(issue.kind, (counts.get(issue.kind) ?? 0) + 1);
  const primaryKind = todoKindOrder.find((kind) => counts.has(kind)) ?? issues[0]!.kind;
  const primary = issues.find((issue) => issue.kind === primaryKind)!;
  const count = counts.get(primaryKind) ?? 1;

  // 同类多条时标出条数；还有其他类别时一并提示，避免处理完一类以为就完了。
  const others = [...counts.keys()].filter((kind) => kind !== primaryKind);
  const label = count > 1 ? `${todoKindLabel[primaryKind]} ${count} 项` : todoKindLabel[primaryKind];
  const detail = others.length
    ? `${primary.requiredAction}另有${others.map((kind) => todoKindLabel[kind]).join("、")}。`
    : primary.requiredAction;

  return {
    tone: toneOfKind(primaryKind),
    label,
    detail,
    owner: primary.confirmOwner ? `${primary.confirmOwner.roleLabel}${primary.confirmOwner.personName ? ` · ${primary.confirmOwner.personName}` : ""}` : null,
    actions: [...counts.keys()]
      .sort((a, b) => todoKindOrder.indexOf(a) - todoKindOrder.indexOf(b))
      .map((kind) => ({
        text: `去处理${todoKindLabel[kind]}`,
        target: issueTarget(issues.find((issue) => issue.kind === kind)!)
      }))
  };
};
