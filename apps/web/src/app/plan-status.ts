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
