import type { PublishIssue, PublishIssueKind, Task } from "@inspection/domain";
import { describe, expect, it } from "vitest";
import { buildReleaseTodos, issuesByProject, matrixTaskStatusLabel, projectTodoSummary, releaseStatus, releaseTodoFromIssue } from "./plan-status";

/**
 * 发布前待办的两条业务约束：
 * 1. 每条问题都必须能跳到「去哪儿改」，否则用户只看到一个数字却无从下手；
 * 2. 阻断 / 待人工 / 提示三档分组要和发布闸门的口径一致。
 */

const issue = (kind: PublishIssueKind, overrides: Partial<PublishIssue> = {}): PublishIssue => ({
  id: `issue-${kind}`,
  kind,
  severity: kind === "hint" ? "info" : kind === "manual_confirm" ? "warn" : "block",
  title: "标题",
  objectLabel: "对象",
  description: "描述",
  requiredAction: "处理",
  technicalRuleId: null,
  projectIds: [],
  projectNames: [],
  projectId: null,
  projectName: null,
  taskId: null,
  checkType: null,
  field: null,
  affectedProjectCount: 1,
  confirmOwner: null,
  ...overrides
});

const task = (overrides: Partial<Task> = {}): Task =>
  ({
    id: "task-1",
    projectId: "P-1",
    projectName: "项目",
    checkType: "onsite",
    occurrenceIndex: 1,
    status: "pending",
    isPlaced: true,
    assigneeId: "person-1",
    assigneeName: "张三",
    scheduledDate: "2026-03-02",
    endDate: "2026-03-06",
    ...overrides
  }) as Task;

describe("releaseTodoFromIssue", () => {
  it("待补口径跳到规则维护页并带上规则与草稿面板", () => {
    const todo = releaseTodoFromIssue(issue("rule_gap", { technicalRuleId: "P5", projectId: "P-1" }));
    expect(todo.group).toBe("block");
    expect(todo.actionLabel).toBe("补充检查口径");
    expect(todo.target.view).toBe("rulesInput");
    expect(todo.target.params).toMatchObject({ rule: "P5", project: "P-1", panel: "draft", section: "ruleIssues" });
  });

  it("项目数据缺口跳到项目维护页并定位到具体字段", () => {
    const todo = releaseTodoFromIssue(issue("project_data_gap", { projectId: "P-2", field: "memberCount" }));
    expect(todo.group).toBe("block");
    expect(todo.target.view).toBe("projectInput");
    expect(todo.target.params).toMatchObject({ project: "P-2", field: "memberCount", section: "projectTable" });
  });

  it("人工确认跳到排期页的人工队列，且不计为阻断", () => {
    const todo = releaseTodoFromIssue(issue("manual_confirm", { projectId: "P-3", taskId: "task-9" }));
    expect(todo.group).toBe("manual");
    expect(todo.target.view).toBe("schedule");
    expect(todo.target.params).toMatchObject({ filter: "manual", task: "task-9", section: "manualQueue" });
  });

  it("时间冲突落到排期矩阵并带 issues 筛选", () => {
    const todo = releaseTodoFromIssue(issue("time_conflict", { taskId: "task-7" }));
    expect(todo.group).toBe("block");
    expect(todo.target.view).toBe("schedule");
    expect(todo.target.params).toMatchObject({ filter: "issues", section: "scheduleMatrix" });
  });

  it("提示类问题只进提示组，不挡发布", () => {
    expect(releaseTodoFromIssue(issue("hint")).group).toBe("hint");
  });

  it("影响多个项目时用项目数而不是单个项目名做说明", () => {
    expect(releaseTodoFromIssue(issue("rule_gap", { affectedProjectCount: 12 })).meta).toBe("影响 12 个项目");
    expect(releaseTodoFromIssue(issue("rule_gap", { projectName: "甲公司" })).meta).toBe("项目：甲公司");
  });

  it("每条问题都能生成待办，数量不丢", () => {
    const kinds: PublishIssueKind[] = ["rule_gap", "project_data_gap", "manual_confirm", "time_conflict", "hint"];
    const todos = buildReleaseTodos({ runId: "run-1", summary: {} as never, issues: kinds.map((kind) => issue(kind)) });
    expect(todos).toHaveLength(kinds.length);
    expect(todos.every((todo) => Boolean(todo.actionLabel && todo.target.view))).toBe(true);
  });
});

describe("matrixTaskStatusLabel", () => {
  it("只要有一条待人工，整行按待人工确认呈现", () => {
    expect(matrixTaskStatusLabel("pass", [task(), task({ id: "task-2", status: "manual_needed" })])).toBe("待人工确认");
  });

  it("全部免检才叫不安排，部分免检要显式区分", () => {
    const exempted = task({ status: "exempted" });
    expect(matrixTaskStatusLabel("pass", [exempted])).toBe("人工确认不安排");
    expect(matrixTaskStatusLabel("pass", [exempted, task({ id: "task-2" })])).toBe("部分不安排");
  });

  it("任务全部排入时优先显示已排入，而不是规则层的 pass", () => {
    expect(matrixTaskStatusLabel("pass", [task(), task({ id: "task-2" })])).toBe("已排入");
  });

  it("没有任务时回落到规则层结论", () => {
    expect(matrixTaskStatusLabel("excluded", [])).toBe("免检");
    expect(matrixTaskStatusLabel("block", [])).toBe("阻断");
  });
});

