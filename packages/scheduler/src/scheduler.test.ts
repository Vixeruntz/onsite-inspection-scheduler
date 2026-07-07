import { describe, expect, it } from "vitest";
import type { Person, Project } from "@inspection/domain";
import { createDemoWorkspace, demoProjects } from "./sample-data.js";
import { china2026HolidayCalendar, isCompleteWorkWeek } from "./calendar.js";
import { evaluateCondition } from "./rule-engine.js";
import { generateRun, isRunLocked, latestRunEndDate, overrideDecision, publish } from "./scheduler.js";
import { businessRuleByTechnicalId, evidenceForRule } from "./business-rules.js";
import { defaultRuleSet } from "./rulesets.js";
import {
  applyPersonTagIds,
  applyProjectTagIds,
  defaultTagLibrary,
  extendTagLibraryWithRelationships,
  syncPersonTags,
  syncProjectTags,
  tagIdsByCodes,
  tagNamesByIds,
  validateTagLibrary
} from "./tags.js";
import { pickAssignee } from "./people.js";
import { createDecisionExplanations } from "./decision-explanations.js";
import { createRuleSystemMap, createTagTaxonomy } from "./rule-system.js";
import { applyRuleDecisionDrafts, createRuleDecisionDraft } from "./rule-drafts.js";
import { generateRuleSuggestions } from "./rule-suggestions.js";
import { createTagCoverageSummary } from "./tag-coverage.js";
import { createPlanningYearWorkspace } from "./planning.js";
import { rowToProject } from "./importer.js";
import { createIssueBoard } from "./issue-board.js";

describe("rule condition AST", () => {
  it("supports nested all/any/not and comparison operators", () => {
    const ctx = {
      exposureBalance: 120,
      customerType: "external",
      hospitalType: null
    } as never;

    expect(
      evaluateCondition(ctx, {
        all: [
          { field: "exposureBalance", op: ">", value: 100 },
          {
            any: [
              { field: "customerType", op: "=", value: "external" },
              { field: "hospitalType", op: "not_null" }
            ]
          },
          { not: { field: "customerType", op: "=", value: "internal" } }
        ]
      })
    ).toBe(true);
  });
});

