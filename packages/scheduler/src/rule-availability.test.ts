import { describe, expect, it } from "vitest";
import type { Project } from "@inspection/domain";
import { createAcceptanceFixture } from "./acceptance-fixtures.js";
import { createRuleAvailabilityReport, ruleConditionFields } from "./rule-availability.js";
import { resolveConfirmOwner } from "./confirm-owners.js";
import { createIssueBoard } from "./issue-board.js";
import { assetPeople } from "./people.js";
import { generateRun } from "./scheduler.js";

const now = "2026-05-29T08:00:00.000Z";
const period = { year: 2026, scope: "full_year" as const };

const buildRun = (projects: Project[]) =>
  generateRun(period, projects, { people: createAcceptanceFixture().people, assigneePoolMode: "sampleMaintainers", now });

describe("rule availability", () => {
  it("collects every field a rule condition depends on", () => {
    expect([
      ...ruleConditionFields({
        all: [
          { field: "industry", op: "=", value: "energy" },
          { any: [{ field: "gridConnected", op: "=", value: true }, { not: { field: "repayClean3y", op: "=", value: false } }] }
        ]
      })
    ].sort()).toEqual(["gridConnected", "industry", "repayClean3y"]);
  });

  it("separates rules that genuinely matched nothing from rules that cannot fire at all", () => {
    const { projects } = createAcceptanceFixture();
    const report = createRuleAvailabilityReport({ projects, run: buildRun(projects) });

    expect(report.checkedRules).toBeGreaterThan(0);
    expect(report.activeRules).toBeGreaterThan(0);
    for (const item of report.unusableRules) expect(item.hitCount).toBe(0);
    for (const item of report.unmatchedRules) expect(item.hitCount).toBe(0);
    // 一条规则不可能同时属于两类
    const unusable = new Set(report.unusableRules.map((item) => item.ruleId));
    expect(report.unmatchedRules.some((item) => unusable.has(item.ruleId))).toBe(false);
  });

  it("flags a rule whose source column is entirely absent", () => {
    const { projects } = createAcceptanceFixture();
    // 清空能源三项，模拟导入源缺少这几列
    const stripped = projects.map((project) => ({
      ...project,
      gridConnected: null,
      accountMonitored: null,
      repayClean3y: null
    }));
    const report = createRuleAvailabilityReport({ projects: stripped, run: buildRun(stripped) });
    const r5 = report.unusableRules.find((item) => item.ruleId === "R5");

    expect(r5?.status).toBe("missing_fields");
    expect(r5?.missingFields).toEqual(expect.arrayContaining(["gridConnected", "accountMonitored", "repayClean3y"]));
    expect(r5?.message).toContain("永远不会命中");
    expect(r5?.severity).toBe("warn");
  });

  it("flags a boolean column that the importer defaulted to a single value", () => {
    const { projects } = createAcceptanceFixture();
    // isOverdue 全 false：看起来有值，实际是导入时没有这一列被填了默认值。
    const stripped = projects.map((project) => ({ ...project, isOverdue: false }));
    const report = createRuleAvailabilityReport({ projects: stripped, run: buildRun(stripped) });
    const r0 = report.unusableRules.find((item) => item.ruleId === "R0");

    expect(r0?.status).toBe("constant_fields");
    expect(r0?.constantFields).toContain("isOverdue");
    expect(r0?.message).toContain("只有一种取值");
  });

  it("does not flag a rule whose fields vary but simply matches no project", () => {
    const { projects } = createAcceptanceFixture();
    // exposureBalance 有区分度，IN-1（敞口≤0）没命中只是因为没有零敞口项目。
    const withExposure = projects.map((project, index) => ({
      ...project,
      exposureBalance: 10_000_000 * (index + 1)
    }));
    const report = createRuleAvailabilityReport({ projects: withExposure, run: buildRun(withExposure) });

    expect(report.unusableRules.some((item) => item.ruleId === "IN-1")).toBe(false);
    const in1 = report.unmatchedRules.find((item) => item.ruleId === "IN-1");
    expect(in1?.status).toBe("no_match");
    expect(in1?.suggestedAction).toBe("无需处理。");
  });

  it("reports field coverage so operators can see what the import actually delivered", () => {
    const { projects } = createAcceptanceFixture();
    const report = createRuleAvailabilityReport({ projects, run: buildRun(projects) });
    const customerType = report.fieldCoverage.find((entry) => entry.field === "customerType");

    expect(customerType?.rate).toBe(100);
    expect(customerType?.distinctValues).toBeGreaterThan(1);
    expect(customerType?.constant).toBe(false);
  });
});

describe("confirm owner roles", () => {
  it("routes 制度未量化口径 to the asset management head, resolved by role not by name", () => {
    const { projects, people } = createAcceptanceFixture();
    const run = generateRun(period, projects, { people, assigneePoolMode: "sampleMaintainers", now });
    const board = createIssueBoard({ run, projects, people: assetPeople });

    const r15 = board.issues.find((issue) => issue.technicalRuleId === "R15");
    expect(r15?.confirmOwner?.role).toBe("asset_management_head");
    expect(r15?.confirmOwner?.roleLabel).toBe("资产管理部负责人");
    expect(r15?.confirmOwner?.personName).toBe("徐珺");
    expect(r15?.confirmOwner?.personId).toBe("asset-001");
  });

  it("routes 部门确认 items to the business department instead", () => {
    const { projects, people } = createAcceptanceFixture();
    const run = generateRun(period, projects, { people, assigneePoolMode: "sampleMaintainers", now });
    const board = createIssueBoard({ run, projects, people: assetPeople });

    for (const ruleId of ["R3", "R4", "OFF-3", "OFF-4"]) {
      const issue = board.issues.find((item) => item.technicalRuleId === ruleId);
      if (issue) expect(issue.confirmOwner?.role).toBe("business_department");
    }
  });

  it("follows the role when the holder changes, without touching any rule", () => {
    const reassigned = assetPeople.map((person) =>
      person.name === "徐珺"
        ? { ...person, responsibilityRoles: (person.responsibilityRoles ?? []).filter((role) => role !== "asset_management_head") }
        : person.name === "严浩"
          ? { ...person, responsibilityRoles: [...(person.responsibilityRoles ?? []), "asset_management_head"] }
          : person
    );
    expect(resolveConfirmOwner("asset_management_head", reassigned).personName).toBe("严浩");
    expect(resolveConfirmOwner("asset_management_head", assetPeople).personName).toBe("徐珺");
  });

  it("leaves 硬冲突 without a confirm owner — it is not an unquantified policy item", () => {
    const { projects, people } = createAcceptanceFixture();
    const run = generateRun(period, projects, { people, assigneePoolMode: "sampleMaintainers", now });
    const board = createIssueBoard({ run, projects, people: assetPeople });
    for (const issue of board.issues.filter((item) => item.kind === "time_conflict" || item.kind === "hint")) {
      expect(issue.confirmOwner).toBeNull();
    }
  });
});
