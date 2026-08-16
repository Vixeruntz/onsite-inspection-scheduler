import { describe, expect, it } from "vitest";
import type { Person, Project } from "@inspection/domain";
import { availableWeeks } from "./calendar.js";
import { createAcceptanceFixture } from "./acceptance-fixtures.js";
import { DEFAULT_ONSITE_PER_WEEK, capacityOf, createGreedyTaskPlacer } from "./task-placer.js";

const weeks = availableWeeks(2026);
const project = () => createAcceptanceFixture().projects[0]!;

const person = (overrides: Partial<Person> = {}): Person => ({
  id: "p-1",
  name: "测试人员",
  baseCity: "深圳",
  dept: "资产管理部",
  specialTags: [],
  longTermGroupIds: [],
  longTermProjectIds: [],
  isActive: true,
  activeFrom: null,
  activeTo: null,
  pool: ["asset7"],
  ...overrides
});

const request = (assignee: Person | null, overrides: Partial<Parameters<ReturnType<typeof createGreedyTaskPlacer>["place"]>[0]> = {}) => ({
  project: project() as Project,
  assignee,
  targetMonth: 3,
  halfRequirement: null,
  notBefore: null,
  ...overrides
});

describe("greedy task placer", () => {
  it("only consumes capacity on commit, so a query does not poison later placements", () => {
    const placer = createGreedyTaskPlacer(weeks);
    const who = person();
    const first = placer.place(request(who))!;
    // 只查询不落位：同一周应仍然可选
    expect(placer.place(request(who))).toBe(first);
    placer.commit(who.id, first);
    placer.commit(who.id, first);
    // 落满 2 个之后才换周
    expect(placer.place(request(who))).not.toBe(first);
  });

  it("respects a per-person weekly limit", () => {
    const placer = createGreedyTaskPlacer(weeks);
    const who = person({ onsiteWeeklyLimit: 1 });
    const first = placer.place(request(who))!;
    placer.commit(who.id, first);
    expect(placer.place(request(who))).not.toBe(first);
  });

  it("skips months the person is unavailable", () => {
    const placer = createGreedyTaskPlacer(weeks);
    const who = person({ unavailableMonths: [3, 4] });
    const week = placer.place(request(who))!;
    expect(["03", "04"]).not.toContain(week.slice(5, 7));
  });

  it("stops once the annual week capacity is exhausted", () => {
    const placer = createGreedyTaskPlacer(weeks);
    const who = person({ annualOnsiteWeekCapacity: 2, onsiteWeeklyLimit: 1 });
    const first = placer.place(request(who))!;
    placer.commit(who.id, first);
    const second = placer.place(request(who))!;
    placer.commit(who.id, second);
    // 第 3 个需要占用第 3 个不同的周，已超出年度容量
    expect(placer.place(request(who))).toBeNull();
  });

  it("lets a person reuse an already-occupied week without spending new annual capacity", () => {
    const placer = createGreedyTaskPlacer(weeks);
    const who = person({ annualOnsiteWeekCapacity: 1 });
    const week = placer.place(request(who))!;
    placer.commit(who.id, week);
    // 同一周还能再接一个（每周上限 2），不消耗新的年度容量
    expect(placer.place(request(who))).toBe(week);
  });

  it("honours the half-year requirement and the two-year due date", () => {
    const placer = createGreedyTaskPlacer(weeks);
    const who = person();
    expect(Number(placer.place(request(who, { halfRequirement: "H2" }))!.slice(5, 7))).toBeGreaterThanOrEqual(7);
    const late = placer.place(request(who, { notBefore: "2026-09-01" }))!;
    expect(late >= "2026-09-01").toBe(true);
  });

  it("returns null rather than inventing a slot when nothing fits", () => {
    const placer = createGreedyTaskPlacer(weeks);
    const who = person({ unavailableMonths: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] });
    expect(placer.place(request(who))).toBeNull();
  });

  it("leaves capacities the business has not quantified out of the judgement", () => {
    // 月度上限的旧数值来自被推翻的时间模型；不给值就不参与判断，
    // 免得凭空的数字让任务无声地排不进去。
    const capacity = capacityOf(person());
    expect(capacity.weeklyLimit).toBe(DEFAULT_ONSITE_PER_WEEK);
    expect(capacity.monthlyLimit).toBeNull();
    expect(capacity.annualWeekCapacity).toBeNull();

    const constrained = capacityOf(person({ monthlyOnsiteLimit: 3, annualOnsiteWeekCapacity: 10 }));
    expect(constrained.monthlyLimit).toBe(3);
    expect(constrained.annualWeekCapacity).toBe(10);
  });

  it("enforces a monthly limit once the business supplies one", () => {
    const placer = createGreedyTaskPlacer(weeks);
    const who = person({ monthlyOnsiteLimit: 1 });
    const first = placer.place(request(who))!;
    placer.commit(who.id, first);
    const next = placer.place(request(who))!;
    expect(next.slice(5, 7)).not.toBe(first.slice(5, 7));
  });
});