describe("scheduler pipeline", () => {
  it("treats small external and manual items as reminders instead of rule blockers", () => {
    const run = generateRun({ year: 2026, scope: "full_year" }, demoProjects, {
      now: "2026-05-29T08:00:00.000Z"
    });
    expect(run.audit.ruleGap).toBe(0);
    expect(run.audit.pendingManual).toBe(3);
    expect(run.audit.publishable).toBe(true);
    const published = publish(run);
    expect(published.status).toBe("published");
    expect(published.reviewStatus).toBe("reviewed");
    expect(published.reviewedAt).toBeTruthy();
  });

  it("keeps R3 manual-needed publish semantics separate from RULE_GAP", () => {
    const internalOnly = demoProjects.filter((project) => project.id === "P007");
    const run = generateRun({ year: 2026, scope: "full_year" }, internalOnly, {
      now: "2026-05-29T08:00:00.000Z"
    });
    expect(run.audit.ruleGap).toBe(0);
    expect(run.audit.pendingManual).toBeGreaterThan(0);
    expect(run.decisionLogs.find((log) => log.step === "frequency")?.result).toBe("warn");
  });

  it("keeps manual configuration items out of rule-gap and time-conflict semantics", () => {
    const run = generateRun({ year: 2026, scope: "full_year" }, demoProjects, {
      now: "2026-05-29T08:00:00.000Z"
    });
    const manualProjectIds = new Set(["P006", "P007", "P003"]);
    expect(run.tasks.filter((task) => manualProjectIds.has(task.projectId)).every((task) => task.status === "manual_needed")).toBe(true);
    expect(run.conflicts.some((conflict) => conflict.kind === "RULE_GAP")).toBe(false);
    expect(run.audit.pendingManual).toBe(3);
  });

  it("places onsite tasks on complete work weeks only", () => {
    const eligible = demoProjects.filter((project) => ["P001", "P002", "P004", "P005"].includes(project.id));
    const run = generateRun({ year: 2026, scope: "full_year" }, eligible, {
      now: "2026-05-29T08:00:00.000Z"
    });
    const onsite = run.tasks.filter((task) => task.checkType === "onsite" && task.scheduledDate);
    expect(onsite.length).toBeGreaterThan(0);
    for (const task of onsite) {
      expect(isCompleteWorkWeek(task.scheduledDate!, china2026HolidayCalendar)).toBe(true);
    }
  });

  it("uses the new annual onsite rule for 3000万到1亿外部项目", () => {
    const base = demoProjects.find((project) => project.id === "P001")!;
    const r12Project = {
      ...base,
      id: "PX-R12",
      name: "较小敞口年度检查",
      groupId: null,
      groupName: null,
      partyType: "lessee" as const,
      customerType: "external" as const,
      industry: "other" as const,
      hospitalType: null,
      bizType: "leaseback" as const,
      isWarning: false,
      isNpl: false,
      isSettledThisYear: false,
      isNewWithin1y: false,
      exposureBalance: 60_000_000,
      exposureInit: 60_000_000
    };

    const dueThisYear = generateRun({ year: 2026, scope: "full_year" }, [{ ...r12Project, lastOnsiteDate: "2024-06-01" }], {
      now: "2026-05-29T08:00:00.000Z"
    });
    const onsite = dueThisYear.tasks.find((task) => task.checkType === "onsite");
    expect(onsite?.scheduledDate).toBeTruthy();
    expect(dueThisYear.decisionLogs.find((log) => log.step === "frequency")?.ruleHit).toBe("R12");

    const notDue = generateRun({ year: 2026, scope: "full_year" }, [{ ...r12Project, lastOnsiteDate: "2025-01-01" }], {
      now: "2026-05-29T08:00:00.000Z"
    });
    expect(notDue.tasks.some((task) => task.checkType === "onsite")).toBe(true);
  });

  it("adds one annual offsite task for executable external and collab B projects", () => {
    const base = demoProjects.find((project) => project.id === "P001")!;
    const annual = generateRun(
      { year: 2026, scope: "full_year" },
      [
        { ...base, id: "EXT-BIG", name: "外部大额", customerType: "external", exposureBalance: 420_000_000, isNewWithin1y: false },
        { ...base, id: "EXT-SMALL", name: "外部小额", customerType: "external", exposureBalance: 20_000_000, isNewWithin1y: false }
      ],
      { now: "2026-05-29T08:00:00.000Z" }
    );

    expect(annual.planCycle).toBe("annual");
    expect(annual.tasks.filter((task) => task.projectId === "EXT-BIG" && task.checkType === "offsite")).toHaveLength(1);
    expect(annual.tasks.filter((task) => task.projectId === "EXT-SMALL" && task.checkType === "offsite")).toHaveLength(0);
    expect(annual.decisionLogs.find((log) => log.projectId === "EXT-BIG" && log.step === "frequency")?.ruleHit).toBe("R10");
    expect(annual.decisionLogs.find((log) => log.projectId === "EXT-SMALL" && log.step === "frequency")?.ruleHit).toBe("R15");
  });

  it("generates q1 new project plans from credit start and remaining exposure without IN-3 exclusion", () => {
    const base = demoProjects.find((project) => project.id === "P001")!;
    const newBase: Project = {
      ...base,
      groupId: null,
      groupName: null,
      partyType: "lessee",
      customerType: "external",
      industry: "other",
      hospitalType: null,
      bizType: "leaseback",
      isSettledThisYear: false,
      isNewWithin1y: true,
      creditStart: "2026-02-01",
      creditEnd: "2026-10-31",
      exposureInit: 400_000_000
    };
    const run = generateRun(
      { year: 2026, scope: "full_year" },
      [
        { ...newBase, id: "NEW-BIG", name: "新增大额", exposureBalance: 400_000_000 },
        { ...newBase, id: "NEW-SMALL", name: "新增小额", exposureBalance: 200_000_000 },
        { ...newBase, id: "NEW-GROUP", name: "新增集团", partyType: "group", groupId: "G-NEW", groupName: "新增集团", memberCount: 2, exposureBalance: 500_000_000 }
      ],
      { planCycle: "q1_new", now: "2026-04-01T08:00:00.000Z" }
    );

    expect(run.planCycle).toBe("q1_new");
    expect(run.reviewStatus).toBe("needs_review");
    expect(run.planPeriod.windowStart).toBe("2026-01-01");
    expect(run.planPeriod.windowEnd).toBe("2026-03-31");
    expect(run.decisionLogs.find((log) => log.projectId === "NEW-BIG" && log.step === "frequency")?.ruleHit).toBe("N1");
    expect(run.tasks.filter((task) => task.projectId === "NEW-BIG" && task.checkType === "onsite")).toHaveLength(1);
    expect(run.decisionLogs.find((log) => log.projectId === "NEW-SMALL" && log.step === "frequency")?.ruleHit).toBe("N2");
    expect(run.tasks.filter((task) => task.projectId === "NEW-SMALL")).toHaveLength(0);
    expect(run.decisionLogs.find((log) => log.projectId === "NEW-GROUP" && log.step === "frequency")?.ruleHit).toBe("N3");
    expect(run.tasks.filter((task) => task.projectId === "NEW-GROUP" && task.status === "manual_needed")).toHaveLength(1);
  });

  it("assigns new healthcare direct lease projects to Yan Hao before the Excel maintainer", () => {
    const base = demoProjects.find((project) => project.id === "P001")!;
    const people: Person[] = [
      {
        id: "maintainer-001",
        name: "原维护人",
        baseCity: "深圳",
        dept: "样表维护人",
        specialTags: [],
        longTermGroupIds: [],
        longTermProjectIds: [],
        isActive: true,
        activeFrom: null,
        activeTo: null,
        pool: ["sampleMaintainers"],
        responsibilityRoles: ["business_owner"],
        annualOnsiteWeekCapacity: 24,
        monthlyOnsiteLimit: 2,
        offsiteTaskCapacity: 24,
        unavailableMonths: []
      },
      {
        id: "asset-yanhao",
        name: "严浩",
        baseCity: "深圳",
        dept: "资产管理部",
        specialTags: ["医院项目检查能力"],
        longTermGroupIds: [],
        longTermProjectIds: [],
        isActive: true,
        activeFrom: null,
        activeTo: null,
        pool: ["sampleMaintainers"],
        responsibilityRoles: ["asset_management_owner"],
        annualOnsiteWeekCapacity: 44,
        monthlyOnsiteLimit: 4,
        offsiteTaskCapacity: 36,
        unavailableMonths: []
      }
    ];
    const project: Project = {
      ...base,
      id: "NEW-HEALTH-DIRECT",
      name: "新增医疗直租",
      partyType: "lessee",
      groupId: null,
      groupName: null,
      customerType: "external",
      industry: "healthcare",
      hospitalType: "private_hospital",
      bizType: "direct_lease",
      exposureBalance: 500_000_000,
      exposureInit: 500_000_000,
      creditStart: "2026-02-10",
      creditEnd: "2028-12-31",
      isSettledThisYear: false,
      isNewWithin1y: false,
      onsiteMaintainerId: "maintainer-001",
      onsiteMaintainerName: "原维护人",
      offsiteMaintainerId: null,
      offsiteMaintainerName: null
    };

    const run = generateRun({ year: 2026, scope: "full_year" }, [project], {
      people,
      assigneePoolMode: "sampleMaintainers",
      planCycle: "q1_new",
      now: "2026-04-01T08:00:00.000Z"
    });

    const assigneeLog = run.decisionLogs.find((log) => log.step === "assignee");
    expect(assigneeLog?.output.assigneeName).toBe("严浩");
    expect(assigneeLog?.reason).toBe("A-2 新增医疗健康默认严浩");
  });

  it("avoids offsite soft-gap warnings when a clean window exists", () => {
    const project = demoProjects.find((item) => item.id === "P001")!;
    const run = generateRun({ year: 2026, scope: "full_year" }, [project], {
      now: "2026-05-29T08:00:00.000Z"
    });
    expect(run.conflicts.some((conflict) => conflict.kind === "S-1")).toBe(false);
  });

  it("appends override logs without replacing original decisions", () => {
    const run = generateRun({ year: 2026, scope: "full_year" }, demoProjects.slice(0, 2), {
      now: "2026-05-29T08:00:00.000Z"
    });
    const task = run.tasks.find((candidate) => candidate.scheduledDate);
    expect(task).toBeDefined();
    const next = overrideDecision(run, task!.id, "scheduledDate", "2026-08-03", "人工改期验收");
    expect(next.decisionLogs.length).toBe(run.decisionLogs.length + 1);
    expect(next.decisionLogs.at(-1)?.step).toBe("override");
    expect(run.decisionLogs.some((log) => log.step === "override")).toBe(false);
  });

  it("keeps manually dated tasks pending manual review until an assignee is present", () => {
    const project = demoProjects.find((item) => item.id === "P001")!;
    const run = generateRun({ year: 2026, scope: "full_year" }, [project], {
      people: [],
      assigneePoolMode: "asset7",
      now: "2026-05-29T08:00:00.000Z"
    });
    const task = run.tasks.find((candidate) => candidate.status === "manual_needed")!;
    const dated = overrideDecision(run, task.id, "scheduledDate", "2026-08-03", "人工确认时间");
    const datedTask = dated.tasks.find((candidate) => candidate.id === task.id)!;
    expect(datedTask.status).toBe("manual_needed");
    expect(datedTask.isPlaced).toBe(false);

    const assigned = overrideDecision(dated, task.id, "assigneeId", "asset-001", "人工确认负责人");
    const assignedTask = assigned.tasks.find((candidate) => candidate.id === task.id)!;
    expect(assignedTask.status).toBe("pending");
    expect(assignedTask.isPlaced).toBe(true);
  });

  it("lets employees confirm a manual task will not be arranged this year", () => {
    const project = demoProjects.find((item) => item.id === "P007")!;
    const run = generateRun({ year: 2026, scope: "full_year" }, [project], {
      now: "2026-05-29T08:00:00.000Z"
    });
    const task = run.tasks.find((candidate) => candidate.status === "manual_needed")!;

    const skipped = overrideDecision(run, task.id, "manualDisposition", "skip", "发布前人工确认：本年不安排检查");
    const skippedTask = skipped.tasks.find((candidate) => candidate.id === task.id)!;
    expect(skippedTask.status).toBe("exempted");
    expect(skippedTask.slotSource).toBe("manual");
    expect(skippedTask.scheduledDate).toBeNull();
    expect(skippedTask.isPlaced).toBe(false);
    expect(skipped.audit.pendingManual).toBe(0);
    expect(skipped.audit.onsiteTasks).toBe(0);
    expect(skipped.audit.excluded).toBe(0);
    expect(skipped.decisionLogs.at(-1)?.override?.reason).toBe("发布前人工确认：本年不安排检查");

    const reopened = overrideDecision(skipped, task.id, "manualDisposition", "reopen", "发布前人工确认：重新安排检查");
    const reopenedTask = reopened.tasks.find((candidate) => candidate.id === task.id)!;
    expect(reopenedTask.status).toBe("manual_needed");
    expect(reopenedTask.isPlaced).toBe(false);
    expect(reopened.audit.pendingManual).toBe(1);
  });

  it("locks a run only after the latest executable task end date", () => {
    const run = generateRun({ year: 2026, scope: "full_year" }, demoProjects, {
      now: "2026-05-29T08:00:00.000Z"
    });
    const latestEnd = latestRunEndDate(run);

    expect(latestEnd).toBeTruthy();
    expect(isRunLocked(run, `${latestEnd}T12:00:00.000Z`)).toBe(false);
    expect(isRunLocked(run, "2027-01-01T00:00:00.000Z")).toBe(true);
  });

  it("does not auto-lock runs with only manually skipped or undated tasks", () => {
    const run = generateRun({ year: 2026, scope: "full_year" }, demoProjects, {
      now: "2026-05-29T08:00:00.000Z"
    });
    const noExecutableEndDates = {
      ...run,
      tasks: run.tasks.map((task, index) =>
        index % 2 === 0
          ? { ...task, status: "exempted" as const, scheduledDate: null, endDate: null }
          : { ...task, scheduledDate: null, endDate: null }
      )
    };

    expect(latestRunEndDate(noExecutableEndDates)).toBeNull();
    expect(isRunLocked(noExecutableEndDates, "2027-01-01T00:00:00.000Z")).toBe(false);
  });
});

