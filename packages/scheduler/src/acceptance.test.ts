import { describe, expect, it } from "vitest";
import type { SchedulingRun, Task } from "@inspection/domain";
import { createAcceptanceFixture } from "./acceptance-fixtures.js";
import { china2026HolidayCalendar, isCompleteWorkWeek } from "./calendar.js";
import { createDecisionExplanations } from "./decision-explanations.js";
import { createIssueBoard } from "./issue-board.js";
import { generateRuleSuggestions } from "./rule-suggestions.js";
import { defaultRuleSet } from "./rulesets.js";
import { adjustProjectTaskCount, generateRun, overrideDecision } from "./scheduler.js";
import { createTagCoverageSummary } from "./tag-coverage.js";

const now = "2026-05-29T08:00:00.000Z";
const period = { year: 2026, scope: "full_year" as const };

const createRun = () => {
  const fixture = createAcceptanceFixture();
  const run = generateRun(period, fixture.projects, {
    people: fixture.people,
    assigneePoolMode: "sampleMaintainers",
    now
  });
  return { ...fixture, run };
};

const logsForProject = (run: SchedulingRun, projectId: string) =>
  run.decisionLogs.filter((log) => log.projectId === projectId);

const frequencyLog = (run: SchedulingRun, projectId: string, checkType: "onsite" | "offsite" = "onsite") =>
  logsForProject(run, projectId).find((log) => log.step === "frequency" && log.inputs.checkType === checkType);

const scopeLog = (run: SchedulingRun, projectId: string) =>
  logsForProject(run, projectId).find((log) => log.step === "scope");

const assigneeLog = (run: SchedulingRun, projectId: string) =>
  logsForProject(run, projectId).find((log) => log.step === "assignee");

const tasksFor = (run: SchedulingRun, projectId: string) =>
  run.tasks.filter((task) => task.projectId === projectId);

const countTasks = (run: SchedulingRun, projectId: string, checkType: Task["checkType"]) =>
  tasksFor(run, projectId).filter((task) => task.checkType === checkType).length;

const tagCodesFor = (tagIds: string[] | undefined, tagLibrary: ReturnType<typeof createAcceptanceFixture>["tagLibrary"]) => {
  const byId = new Map(tagLibrary.map((tag) => [tag.id, tag.code]));
  return new Set((tagIds ?? []).map((id) => byId.get(id)).filter((code): code is string => Boolean(code)));
};

const expectRule = (run: SchedulingRun, projectId: string, ruleId: string) => {
  expect(frequencyLog(run, projectId)?.ruleHit).toBe(ruleId);
};

