import type { PublishIssue, PublishIssueKind, Task } from "@inspection/domain";
import { describe, expect, it } from "vitest";
import { buildReleaseTodos, matrixTaskStatusLabel, releaseTodoFromIssue } from "./plan-status";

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