describe("planning year workspace", () => {
  it("loads cold-start sample readiness before official scheduling", () => {
    const workspace = createDemoWorkspace();
    const planning = workspace.planningYear;
    expect(planning.projectBatch.dataRows).toBe(304);
    expect(planning.projectBatch.worksheetRows).toBe(305);
    expect(planning.readiness.find((gate) => gate.key === "projects")?.passed).toBe(true);
    expect(planning.readiness.find((gate) => gate.key === "people")?.passed).toBe(true);
    expect(planning.readiness.find((gate) => gate.key === "rules")?.passed).toBe(true);
    expect(planning.canGenerateSandbox).toBe(true);
    expect(planning.canGenerateOfficial).toBe(true);
  });

  it("keeps canGenerateOfficial scoped to annual readiness gates", () => {
    const workspace = createDemoWorkspace();
    const project = demoProjects.find((item) => item.id === "P007")!;
    const run = generateRun({ year: 2026, scope: "full_year" }, [project], {
      people: workspace.people,
      now: "2026-05-29T08:00:00.000Z"
    });
    const runWithCurrentAuditBlock = {
      ...run,
      audit: {
        ...run.audit,
        hardConflicts: 1,
        publishable: false
      }
    };

    const planning = createPlanningYearWorkspace({
      year: 2026,
      projects: [project],
      people: workspace.people,
      ruleset: defaultRuleSet,
      currentRun: runWithCurrentAuditBlock,
      now: "2026-05-29T08:00:00.000Z"
    });

    expect(planning.readiness.find((gate) => gate.key === "rules")?.passed).toBe(true);
    expect(planning.canGenerateOfficial).toBe(true);
    expect(runWithCurrentAuditBlock.audit.publishable).toBe(false);
  });
});