describe("acceptance matrix: project-person-rule-schedule", () => {
  it("covers the 25 business project scenarios with expected rules and task outputs", () => {
    const { run } = createRun();
    // 现场与非现场是两条独立的频次轴，各自命中各自的规则。
    // 非现场轴依据实施细则第十三条·非现场检查：集团/担保人(OFF-1)与不良类(OFF-2)不做，
    // 内部(OFF-3)与协同A(OFF-4)由部门确认，其余客户每年一次(OFF-5)。
    const expected = [
      { id: "T01", scope: "IN-1", rule: null, offsiteRule: null, onsite: 0, offsite: 0 },
      { id: "T02", scope: "IN-2", rule: null, offsiteRule: null, onsite: 0, offsite: 0 },
      { id: "T03", scope: "IN-3", rule: null, offsiteRule: null, onsite: 0, offsite: 0 },
      { id: "T04", scope: "IN-5", rule: "R10", offsiteRule: "OFF-5", onsite: 2, offsite: 1 },
      { id: "T05", scope: "IN-5", rule: "R11", offsiteRule: "OFF-5", onsite: 1, offsite: 1 },
      { id: "T06", scope: "IN-5", rule: "R12", offsiteRule: "OFF-5", onsite: 1, offsite: 1 },
      { id: "T07", scope: "IN-5", rule: "R15", offsiteRule: "OFF-5", onsite: 1, offsite: 1 },
      { id: "T08", scope: "IN-5", rule: "R3", offsiteRule: "OFF-3", onsite: 1, offsite: 1 },
      { id: "T09", scope: "IN-5", rule: "R4", offsiteRule: "OFF-4", onsite: 1, offsite: 1 },
      { id: "T10", scope: "IN-5", rule: "R5", offsiteRule: "OFF-5", onsite: 0, offsite: 1 },
      { id: "T11", scope: "IN-5", rule: "R10", offsiteRule: "OFF-5", onsite: 2, offsite: 1 },
      { id: "T12", scope: "IN-5", rule: "R7", offsiteRule: "OFF-5", onsite: 1, offsite: 1 },
      { id: "T13", scope: "IN-5", rule: "R8", offsiteRule: "OFF-1", onsite: 2, offsite: 0 },
      { id: "T14", scope: "IN-5", rule: "P5", offsiteRule: "OFF-1", onsite: 0, offsite: 0 },
      { id: "T15", scope: "IN-5", rule: "R11", offsiteRule: "OFF-1", onsite: 1, offsite: 0 },
      { id: "T16", scope: "IN-5", rule: "R11", offsiteRule: "OFF-5", onsite: 1, offsite: 1 },
      { id: "T17", scope: "IN-5", rule: "R1", offsiteRule: "OFF-5", onsite: 1, offsite: 1 },
      { id: "T18", scope: "IN-5", rule: "R2", offsiteRule: "OFF-2", onsite: 2, offsite: 0 },
      { id: "T19", scope: "IN-5", rule: "R9", offsiteRule: "OFF-1", onsite: 1, offsite: 0 },
      { id: "T20", scope: "IN-5", rule: "R13", offsiteRule: "OFF-1", onsite: 2, offsite: 0 },
      { id: "T21", scope: "IN-5", rule: "R6", offsiteRule: "OFF-5", onsite: 0, offsite: 1 },
      { id: "T22", scope: "IN-5", rule: "R7", offsiteRule: "OFF-5", onsite: 1, offsite: 1 },
      { id: "T23", scope: "IN-5", rule: "R11", offsiteRule: "OFF-1", onsite: 1, offsite: 0 },
      { id: "T24", scope: "IN-5", rule: "P7", offsiteRule: "OFF-5", onsite: 1, offsite: 1 },
      { id: "T25", scope: "IN-5", rule: "R0", offsiteRule: "OFF-5", onsite: 2, offsite: 1 }
    ];

    for (const item of expected) {
      expect(scopeLog(run, item.id)?.ruleHit).toBe(item.scope);
      if (item.rule) expectRule(run, item.id, item.rule);
      if (item.offsiteRule) expect(frequencyLog(run, item.id, "offsite")?.ruleHit).toBe(item.offsiteRule);
      expect(countTasks(run, item.id, "onsite")).toBe(item.onsite);
      expect(countTasks(run, item.id, "offsite")).toBe(item.offsite);
    }

    // 二维化的头号回归断言：集团与担保人检查对象的非现场恒为 0。
    // 拆轴前它们靠「集团规则顺带把非现场也定成 0」侥幸正确，拆轴后必须由 OFF-1 显式保证。
    for (const projectId of ["T13", "T14", "T15", "T19", "T20", "T23"]) {
      expect(frequencyLog(run, projectId, "offsite")?.ruleHit).toBe("OFF-1");
      expect(countTasks(run, projectId, "offsite")).toBe(0);
    }
    // 逾期(R0)、预警(R1)、能源豁免(R5) 的现场口径不再牵连非现场：三者都应有 1 次非现场。
    for (const projectId of ["T25", "T17", "T10"]) {
      expect(frequencyLog(run, projectId, "offsite")?.ruleHit).toBe("OFF-5");
      expect(countTasks(run, projectId, "offsite")).toBe(1);
    }

    const t04OnsiteHalves = new Set(tasksFor(run, "T04").filter((task) => task.checkType === "onsite").map((task) => task.scheduledDate!.slice(5, 7) <= "06" ? "H1" : "H2"));
    expect(t04OnsiteHalves).toEqual(new Set(["H1", "H2"]));
    const t06Onsite = tasksFor(run, "T06").find((task) => task.checkType === "onsite");
    expect(t06Onsite?.scheduledDate && t06Onsite.scheduledDate >= "2026-06-01").toBe(true);
    expect(tasksFor(run, "T12").find((task) => task.checkType === "onsite")?.scheduledDate?.slice(5, 7)).toBe("09");
    for (const task of run.tasks.filter((task) => task.checkType === "onsite" && task.scheduledDate)) {
      expect(isCompleteWorkWeek(task.scheduledDate, china2026HolidayCalendar)).toBe(true);
    }

    expect(run.audit.ruleGap).toBe(1);
    // 7 = 现场轴 5 项（T07/T08/T09/T17/T24）+ 非现场轴 2 项（T08 内部、T09 协同A 由部门确认）
    expect(run.audit.pendingManual).toBe(7);
    expect(run.conflicts.filter((conflict) => conflict.severity === "hard")).toHaveLength(0);
  });

  it("keeps tag normalization and publish issue board aligned with field truth", () => {
    const { projects, tagLibrary, run } = createRun();
    const projectById = new Map(projects.map((project) => [project.id, project]));
    const expectedTags: Record<string, string[]> = {
      T01: ["schedule.exempted", "exposure.balance.le_30m"],
      T02: ["schedule.exempted"],
      T03: ["schedule.exempted"],
      T07: ["schedule.manual_needed", "rule.asset_department_decides", "exposure.balance.le_30m"],
      T08: ["customer.internal", "schedule.manual_needed"],
      T09: ["customer.collab_a", "schedule.manual_needed"],
      T10: ["industry.energy", "energy.grid_connected", "energy.account_monitored", "energy.repay_clean_3y"],
      T13: ["party.group", "related_party.stock.gt_3"],
      T14: ["party.group", "related_party.stock.unknown", "schedule.publish_blocked"],
      T15: ["party.guarantor"],
      T16: ["biz.factoring"],
      T17: ["flag.warning", "schedule.manual_needed"],
      T18: ["risk.npl", "risk.substandard"],
      T19: ["party.group", "related_party.stock.le_3"],
      T20: ["party.group", "related_party.stock.le_3", "exposure.balance.gt_300m"],
      T21: ["hospital.public", "exposure.init.le_60m", "industry.healthcare"],
      T22: ["hospital.private", "industry.healthcare"],
      T23: ["party.guarantor"],
      T24: ["rule.asset_department_decides", "schedule.manual_needed"],
      T25: ["flag.overdue"]
    };

    for (const [projectId, codes] of Object.entries(expectedTags)) {
      const tagCodes = tagCodesFor(projectById.get(projectId)?.tagIds, tagLibrary);
      for (const code of codes) expect(tagCodes.has(code)).toBe(true);
    }
    for (const projectId of ["T01", "T02", "T03"]) {
      const tagCodes = tagCodesFor(projectById.get(projectId)?.tagIds, tagLibrary);
      expect(tagCodes.has("rule.asset_department_decides")).toBe(false);
      expect(tagCodes.has("schedule.publish_blocked")).toBe(false);
      expect(tagCodes.has("schedule.manual_needed")).toBe(false);
    }

    const issueBoard = createIssueBoard({ run, projects });
    expect(issueBoard.summary.rule_gap).toBe(0);
    expect(issueBoard.summary.project_data_gap).toBe(1);
    expect(issueBoard.summary.manual_confirm).toBe(7);
    expect(issueBoard.issues.find((issue) => issue.technicalRuleId === "P5")?.kind).toBe("project_data_gap");
    expect(issueBoard.issues.find((issue) => issue.projectId === "T08")?.kind).toBe("manual_confirm");
    expect(issueBoard.issues.find((issue) => issue.projectId === "T17")?.kind).toBe("manual_confirm");

    const coverage = createTagCoverageSummary({ projects, people: createAcceptanceFixture().people, run, tagLibrary });
    expect(coverage.projectTagCoverageRate).toBeGreaterThan(0);
    expect(coverage.missingFields.find((item) => item.recordId === "T14" && item.field === "memberCount")).toBeTruthy();
    expect(coverage.ruleHitDistribution.P5).toBe(1);
  });

  it("uses the intended assignee matching priorities across people dimensions", () => {
    const { run } = createRun();
    // 陈启明 的档案把 T04 列为长期负责项目。修复前 ownership_project 根本不在
    // 默认匹配链里，这一步从未执行，T04 是靠负荷均衡碰巧落到同一个人身上的。
    expect(assigneeLog(run, "T04")?.reason).toBe("A-1 长期负责项目");
    expect(assigneeLog(run, "T04")?.output.assigneeName).toBe("陈启明");
    expect(assigneeLog(run, "T05")?.reason).toBe("A-2 直租专员");
    expect(assigneeLog(run, "T05")?.output.assigneeName).toBe("沈嘉宁");
    expect(assigneeLog(run, "T13")?.reason).toBe("A-1 长期负责集团");
    expect(assigneeLog(run, "T13")?.output.assigneeName).toBe("周闻达");
    expect(assigneeLog(run, "T15")?.reason).toBe("A-1 长期负责集团");
    expect(assigneeLog(run, "T18")?.reason).toBe("A-2 问题项目专员");
    expect(assigneeLog(run, "T18")?.output.assigneeName).toBe("赵明川");
    expect(assigneeLog(run, "T19")?.reason).toBe("A-1 长期负责集团");
    expect(assigneeLog(run, "T20")?.reason).toBe("A-1 长期负责集团");
    expect(assigneeLog(run, "T14")?.reason).toBe("A-1 同集团原维护人");
    expect(assigneeLog(run, "T11")?.reason).toBe("A-4 负荷参考");
  });

  it("proves every current rule id has at least one final-output effectiveness row", () => {
    const { run, projects, tagLibrary } = createRun();
    const projectById = new Map(projects.map((project) => [project.id, project]));
    const coveredRules = new Set(
      run.decisionLogs
        .filter((log) => (log.step === "scope" || log.step === "frequency") && Boolean(log.ruleHit))
        .map((log) => log.ruleHit!)
    );
    expect([...defaultRuleSet.rules.map((rule) => rule.id).filter((ruleId) => !coveredRules.has(ruleId))]).toEqual([]);

    const effectivenessRows = projects.map((project) => {
      const ruleId = frequencyLog(run, project.id)?.ruleHit ?? scopeLog(run, project.id)?.ruleHit ?? "无";
      const issue = createIssueBoard({ run, projects }).issues.find((item) => item.projectId === project.id);
      const tags = tagCodesFor(projectById.get(project.id)?.tagIds, tagLibrary);
      return {
        projectId: project.id,
        ruleId,
        tags,
        onsite: countTasks(run, project.id, "onsite"),
        offsite: countTasks(run, project.id, "offsite"),
        assigneeReason: assigneeLog(run, project.id)?.reason ?? "无",
        outcome:
          issue?.kind ??
          (scopeLog(run, project.id)?.result === "excluded"
            ? "exempted"
            : tasksFor(run, project.id).some((task) => task.status === "manual_needed")
              ? "manual_needed"
              : "scheduled")
      };
    });

    expect(effectivenessRows.some((row) => row.projectId === "T01" && row.outcome === "exempted")).toBe(true);
    expect(effectivenessRows.some((row) => row.projectId === "T08" && row.outcome === "manual_confirm")).toBe(true);
    expect(effectivenessRows.some((row) => row.projectId === "T21" && row.ruleId === "R6" && row.outcome === "scheduled")).toBe(true);
    expect(effectivenessRows.some((row) => row.projectId === "T14" && row.ruleId === "P5" && row.outcome === "project_data_gap")).toBe(true);
    expect(effectivenessRows.some((row) => row.projectId === "T24" && row.ruleId === "P7" && row.tags.has("rule.asset_department_decides"))).toBe(true);
    expect(effectivenessRows.some((row) => row.assigneeReason === "A-1 长期负责集团")).toBe(true);
    expect(effectivenessRows.some((row) => row.assigneeReason === "A-2 直租专员")).toBe(true);
    expect(effectivenessRows.some((row) => row.assigneeReason === "A-2 问题项目专员")).toBe(true);
    expect(effectivenessRows.some((row) => row.assigneeReason === "A-3 Excel原维护人")).toBe(true);
    expect(effectivenessRows.some((row) => row.assigneeReason === "A-4 负荷参考")).toBe(true);
  });

  it("proves pending actions are operable and change audit/output semantics", () => {
    const { run } = createRun();
    const manualTask = tasksFor(run, "T08").find((task) => task.status === "manual_needed")!;
    const skipped = overrideDecision(run, manualTask.id, "manualDisposition", "skip", "验收：本年不安排检查");
    expect(skipped.audit.pendingManual).toBe(run.audit.pendingManual - 1);
    expect(skipped.tasks.find((task) => task.id === manualTask.id)?.status).toBe("exempted");

    const reopened = overrideDecision(skipped, manualTask.id, "manualDisposition", "reopen", "验收：重新安排检查");
    expect(reopened.audit.pendingManual).toBe(run.audit.pendingManual);
    const dated = overrideDecision(reopened, manualTask.id, "scheduledDate", "2026-08-03", "验收：安排检查日期");
    const arranged = overrideDecision(dated, manualTask.id, "assigneeId", "qa-maintainer", "验收：安排负责人");
    const arrangedTask = arranged.tasks.find((task) => task.id === manualTask.id)!;
    expect(arrangedTask.status).toBe("pending");
    expect(arrangedTask.isPlaced).toBe(true);
    expect(arranged.audit.pendingManual).toBe(run.audit.pendingManual - 1);
    expect(arranged.decisionLogs.filter((log) => log.step === "override")).toHaveLength(4);
  });

  it("keeps rule suggestions, drafts, simulations, and submitted rule coverage deterministic", () => {
    const { projects, run } = createRun();
    const suggestions = generateRuleSuggestions({ run, projects, existingDrafts: [], now });
    expect(suggestions.batch.summary.generatedDrafts).toBe(0);
    expect(suggestions.batch.summary.manualSuggestions).toBe(7);
    expect(suggestions.batch.summary.skipped).toBe(0);
    expect(suggestions.drafts).toEqual([]);
    // T08/T09 各出现两次：现场轴和非现场轴都需要部门确认，是两件独立的待办。
    expect(suggestions.batch.manualSuggestions.map((item) => item.projectId).sort()).toEqual(
      ["T07", "T08", "T08", "T09", "T09", "T17", "T24"]
    );

    const t07Task = tasksFor(run, "T07")[0]!;
    const withOffsite = adjustProjectTaskCount(run, projects.find((project) => project.id === "T07")!, "offsite", 1, "验收：小额项目人工增加非现场");
    expect(countTasks(withOffsite, "T07", "offsite")).toBe(1);
    const changedType = overrideDecision(withOffsite, t07Task.id, "checkType", "offsite", "验收：调整检查形式");
    expect(tasksFor(changedType, "T07").filter((task) => task.checkType === "offsite")).toHaveLength(2);
  });

  it("has a complete business-readable decision chain for every in-scope project", () => {
    const { projects, run } = createRun();
    for (const project of projects.filter((item) => scopeLog(run, item.id)?.result !== "excluded")) {
      const explanations = createDecisionExplanations({
        project,
        logs: logsForProject(run, project.id),
        tasks: tasksFor(run, project.id),
        conflicts: run.conflicts
      });
      expect(explanations.length).toBeGreaterThanOrEqual(2);
      for (const explanation of explanations) {
        expect(explanation.businessQuestion).toBeTruthy();
        expect(explanation.businessAnswer).toBeTruthy();
        expect(explanation.trace.rawLog.projectId).toBe(project.id);
      }
    }
  });

  it("detects hard conflicts when manual overrides create an impossible same-person same-week plan", () => {
    const { run } = createRun();
    const onsiteTasks = run.tasks.filter((task) => task.checkType === "onsite" && task.assigneeId);
    const first = onsiteTasks[0]!;
    const movable = onsiteTasks.filter(
      (task) => task.id !== first.id && (task.assigneeId !== first.assigneeId || task.scheduledDate !== first.scheduledDate)
    );
    expect(movable.length).toBeGreaterThanOrEqual(2);

    // 业务口径是一人一周可做 2 个现场检查，所以挪进来第 2 个不算冲突……
    const moveInto = (current: typeof run, task: (typeof onsiteTasks)[number]) => {
      const withAssignee = overrideDecision(current, task.id, "assigneeId", first.assigneeId, "验收：制造同人同周冲突");
      return overrideDecision(withAssignee, task.id, "scheduledDate", first.scheduledDate!, "验收：制造同人同周冲突");
    };
    const twoInWeek = moveInto(run, movable[0]!);
    expect(twoInWeek.conflicts.some((conflict) => conflict.kind === "H-4")).toBe(false);

    // ……挪进第 3 个才超出每周上限，触发硬冲突。
    const threeInWeek = moveInto(twoInWeek, movable[1]!);
    expect(threeInWeek.conflicts.some((conflict) => conflict.kind === "H-4" && conflict.severity === "hard")).toBe(true);
  });

  it("runs a 300+ project performance smoke without breaking audit consistency", () => {
    const { projects, people } = createAcceptanceFixture();
    const bigProjects = Array.from({ length: 320 }, (_, index) => {
      const source = projects[index % projects.length]!;
      return {
        ...source,
        id: `P-${String(index + 1).padStart(3, "0")}`,
        name: `${source.name}-${index + 1}`,
        groupId: source.groupId ? `${source.groupId}-${Math.floor(index / projects.length)}` : source.groupId
      };
    });
    const startedAt = Date.now();
    const run = generateRun(period, bigProjects, { people, assigneePoolMode: "sampleMaintainers", now });
    const durationMs = Date.now() - startedAt;
    const issueBoard = createIssueBoard({ run, projects: bigProjects });
    const blockingAffectedCount = issueBoard.issues
      .filter((issue) => issue.kind === "rule_gap" || issue.kind === "project_data_gap")
      .reduce((sum, issue) => sum + issue.affectedProjectCount, 0);
    const manualAffectedCount = issueBoard.issues
      .filter((issue) => issue.kind === "manual_confirm")
      .reduce((sum, issue) => sum + issue.affectedProjectCount, 0);
    expect(durationMs).toBeLessThan(2_000);
    expect(blockingAffectedCount).toBe(run.audit.ruleGap);
    expect(manualAffectedCount).toBe(run.audit.pendingManual);
  });
});
