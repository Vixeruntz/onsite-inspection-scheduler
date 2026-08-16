import type { Person, Project, Task } from "@inspection/domain";
import { describe, expect, it } from "vitest";
import { manualAssigneeFilterValue } from "./schedule-filters";
import type { ScheduleFilterState } from "./routing";
import {
  assigneeDisplayNameForTask,
  parseNumberList,
  personTypesForPerson,
  projectMatchesScheduleFilters,
  taskMatchesScheduleFilters,
  taskWithProjectMatchesScheduleFilters
} from "./schedule-model";

/**
 * 排期页筛选的语义边界。
 *
 * 筛选条的取值来自标签库而不是硬编码枚举，所以这里锁的是判定口径本身：
 * 「待人工」不是一个人、项目侧筛选要能通过任务侧命中、空筛选一律放行。
 */

const person = (overrides: Partial<Person> = {}): Person =>
  ({
    id: "person-1",
    name: "张三",
    dept: "资产管理部",
    specialTags: ["医疗健康客户检查"],
    pool: [],
    ...overrides
  }) as Person;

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

const project = (overrides: Partial<Project> = {}): Project =>
  ({
    id: "P-1",
    name: "项目",
    customerType: "external",
    bizType: "leaseback",
    ...overrides
  }) as Project;

const filters = (overrides: Partial<ScheduleFilterState> = {}): ScheduleFilterState => ({
  assignees: [],
  personTypes: [],
  customerTypes: [],
  bizTypes: [],
  checkTypes: [],
  ...overrides
});

const byId = new Map([["person-1", person()]]);
const byName = new Map([["张三", person()]]);
const allowed = new Set(["医疗健康客户检查", "直租业务检查"]);

describe("taskMatchesScheduleFilters", () => {
  it("空筛选放行全部任务", () => {
    expect(taskMatchesScheduleFilters(task(), byId, byName, filters(), allowed)).toBe(true);
  });

  it("按检查形式筛选只保留对应轴的任务", () => {
    const onsiteOnly = filters({ checkTypes: ["onsite"] });
    expect(taskMatchesScheduleFilters(task(), byId, byName, onsiteOnly, allowed)).toBe(true);
    expect(taskMatchesScheduleFilters(task({ checkType: "offsite" }), byId, byName, onsiteOnly, allowed)).toBe(false);
  });

  it("「待人工」筛的是没有负责人或需要人工处理的任务，不是某个人", () => {
    const manualFilter = filters({ assignees: [manualAssigneeFilterValue] });
    expect(taskMatchesScheduleFilters(task(), byId, byName, manualFilter, allowed)).toBe(false);
    expect(
      taskMatchesScheduleFilters(task({ status: "manual_needed" }), byId, byName, manualFilter, allowed)
    ).toBe(true);
    expect(
      taskMatchesScheduleFilters(
        task({ assigneeId: null, assigneeName: null } as Partial<Task>),
        byId,
        byName,
        manualFilter,
        allowed
      )
    ).toBe(true);
  });

  it("按人员类型筛选走人员的专项标签，且只认标签库里在用的标签", () => {
    expect(
      taskMatchesScheduleFilters(task(), byId, byName, filters({ personTypes: ["医疗健康客户检查"] }), allowed)
    ).toBe(true);
    expect(
      taskMatchesScheduleFilters(task(), byId, byName, filters({ personTypes: ["直租业务检查"] }), allowed)
    ).toBe(false);
  });
});

describe("projectMatchesScheduleFilters", () => {
  it("只按项目属性筛选时不需要任务命中", () => {
    expect(projectMatchesScheduleFilters(project(), [], byId, byName, filters({ bizTypes: ["leaseback"] }), allowed)).toBe(true);
    expect(projectMatchesScheduleFilters(project(), [], byId, byName, filters({ bizTypes: ["direct_lease"] }), allowed)).toBe(false);
  });

  it("带上人员/形式筛选后，项目要至少有一条任务命中才保留", () => {
    const onsiteOnly = filters({ checkTypes: ["onsite"] });
    expect(projectMatchesScheduleFilters(project(), [task({ checkType: "offsite" })], byId, byName, onsiteOnly, allowed)).toBe(false);
    expect(projectMatchesScheduleFilters(project(), [task(), task({ id: "t2", checkType: "offsite" })], byId, byName, onsiteOnly, allowed)).toBe(true);
  });

  it("单元格级筛选同时校验项目属性与任务属性", () => {
    const mixed = filters({ bizTypes: ["leaseback"], checkTypes: ["offsite"] });
    expect(taskWithProjectMatchesScheduleFilters(project(), task(), byId, byName, mixed, allowed)).toBe(false);
    expect(taskWithProjectMatchesScheduleFilters(project(), task({ checkType: "offsite" }), byId, byName, mixed, allowed)).toBe(true);
  });
});

describe("辅助口径", () => {
  it("负责人显示名优先取人员档案，取不到才回落到任务上的名字", () => {
    expect(assigneeDisplayNameForTask(task(), byId, byName)).toBe("张三");
    expect(assigneeDisplayNameForTask(task({ assigneeId: "unknown", assigneeName: "李四" }), byId, byName)).toBe("李四");
    expect(assigneeDisplayNameForTask(task({ assigneeId: null, assigneeName: null } as Partial<Task>), byId, byName)).toBe("待人工");
  });

  it("人员类型去重，并过滤掉不在标签库里的历史标签", () => {
    const p = person({ specialTags: ["医疗健康客户检查", "医疗健康客户检查", "已废弃标签"] });
    expect(personTypesForPerson(p, allowed)).toEqual(["医疗健康客户检查"]);
    expect(personTypesForPerson(null, allowed)).toEqual([]);
  });

  it("月份输入只接受 1~12 的整数", () => {
    expect(parseNumberList("1, 2 ,12")).toEqual([1, 2, 12]);
    expect(parseNumberList("0,13,abc,3.5,7")).toEqual([7]);
    expect(parseNumberList("")).toEqual([]);
  });
});