describe("publish issue board", () => {
  it("shows only current candidate issues for the demo run", () => {
    const workspace = createDemoWorkspace();
    const board = createIssueBoard({
      run: workspace.currentRun,
      projects: workspace.projects,
      ruleDrafts: []
    });
    const ruleGapIds = board.issues.filter((issue) => issue.kind === "rule_gap").map((issue) => issue.technicalRuleId).sort();
    expect(ruleGapIds).toEqual([]);
    expect(board.issues.some((issue) => issue.kind === "manual_confirm" && issue.technicalRuleId === "R3")).toBe(true);
    expect(board.issues.some((issue) => issue.kind === "manual_confirm" && issue.technicalRuleId === "R15")).toBe(true);
    expect(board.issues.some((issue) => issue.kind === "manual_confirm" && issue.technicalRuleId === "R4")).toBe(true);
    expect(board.issues.some((issue) => issue.kind === "time_conflict" && issue.technicalRuleId === "RULE_GAP")).toBe(false);
    expect(board.issues.some((issue) => ["P1", "P2", "P3", "P4", "P5", "P6"].includes(issue.technicalRuleId ?? ""))).toBe(false);
  });

  it("turns P5 into a project data gap only when the candidate group project truly lacks the field", () => {
    const base = demoProjects.find((project) => project.id === "P001")!;
    const groupProject = {
      ...base,
      id: "PX01",
      name: "集团存量待补测试",
      partyType: "group" as const,
      groupId: "GX",
      groupName: "测试集团",
      customerType: "external" as const,
      industry: "other" as const,
      hospitalType: null,
      bizType: "leaseback" as const,
      isWarning: false,
      isNpl: false,
      isSettledThisYear: false,
      isNewWithin1y: false,
      memberCount: null
    };
    const blockedRun = generateRun({ year: 2026, scope: "full_year" }, [groupProject], { now: "2026-05-29T08:00:00.000Z" });
    const blockedBoard = createIssueBoard({ run: blockedRun, projects: [groupProject] });
    expect(blockedBoard.issues.find((issue) => issue.technicalRuleId === "P5")?.kind).toBe("project_data_gap");

    const fixedProject = { ...groupProject, memberCount: 3 };
    const fixedRun = generateRun({ year: 2026, scope: "full_year" }, [fixedProject], { now: "2026-05-29T08:00:00.000Z" });
    const fixedBoard = createIssueBoard({ run: fixedRun, projects: [fixedProject] });
    expect(fixedBoard.issues.some((issue) => issue.technicalRuleId === "P5")).toBe(false);
  });

  it("does not surface legacy submitted rule drafts as current rule gaps", () => {
    const workspace = createDemoWorkspace();
    const submittedP1 = createRuleDecisionDraft("P1", {
      status: "submitted",
      onsite: { count: 1, period: "two_years" },
      offsite: { count: 1, period: "year" },
      submittedAt: "2026-06-13T00:00:00.000Z"
    });
    const board = createIssueBoard({
      run: workspace.currentRun,
      projects: workspace.projects,
      ruleDrafts: [submittedP1]
    });
    expect(board.issues.some((issue) => issue.kind === "rule_gap" && issue.technicalRuleId === "P1")).toBe(false);
    expect(board.issues.some((issue) => issue.kind === "rule_gap" && issue.technicalRuleId === "P4")).toBe(false);
  });

  it("keeps legacy P1 drafts from changing the new candidate issue semantics", () => {
    const workspace = createDemoWorkspace();
    const submittedP1 = createRuleDecisionDraft("P1", {
      status: "submitted",
      onsite: { count: 1, period: "two_years" },
      offsite: { count: 1, period: "year" },
      submittedAt: "2026-06-13T00:00:00.000Z"
    });
    const candidateRuleset = applyRuleDecisionDrafts(defaultRuleSet, [submittedP1], "submitted");
    const candidateRun = generateRun({ year: 2026, scope: "full_year" }, workspace.projects, {
      ruleset: candidateRuleset,
      people: workspace.people,
      assigneePoolMode: workspace.planningYear.rosterVersion.poolMode,
      now: "2026-06-13T00:00:00.000Z"
    });
    const board = createIssueBoard({
      run: candidateRun,
      projects: workspace.projects,
      ruleDrafts: [submittedP1]
    });
    expect(board.issues.filter((issue) => issue.kind === "rule_gap").map((issue) => issue.technicalRuleId)).toEqual([]);
    expect(board.issues.filter((issue) => issue.kind === "manual_confirm").map((issue) => issue.technicalRuleId).sort()).toEqual(["R15", "R3", "R4"]);
  });
});

