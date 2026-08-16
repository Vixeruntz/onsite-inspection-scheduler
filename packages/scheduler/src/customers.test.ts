import { describe, expect, it } from "vitest";
import type { Project, SchedulingRun } from "@inspection/domain";
import { createAcceptanceFixture } from "./acceptance-fixtures.js";
import { buildCustomerAggregates, buildCustomerIndex, customerKeyOf } from "./customers.js";
import { generateRun } from "./scheduler.js";

const now = "2026-05-29T08:00:00.000Z";
const period = { year: 2026, scope: "full_year" as const };

/** 去掉每次运行都会变的随机 id，只比较业务内容。 */
const stableShape = (run: SchedulingRun) => ({
  audit: run.audit,
  tasks: [...run.tasks]
    .map(({ id, runId, ...task }) => task)
    .sort((a, b) =>
      `${a.projectId}|${a.checkType}|${a.occurrenceIndex}`.localeCompare(`${b.projectId}|${b.checkType}|${b.occurrenceIndex}`)
    ),
  logs: [...run.decisionLogs]
    .map(({ id, runId, taskId, chainPrev, chainNext, ...entry }) => entry)
    .sort((a, b) => `${a.projectId}|${a.step}|${a.ruleHit}`.localeCompare(`${b.projectId}|${b.step}|${b.ruleHit}`))
});

describe("customer as the unit of inspection", () => {
  it("treats each project as its own customer when names are unique", () => {
    const { projects } = createAcceptanceFixture();
    const aggregates = buildCustomerAggregates(projects);

    expect(aggregates).toHaveLength(projects.length);
    for (const aggregate of aggregates) {
      expect(aggregate.projectIds).toHaveLength(1);
      expect(aggregate.representativeProjectId).toBe(aggregate.projectIds[0]);
    }
  });

  it("produces byte-identical output to per-project scheduling on today's one-to-one data", () => {
    // 2026 样表的商业伙伴名称 100% 唯一，客户与项目一一对应。此时按客户聚合
    // 与按项目计算必须完全等价 —— 这条断言证明启用聚合是行为中性的。
    const { projects, people } = createAcceptanceFixture();
    const withCustomerNames = projects.map((project) => ({ ...project, customerName: project.name }));
    const withoutCustomerNames = projects.map((project) => ({ ...project, customerName: null }));

    const a = generateRun(period, withCustomerNames, { people, assigneePoolMode: "sampleMaintainers", now });
    const b = generateRun(period, withoutCustomerNames, { people, assigneePoolMode: "sampleMaintainers", now });

    expect(stableShape(a)).toEqual(stableShape(b));
  });

  it("falls back to the display name, then the id, when customerName is absent", () => {
    const base = createAcceptanceFixture().projects[0]!;
    expect(customerKeyOf({ ...base, customerName: "客户甲", name: "展示名" })).toBe("客户甲");
    expect(customerKeyOf({ ...base, customerName: null, name: "展示名" })).toBe("展示名");
    expect(customerKeyOf({ ...base, customerName: null, name: "" })).toBe(base.id);
  });
});

describe("a customer with several financings", () => {
  const twoFinancings = (): Project[] => {
    const base = createAcceptanceFixture().projects.find((project) => project.id === "T05")!;
    const shared = {
      ...base,
      customerName: "同一客户",
      groupId: null,
      groupName: null,
      partyType: "lessee" as const,
      customerType: "external" as const,
      industry: "other" as const,
      hospitalType: null,
      isNpl: false,
      isWarning: false,
      isSettledThisYear: false,
      isNewWithin1y: false
    };
    return [
      { ...shared, id: "C-1", name: "同一客户", projectName: "融资一", exposureBalance: 80_000_000, exposureInit: 80_000_000 },
      { ...shared, id: "C-2", name: "同一客户", projectName: "融资二", exposureBalance: 60_000_000, exposureInit: 60_000_000 }
    ];
  };

  it("sums the exposures of all financings when deciding the frequency tier", () => {
    const [aggregate] = buildCustomerAggregates(twoFinancings());
    // 单笔 8000万 和 6000万 各自落在 3000万–1亿 档；合计 1.4 亿属于 1–3 亿档。
    expect(aggregate!.projectIds).toEqual(["C-1", "C-2"]);
    expect(aggregate!.aggregatedProject.exposureBalance).toBe(140_000_000);
    expect(aggregate!.representativeProjectId).toBe("C-1");
  });

  it("schedules the customer once instead of once per financing", () => {
    const projects = twoFinancings();
    const run = generateRun(period, projects, { people: createAcceptanceFixture().people, assigneePoolMode: "sampleMaintainers", now });

    const onsite = run.tasks.filter((task) => task.checkType === "onsite" && task.status !== "exempted");
    const offsite = run.tasks.filter((task) => task.checkType === "offsite" && task.status !== "exempted");
    // 合计 1.4 亿 -> R11 每年 1 次现场；OFF-5 每年 1 次非现场。整个客户各一次，不是两次。
    expect(onsite).toHaveLength(1);
    expect(offsite).toHaveLength(1);
    // 任务全部挂在代表项目上
    expect(new Set(run.tasks.map((task) => task.projectId))).toEqual(new Set(["C-1"]));
  });

  it("explains on the other financings why they carry no task of their own", () => {
    const projects = twoFinancings();
    const run = generateRun(period, projects, { people: createAcceptanceFixture().people, assigneePoolMode: "sampleMaintainers", now });

    const explained = run.decisionLogs.find((entry) => entry.projectId === "C-2" && entry.ruleHit === "CUST-1");
    expect(explained).toBeTruthy();
    expect(explained!.result).toBe("pass");
    expect(explained!.reason).toContain("合并安排在项目 C-1");
    expect(explained!.output.coveredBy).toBe("C-1");
  });

  it("escalates the customer to the worst risk grade across its financings", () => {
    const [good, bad] = twoFinancings();
    const [aggregate] = buildCustomerAggregates([good!, { ...bad!, riskGrade: "substandard", isNpl: true }]);
    expect(aggregate!.aggregatedProject.isNpl).toBe(true);
    expect(aggregate!.aggregatedProject.riskGrade).toBe("substandard");
  });

  it("keeps the customer in scope while any financing still has exposure", () => {
    const [first, second] = twoFinancings();
    const [aggregate] = buildCustomerAggregates([{ ...first!, isSettledThisYear: true }, second!]);
    expect(aggregate!.aggregatedProject.isSettledThisYear).toBe(false);
  });

  it("indexes every financing back to its customer", () => {
    const index = buildCustomerIndex(twoFinancings());
    expect(index.byProjectId.get("C-2")?.representativeProjectId).toBe("C-1");
    expect(index.isRepresentative("C-1")).toBe(true);
    expect(index.isRepresentative("C-2")).toBe(false);
  });
});
