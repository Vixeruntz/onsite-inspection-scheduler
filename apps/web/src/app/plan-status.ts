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

/**
 * 每道准备闸门没过时，「还差哪一步」的业务说法，以及去哪儿处理。
 *
 * 闸门的 summary 是完整句子（例：「项目已维护，需重新冻结年度项目池」），
 * 适合放 title 提示，但太长不适合当按钮文案，所以这里另给一句短的。
 *
 * 节假日指向规则维护页的节假日小节——它是排期的基础数据，和检查口径同属「排期依据」。
 * 这道闸门此前在界面上完全不可见，报错却让人「去年度准备补充」，而那个地方并不存在。
 */
const gateBlockHint: Record<string, { text: string; view: View; params?: RouteState }> = {
  projects: { text: "年度项目池需冻结", view: "projectInput", params: { section: "projectTable" } },
  people: { text: "人员版本需确认", view: "peopleInput" },
  rules: { text: "检查口径需补全", view: "rulesInput", params: { section: "ruleIssues" } },
  calendar: { text: "节假日安排需维护", view: "rulesInput", params: { section: "holidayCalendar" } }
};

/**
 * 「能不能生成正式计划」的状态。
 *
 * 注意它是**状态不是动作**：真正的动作是首页那三颗「生成年度/一季度/上半年计划」按钮。
 * 此前这里的文案叫「可正式发布」，还被画成一颗按钮的样子——而它没有 onClick，
 * 用户把一切准备好、看到它变绿，然后无事可点。文案与呈现都已改回状态。
 */
export type ReleaseStatus = {
  className: string;
  disabled: boolean;
  label: string;
  /** 完整原因，放在按钮的 title 上，不占按钮文案。 */
  detail?: string;
  /** 未通过时的落点。没有落点的情况不给，避免点了没反应。 */
  target?: { view: View; params: RouteState };
};

export const releaseStatus = (run: SchedulingRun, planning: PlanningYearWorkspace): ReleaseStatus => {
  if (!planning.canGenerateOfficial) {
    // 只说第一道没过的闸门。四道全列会让按钮变成一段话，而处理本来就要一道一道来。
    const blocking = planning.readiness.find((gate) => !gate.passed);
    let hint = blocking ? gateBlockHint[blocking.key] : undefined;
    // 规则闸门底下压着两类问题：口径没量化（去规则维护）和项目数据缺口（去项目维护）。
    // 闸门自己已经按类型出不同的 issue，落点也要跟着分，否则会把人带到无事可做的页面。
    if (blocking?.key === "rules" && blocking.issues.some((issue) => issue.id === "rules-data-gap")) {
      hint = { text: "客户基础数据需补齐", view: "projectInput", params: { section: "projectTable" } };
    }
    return {
      className: "danger",
      disabled: true,
      label: hint ? `暂不可生成：${hint.text}` : "暂不可生成：准备闸门未通过",
      detail: blocking?.summary,
      target: hint ? { view: hint.view, params: hint.params ?? {} } : undefined
    };
  }
  if (!run.audit.publishable) {
    // publishable 只看 ruleGap 和硬冲突。四道闸门都过时 ruleGap 必为 0
    // （规则闸门本身就要求它为 0），所以这里实际只会由时间冲突触发；
    // ruleGap 那一支是防御性的，保留但不写死成「检查口径」——
    // audit.ruleGap 把项目数据缺口也算在内，说成口径问题会把人带错地方，
    // 因此指回发布前待办，那份清单按类型分得准。
    if (run.audit.hardConflicts) {
      return {
        className: "danger",
        disabled: true,
        label: "暂不可生成：存在时间冲突",
        detail: `${run.audit.hardConflicts} 处时间冲突需要处理`,
        target: { view: "schedule", params: { filter: "issues", section: "scheduleMatrix" } }
      };
    }
    return {
      className: "danger",
      disabled: true,
      label: "暂不可生成：仍有阻断项",
      detail: `${run.audit.ruleGap} 个项目的检查口径或基础数据待补齐`,
      target: { view: "readiness", params: {} }
    };
  }
  if (run.audit.pendingManual) {
    return {
      className: "warn",
      disabled: false,
      label: "可生成正式计划（还有待人工项）",
      detail: `${run.audit.pendingManual} 项待人工确认，不阻断发布`
    };
  }
  return {
    className: "primary",
    disabled: false,
    label: "可生成正式计划"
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
          // 时间冲突原先走这条 else 分支，标签是「查看提示」——而它是阻断发布的硬问题，
          // 说成「提示」既不准确，也让人以为看看就行。
          : issue.kind === "time_conflict"
            ? "处理冲突"
            : "确认接受";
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