describe("xlsx importer normalization", () => {
  it("recognizes source customer type wording without misclassifying external customers", () => {
    expect(rowToProject({ 商业伙伴名称: "外部客户样例", 客户类型: "外部项目(内部客户、协同客户以外的授信客户)" }, 1).customerType).toBe(
      "external"
    );
    expect(rowToProject({ 商业伙伴名称: "协同A样例", 客户类型: "协同项目A(与华润集团下属企业存在股权关系)" }, 2).customerType).toBe(
      "collab_a"
    );
    expect(rowToProject({ 商业伙伴名称: "协同B样例", 客户类型: "协同项目B(与华润集团下属企业存在股权关系)" }, 3).customerType).toBe(
      "collab_b"
    );
    expect(rowToProject({ 商业伙伴名称: "内部客户样例", 客户类型: "内部项目(华润集团及下属控股企业)" }, 4).customerType).toBe("internal");
  });

  it("keeps business test-data fields needed by rule and assignee scenarios", () => {
    const project = rowToProject(
      {
        项目编号: "T10",
        商业伙伴名称: "能源豁免样例",
        类型: "集团",
        所属集团编号: "G-ENERGY",
        所属集团: "能源集团",
        客户类型: "外部项目",
        行业: "能源环保",
        业务类型: "回租",
        五级分类: "正常",
        初始风险敞口: 88_000_000,
        计划时剩余风险敞口: 88_000_000,
        最早授信开始日: "2024-01-01",
        最晚授信结束日: "2028-12-31",
        期限过半时: "2026-07-01",
        是否并网: "是",
        是否账户监管: "是",
        近三年还款正常: "是",
        最近现场检查日期: "2024-06-01",
        现场维护人ID: "qa-maintainer",
        非现场维护人ID: "qa-maintainer",
        集团旗下存量客户数: 4,
        主责部门: "资产管理部主责/业务部门配合",
        不可排月份: "7,8",
        非现场资料渠道: "征信、财报"
      },
      10,
      { desensitize: false }
    );

    expect(project.id).toBe("T10");
    expect(project.groupId).toBe("G-ENERGY");
    expect(project.gridConnected).toBe(true);
    expect(project.accountMonitored).toBe(true);
    expect(project.repayClean3y).toBe(true);
    expect(project.lastOnsiteDate).toBe("2024-06-01");
    expect(project.onsiteMaintainerId).toBe("qa-maintainer");
    expect(project.memberCount).toBe(4);
    expect(project.primaryResponsibleDept).toBe("joint");
    expect(project.unavailableMonths).toEqual([7, 8]);
    expect(project.offsiteInfoChannels).toEqual(["征信", "财报"]);
  });
});

describe("business-language rule ordering", () => {
  it("maps the current business rules to business text and policy evidence", () => {
    const expected = [
      "R1",
      "R0",
      "R2",
      "R3",
      "R4",
      "R5",
      "R6",
      "R7",
      "R8",
      "R9",
      "R10",
      "R11",
      "R12",
      "R15",
      "P5",
      "P7"
    ];
    for (const id of expected) {
      const businessRule = businessRuleByTechnicalId(id);
      expect(businessRule?.businessTitle).toBeTruthy();
      expect(businessRule?.businessCondition).toBeTruthy();
      expect(businessRule?.businessOutcome).toBeTruthy();
      expect(businessRule?.tagRefs.length).toBeGreaterThan(0);
      expect(evidenceForRule(id).length).toBeGreaterThan(0);
      expect(evidenceForRule(id).every((entry) => !entry.sourceParagraph.includes("段落"))).toBe(true);
      expect(evidenceForRule(id).every((entry) => Boolean(entry.policyCitation.citationLabel))).toBe(true);
      expect(defaultRuleSet.rules.find((rule) => rule.id === id)?.businessTitle).toBe(businessRule?.businessTitle);
      expect(defaultRuleSet.rules.find((rule) => rule.id === id)?.tagRefs?.length).toBeGreaterThan(0);
    }
  });

  it("keeps project-data-gap wording in business language while preserving blocking semantics", () => {
    const ruleGap = businessRuleByTechnicalId("P5");
    expect(ruleGap?.businessTitle).toContain("集团存量");
    expect(ruleGap?.businessOutcome).toContain("补齐集团旗下存量客户数");
    expect(ruleGap?.publishImpact).toBe("blocks_publish");
  });
});