describe("projectTodoSummary", () => {
  const readiness = (status: "ready" | "excluded" | "missing_fields") => ({
    status,
    statusLabel: status === "excluded" ? "本年免检" : "可排期",
    frequencyBasis: "IN-1 零敞口项目不纳入检查"
  });

  it("没有待办且免检时说「本年免检」，不能显示成已就绪", () => {
    const todo = projectTodoSummary([], readiness("excluded"));
    expect(todo.label).toBe("本年免检");
    expect(todo.tone).toBe("muted");
    expect(todo.actions).toHaveLength(0);
  });

  it("没有待办且不免检时说已就绪", () => {
    expect(projectTodoSummary([], readiness("ready")).label).toBe("已就绪");
  });

  it("同类多条要标出条数", () => {
    const todo = projectTodoSummary([issue("manual_confirm"), issue("manual_confirm", { id: "b" })], readiness("ready"));
    expect(todo.label).toBe("待人工确认 2 项");
  });

  it("阻断类优先于待人工，但另一类也要提示，避免处理完一类以为就完了", () => {
    const todo = projectTodoSummary([issue("manual_confirm"), issue("project_data_gap", { id: "b" })], readiness("ready"));
    expect(todo.label).toBe("待补客户数据");
    expect(todo.detail).toContain("待人工确认");
    expect(todo.actions).toHaveLength(2);
  });

  it("每一类都给出落点，且落点与发布前待办一致", () => {
    const todo = projectTodoSummary([issue("rule_gap", { technicalRuleId: "R15" })], readiness("ready"));
    expect(todo.actions[0]?.target.view).toBe("rulesInput");
    expect(todo.actions[0]?.target.params).toMatchObject({ rule: "R15", panel: "draft" });
  });

  it("制度未量化的口径要带上确认人", () => {
    const owner = { role: "asset_management_head" as const, roleLabel: "资产管理部负责人", personId: "p1", personName: "徐珺" };
    const todo = projectTodoSummary([issue("manual_confirm", { confirmOwner: owner })], readiness("ready"));
    expect(todo.owner).toBe("资产管理部负责人 · 徐珺");
  });

  it("口径类待办跨项目聚合，每个受影响项目都要出现", () => {
    const board = { runId: "r", summary: {} as never, issues: [issue("rule_gap", { projectIds: ["P-1", "P-2"] })] };
    const byProject = issuesByProject(board);
    expect(byProject.get("P-1")).toHaveLength(1);
    expect(byProject.get("P-2")).toHaveLength(1);
  });
});

describe("releaseStatus", () => {
  const gate = (key: string, passed: boolean, summary = "") => ({ key, label: key, status: passed ? "ready" : "needs_attention", passed, summary, issues: [], updatedAt: "" });
  const planning = (gates: ReturnType<typeof gate>[]) =>
    ({ canGenerateOfficial: gates.every((g) => g.passed), readiness: gates }) as never;
  // publishable 在引擎里是算出来的（audit.ts），夹具照同一条式子给，
  // 否则会造出现实中不存在的组合，测出来的结论也就不作数。
  const run = (audit: Partial<{ ruleGap: number; hardConflicts: number; pendingManual: number }>) => {
    const merged = { ruleGap: 0, hardConflicts: 0, pendingManual: 0, ...audit };
    return { audit: { ...merged, publishable: merged.ruleGap === 0 && merged.hardConflicts === 0 } } as never;
  };
  const allPassed = [gate("projects", true), gate("people", true), gate("rules", true), gate("calendar", true)];

  it("闸门没过时说出是哪一道，并给出可点的落点", () => {
    const status = releaseStatus(
      run({}),
      planning([gate("projects", false, "年度项目池尚未冻结"), gate("people", true), gate("rules", true), gate("calendar", true)])
    );
    expect(status.label).toBe("暂不可生成：年度项目池需冻结");
    expect(status.target?.view).toBe("projectInput");
    expect(status.detail).toBe("年度项目池尚未冻结");
  });

  it("节假日闸门没过也要说清楚——它此前在界面上完全不可见", () => {
    const status = releaseStatus(run({}), planning([gate("projects", true), gate("people", true), gate("rules", true), gate("calendar", false)]));
    expect(status.label).toBe("暂不可生成：节假日安排需维护");
    // 节假日归到规则维护页——它是排期的基础数据，和检查口径同属「排期依据」
    expect(status.target?.view).toBe("rulesInput");
    expect(status.target?.params).toMatchObject({ section: "holidayCalendar" });
  });

  it("待人工项不阻断生成正式计划，且明说不阻断", () => {
    const status = releaseStatus(run({ pendingManual: 17 }), planning(allPassed));
    expect(status.disabled).toBe(false);
    expect(status.label).toBe("可生成正式计划（还有待人工项）");
    expect(status.detail).toContain("不阻断发布");
  });

  it("时间冲突落到排期矩阵，而不是笼统说闸门未过", () => {
    const status = releaseStatus(run({ hardConflicts: 2 }), planning(allPassed));
    expect(status.label).toBe("暂不可生成：存在时间冲突");
    expect(status.target?.params).toMatchObject({ filter: "issues" });
  });

  it("ruleGap 兜底不写成「检查口径」——它把项目数据缺口也算在内", () => {
    const status = releaseStatus(run({ ruleGap: 1 }), planning(allPassed));
    expect(status.label).toBe("暂不可生成：仍有阻断项");
    expect(status.detail).toContain("基础数据");
  });

  it("全部就绪时才说可生成正式计划", () => {
    expect(releaseStatus(run({}), planning(allPassed)).label).toBe("可生成正式计划");
  });
});