describe("unified tag system", () => {
  it("keeps controlled tag codes unique", () => {
    expect(() => validateTagLibrary(defaultTagLibrary)).not.toThrow();
    expect(new Set(defaultTagLibrary.map((tag) => tag.code)).size).toBe(defaultTagLibrary.length);
  });

  it("syncs project field tags with stable scheduler fields", () => {
    const project = demoProjects.find((item) => item.id === "P001")!;
    const [collabA, energy] = tagIdsByCodes(["customer.collab_a", "industry.energy"]);
    const next = applyProjectTagIds(project, [...(project.tagIds ?? []), collabA!, energy!]);
    expect(next.customerType).toBe("collab_a");
    expect(next.industry).toBe("energy");
    expect(next.tagIds).toContain(collabA);
    expect(next.tagIds).toContain(energy);
  });

  it("syncs person tags with specialty and pool fields", () => {
    const workspace = createDemoWorkspace();
    const person = workspace.people.find((item) => item.name === "徐珺")!;
    const [directSpecialist, asset5] = tagIdsByCodes(["person.specialist.direct_lease", "person.pool.asset5"]);
    const next = applyPersonTagIds(person, [...(person.tagIds ?? []), directSpecialist!, asset5!]);
    expect(next.specialTags).toContain("直租专员");
    expect(next.pool).toContain("asset5");
    expect(next.tagIds).toContain(directSpecialist);
    expect(next.tagIds).toContain(asset5);
  });

  it("uses specialty tags when assigning people", () => {
    const workspace = createDemoWorkspace();
    const [directSpecialist, problemSpecialist, asset7] = tagIdsByCodes([
      "person.specialist.direct_lease",
      "person.specialist.npl",
      "person.pool.asset7"
    ]);
    const directPerson = applyPersonTagIds({ ...workspace.people.find((item) => item.name === "徐珺")!, specialTags: [], tagIds: [] }, [
      directSpecialist!,
      asset7!
    ]);
    const problemPerson = applyPersonTagIds({ ...workspace.people.find((item) => item.name === "姚浩")!, specialTags: [], tagIds: [] }, [
      problemSpecialist!,
      asset7!
    ]);
    const neutralPerson = { ...workspace.people.find((item) => item.name === "杨天荣")!, specialTags: [], tagIds: [] };

    const directProject = { ...demoProjects.find((item) => item.id === "P010")!, bizType: "direct_lease" as const, isNpl: false };
    const nplProject = { ...demoProjects.find((item) => item.id === "P004")!, bizType: "leaseback" as const, isNpl: true };

    expect(pickAssignee(directProject, [neutralPerson, directPerson], "asset7", new Map()).person?.id).toBe(directPerson.id);
    expect(pickAssignee(nplProject, [neutralPerson, problemPerson], "asset7", new Map()).person?.id).toBe(problemPerson.id);
  });

  it("maps project group tags to long-term responsible group tags before normal assignment", () => {
    const workspace = createDemoWorkspace();
    const project = {
      ...demoProjects.find((item) => item.id === "P001")!,
      groupId: "G001",
      groupName: "崖州湾集团",
      onsiteMaintainerId: null,
      onsiteMaintainerName: null,
      offsiteMaintainerId: null,
      offsiteMaintainerName: null,
      tagIds: []
    };
    const owner = {
      ...workspace.people.find((item) => item.name === "徐珺")!,
      pool: ["asset7", "all26"] as Person["pool"],
      longTermGroupIds: ["G001"],
      tagIds: []
    };
    const neutral = {
      ...workspace.people.find((item) => item.name === "姚浩")!,
      pool: ["asset7", "all26"] as Person["pool"],
      longTermGroupIds: [],
      tagIds: []
    };
    const tagLibrary = extendTagLibraryWithRelationships(defaultTagLibrary, [project], [owner, neutral]);
    const syncedProject = syncProjectTags(project, tagLibrary);
    const syncedOwner = syncPersonTags(owner, tagLibrary);

    expect(tagNamesByIds(syncedProject.tagIds, tagLibrary)).toContain("归属集团：崖州湾集团");
    expect(tagNamesByIds(syncedOwner.tagIds, tagLibrary)).toContain("长期负责集团：崖州湾集团");
    expect(pickAssignee(syncedProject, [neutral, syncedOwner], "asset7", new Map()).person?.id).toBe(syncedOwner.id);
    expect(pickAssignee(syncedProject, [neutral, syncedOwner], "asset7", new Map()).basis).toContain("A-1");
  });

  it("generates project identity and maintainer relationship tags", () => {
    const workspace = createDemoWorkspace();
    const project = workspace.projects.find((item) => item.id === "P001")!;
    const maintainer = workspace.people.find((person) => person.id === project.onsiteMaintainerId)!;
    const projectTagNamesForP001 = tagNamesByIds(project.tagIds ?? [], workspace.tagLibrary);
    const maintainerTagNames = tagNamesByIds(maintainer.tagIds ?? [], workspace.tagLibrary);

    expect(projectTagNamesForP001).toContain("项目身份：三亚崖州湾科技城");
    expect(projectTagNamesForP001).toContain(`维护人：${maintainer.name}`);
    expect(maintainerTagNames).toContain(`人员身份：${maintainer.name}`);
  });

  it("lets rule-level assignment priority change assignee choice", () => {
    const workspace = createDemoWorkspace();
    const project = {
      ...demoProjects.find((item) => item.id === "P010")!,
      onsiteMaintainerId: "sample-004",
      onsiteMaintainerName: "徐珺",
      bizType: "direct_lease" as const
    };
    const maintainer = {
      ...workspace.people.find((person) => person.id === "sample-004")!,
      pool: ["asset7", "all26"] as Person["pool"],
      specialTags: []
    };
    const specialist = {
      ...workspace.people.find((person) => person.id === "sample-003")!,
      pool: ["asset7", "all26"] as Person["pool"],
      specialTags: ["直租专员"]
    };

    expect(pickAssignee(project, [maintainer, specialist], "asset7", new Map(), ["capability", "maintainer", "load_balance"]).person?.id).toBe(specialist.id);
    expect(pickAssignee(project, [maintainer, specialist], "asset7", new Map(), ["maintainer", "capability", "load_balance"]).person?.id).toBe(maintainer.id);
  });
});

describe("tag coverage summary", () => {
  it("reports relation coverage and output tags for workspace", () => {
    const workspace = createDemoWorkspace();
    const summary = createTagCoverageSummary({
      projects: workspace.projects,
      people: workspace.people,
      run: workspace.currentRun,
      tagLibrary: workspace.tagLibrary
    });

    expect(summary.projectTagCoverageRate).toBeGreaterThan(0);
    expect(summary.outputTags.some((tag) => tag.code === "schedule.manual_needed" && tag.count > 0)).toBe(true);
    expect(summary.relationPairs.some((pair) => pair.type === "maintainer" && pair.status === "matched")).toBe(true);
  });
});

describe("related party stock count rules", () => {
  const groupBase = {
    ...demoProjects.find((project) => project.id === "P001")!,
    id: "PX-GROUP",
    name: "集团检查对象",
    partyType: "group" as const,
    groupId: null,
    groupName: null,
    customerType: "external" as const,
    bizType: "leaseback" as const,
    exposureBalance: 150_000_000,
    memberCount: null,
    relatedPartyStockCount: null
  };
  const guarantorBase = {
    ...demoProjects.find((project) => project.id === "P001")!,
    id: "PX-G",
    name: "担保人检查对象",
    partyType: "guarantor" as const,
    groupId: "G999",
    groupName: "担保集团",
    customerType: "external" as const,
    bizType: "leaseback" as const,
    exposureBalance: 150_000_000
  };

  it("blocks as P5 only when group member_count is missing", () => {
    const missing = generateRun({ year: 2026, scope: "full_year" }, [{ ...groupBase, memberCount: null }], {
      now: "2026-05-29T08:00:00.000Z"
    });
    const large = generateRun({ year: 2026, scope: "full_year" }, [{ ...groupBase, memberCount: 4 }], {
      now: "2026-05-29T08:00:00.000Z"
    });
    const small = generateRun({ year: 2026, scope: "full_year" }, [{ ...groupBase, memberCount: 3 }], {
      now: "2026-05-29T08:00:00.000Z"
    });

    expect(missing.audit.ruleGap).toBe(1);
    expect(missing.decisionLogs.find((log) => log.step === "frequency")?.ruleHit).toBe("P5");
    expect(large.audit.ruleGap).toBe(0);
    expect(large.decisionLogs.find((log) => log.step === "frequency")?.ruleHit).toBe("R8");
    expect(large.audit.onsiteTasks).toBe(2);
    expect(small.audit.ruleGap).toBe(0);
    expect(small.decisionLogs.find((log) => log.step === "frequency")?.ruleHit).toBe("R9");
    expect(small.audit.onsiteTasks).toBe(1);
  });

  it("does not block guarantor projects when related-party stock count is missing", () => {
    const missing = generateRun({ year: 2026, scope: "full_year" }, [{ ...guarantorBase, relatedPartyStockCount: null }], {
      now: "2026-05-29T08:00:00.000Z"
    });
    expect(missing.audit.ruleGap).toBe(0);
    expect(missing.decisionLogs.find((log) => log.step === "frequency")?.ruleHit).toBe("R11");
  });

  it("uses customer type and exposure tiers for guarantor projects regardless of related-party stock count", () => {
    const large = generateRun({ year: 2026, scope: "full_year" }, [{ ...guarantorBase, relatedPartyStockCount: 4 }], {
      now: "2026-05-29T08:00:00.000Z"
    });
    const small = generateRun({ year: 2026, scope: "full_year" }, [{ ...guarantorBase, relatedPartyStockCount: 3 }], {
      now: "2026-05-29T08:00:00.000Z"
    });

    expect(large.audit.ruleGap).toBe(0);
    expect(large.decisionLogs.find((log) => log.step === "frequency")?.ruleHit).toBe("R11");
    expect(large.audit.onsiteTasks).toBe(1);
    expect(small.audit.ruleGap).toBe(0);
    expect(small.decisionLogs.find((log) => log.step === "frequency")?.ruleHit).toBe("R11");
    expect(small.audit.onsiteTasks).toBe(1);
  });
});

describe("rule system map and tag taxonomy", () => {
  it("connects status, evidence and result across the five scheduling steps", () => {
    const workspace = createDemoWorkspace();
    const systemMap = createRuleSystemMap({
      projects: workspace.projects,
      people: workspace.people,
      run: workspace.currentRun,
      tagLibrary: workspace.tagLibrary
    });

    expect(systemMap.steps.map((step) => step.id)).toEqual(["scope", "frequency", "assignee", "time", "validation"]);
    for (const step of systemMap.steps) {
      expect(step.currentStateTitle).toBe("当前状况");
      expect(step.judgmentBasisTitle).toBe("判断依据");
      expect(step.decisionResultTitle).toBe("判断结果");
      expect(step.influences.length).toBeGreaterThan(0);
    }
    expect(systemMap.pendingDecisions.some((decision) => decision.technicalRuleId === "P5" && decision.publishImpact === "blocks_publish")).toBe(true);
    expect(systemMap.pendingDecisions.some((decision) => decision.technicalRuleId === "R15" && decision.publishImpact === "manual_needed")).toBe(true);
  });

  it("groups tags by business object and shows affected rules", () => {
    const workspace = createDemoWorkspace();
    const taxonomy = createTagTaxonomy({
      projects: workspace.projects,
      people: workspace.people,
      run: workspace.currentRun,
      tagLibrary: workspace.tagLibrary
    });
    const projectRoot = taxonomy.find((node) => node.id === "taxonomy-project");
    const personRoot = taxonomy.find((node) => node.id === "taxonomy-person");
    const ruleRoot = taxonomy.find((node) => node.id === "taxonomy-rule");

    expect(projectRoot?.children.some((node) => node.title === "客户类型" && node.impact.ruleCount > 0)).toBe(true);
    expect(personRoot?.children.some((node) => node.title === "专项能力" && node.impact.schedulerSteps.includes("人员安排"))).toBe(true);
    expect(ruleRoot?.children.some((node) => node.title === "待补口径" && node.impact.ruleCount > 0)).toBe(true);
  });
});

describe("rule decision drafts", () => {
  it("generates manual suggestions without creating legacy rule drafts", () => {
    const run = generateRun({ year: 2026, scope: "full_year" }, demoProjects, {
      now: "2026-05-29T08:00:00.000Z"
    });
    const result = generateRuleSuggestions({
      run,
      projects: demoProjects,
      existingDrafts: [],
      now: "2026-05-29T08:00:00.000Z"
    });

    expect(result.batch.summary.generatedDrafts).toBe(0);
    expect(result.batch.summary.manualSuggestions).toBe(3);
    expect(run.audit.pendingManual).toBe(3);
    expect(result.drafts).toEqual([]);
    expect(result.batch.manualSuggestions.map((item) => item.projectId).sort()).toEqual(["P003", "P006", "P007"]);
  });

  it("does not revive old P1 suggestion drafts under the replaced rule set", () => {
    const run = generateRun({ year: 2026, scope: "full_year" }, demoProjects, {
      now: "2026-05-29T08:00:00.000Z"
    });
    const edited = createRuleDecisionDraft(
      "P1",
      {
        onsite: { count: 0, period: "year" },
        offsite: { count: 1, period: "year" },
        businessNote: "员工已调整口径",
        suggestionMeta: {
          batchId: "rule_suggest_test",
          source: "system_template",
          confidence: 0.84,
          reviewStatus: "edited",
          generatedAt: "2026-05-29T08:00:00.000Z"
        }
      },
      "2026-05-29T08:00:00.000Z"
    );
    const result = generateRuleSuggestions({
      run,
      projects: demoProjects,
      existingDrafts: [edited],
      now: "2026-05-29T08:00:00.000Z"
    });

    expect(result.drafts.some((draft) => draft.technicalRuleId === "P1")).toBe(false);
    expect(result.batch.skippedItems.some((item) => item.technicalRuleId === "P1")).toBe(false);
  });

  it("lets employees change a manual task check type without changing original rule judgment", () => {
    const p1Project = demoProjects.filter((project) => project.id === "P006");
    const before = generateRun({ year: 2026, scope: "full_year" }, p1Project, {
      now: "2026-05-29T08:00:00.000Z"
    });
    expect(before.audit.ruleGap).toBe(0);
    expect(before.audit.pendingManual).toBe(1);
    expect(before.decisionLogs.find((log) => log.step === "frequency")?.ruleHit).toBe("R15");

    const task = before.tasks[0]!;
    const after = overrideDecision(before, task.id, "checkType", "offsite", "测试：人工改为非现场");
    expect(after.audit.offsiteTasks).toBe(1);
    expect(after.decisionLogs.find((log) => log.step === "frequency")?.ruleHit).toBe("R15");
    expect(after.decisionLogs.at(-1)?.step).toBe("override");
  });

  it("keeps unresolved legacy P2 drafts from changing publish semantics", () => {
    const p2Project = demoProjects.filter((project) => project.id === "P012");
    const before = generateRun({ year: 2026, scope: "full_year" }, p2Project, {
      now: "2026-05-29T08:00:00.000Z"
    });
    const unresolved = createRuleDecisionDraft("P2", {}, "2026-05-29T08:00:00.000Z");
    const draftRuleset = applyRuleDecisionDrafts(defaultRuleSet, [unresolved], "draft");
    const after = generateRun({ year: 2026, scope: "full_year" }, p2Project, {
      ruleset: draftRuleset,
      now: "2026-05-29T08:00:00.000Z"
    });

    expect(before.audit.ruleGap).toBe(0);
    expect(after.audit.ruleGap).toBe(0);
    expect(after.audit.publishable).toBe(true);
  });
});

describe("business-readable decision chain", () => {
  it("generates business questions and answers for every decision step", () => {
    const run = generateRun({ year: 2026, scope: "full_year" }, demoProjects, {
      now: "2026-05-29T08:00:00.000Z"
    });
    const task = run.tasks.find((candidate) => candidate.projectId === "P001" && candidate.scheduledDate)!;
    const next = overrideDecision(run, task.id, "scheduledDate", "2026-08-03", "人工确认时间窗口");
    const explanations = createDecisionExplanations({
      project: demoProjects.find((project) => project.id === "P001")!,
      logs: next.decisionLogs.filter((log) => log.projectId === "P001"),
      tasks: next.tasks.filter((candidate) => candidate.projectId === "P001")
    });

    expect(new Set(explanations.map((item) => item.step))).toEqual(new Set(["scope", "frequency", "assignee", "time", "validation", "override"]));
    for (const item of explanations) {
      expect(item.businessQuestion).toBeTruthy();
      expect(item.businessAnswer).toBeTruthy();
      expect(item.trace.rawLog.id).toBe(item.id);
    }
  });

  it("keeps rule-gap wording business-first while preserving traceability", () => {
    const base = demoProjects.find((project) => project.id === "P001")!;
    const groupProject = {
      ...base,
      id: "PX01",
      name: "集团存量待补测试",
      partyType: "group" as const,
      groupId: "GX",
      groupName: "测试集团",
      customerType: "external" as const,
      industry: "other" as const,
      hospitalType: null,
      bizType: "leaseback" as const,
      isWarning: false,
      isNpl: false,
      isSettledThisYear: false,
      isNewWithin1y: false,
      memberCount: null
    };
    const run = generateRun({ year: 2026, scope: "full_year" }, [groupProject], {
      now: "2026-05-29T08:00:00.000Z"
    });
    const explanations = createDecisionExplanations({
      project: groupProject,
      logs: run.decisionLogs.filter((log) => log.projectId === "PX01"),
      tasks: run.tasks.filter((task) => task.projectId === "PX01")
    });
    const ruleGap = explanations.find((item) => item.impact === "blocks_publish")!;

    expect(ruleGap.businessStepTitle).not.toContain("P5");
    expect(ruleGap.businessAnswer).not.toContain("P5");
    expect(ruleGap.businessAnswer).toContain("不允许正式发布");
    expect(ruleGap.trace.technicalRuleId).toBe("P5");
  });
});
