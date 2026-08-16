import type {
  AssigneePoolMode,
  Conflict,
  DecisionLog,
  FrequencyAxisDecision,
  FrequencyDecision,
  FrequencyValue,
  Person,
  PlanCycle,
  PlanPeriod,
  Project,
  RuleSet,
  AssignmentPriorityKey,
  SchedulingRun,
  Task
} from "@inspection/domain";
import { nanoid } from "nanoid";
import { createAuditReport } from "./audit.js";
import {
  availableWeeks,
  holidayCalendarFor,
  type HolidayCalendar,
  daysApart,
  endOfFiveWorkdayWindow,
  formatIsoDate,
  halfOf,
  isCompleteWorkWeek,
  monthOf,
  parseIsoDate,
  sortWeeksNearMonth
} from "./calendar.js";
import { buildCustomerIndex } from "./customers.js";
import { buildGroupMemberCounts } from "./importer.js";
import { buildPeopleFromProjects, peopleForMode, pickAssignee } from "./people.js";
import {
  evaluateFrequency,
  evaluateFrequencyAxis,
  evaluateInScope,
  frequencyDecisionStatus,
  projectTenureYears,
  ruleToHumanText,
  type RuleEvaluationContext
} from "./rule-engine.js";
import { defaultRuleSet } from "./rulesets.js";

export type GenerateRunOptions = {
  runType?: "official" | "manual_recompute" | "what_if";
  planCycle?: PlanCycle;
  ruleset?: RuleSet;
  people?: Person[];
  createdBy?: string;
  assigneePoolMode?: AssigneePoolMode;
  supersedes?: string | null;
  now?: string;
};

type ProjectPlan = {
  project: Project;
  frequency: FrequencyDecision | null;
  assignee: Person | null;
  assigneeBasis: string | null;
  assigneeRequiresManual: boolean;
};

const planCycleWindows: Record<PlanCycle, { label: string; windowStart?: string; windowEnd?: string }> = {
  annual: { label: "年度检查计划" },
  q1_new: { label: "一季度新增项目计划", windowStart: "01-01", windowEnd: "03-31" },
  h1_new: { label: "上半年新增项目计划", windowStart: "01-01", windowEnd: "06-30" }
};

const newId = (prefix: string) => `${prefix}_${nanoid(10)}`;

const log = (entry: Omit<DecisionLog, "id" | "chainPrev" | "chainNext" | "createdAt">, now: string): DecisionLog => ({
  id: newId("log"),
  chainPrev: null,
  chainNext: null,
  createdAt: now,
  ...entry
});

const linkDecisionChains = (logs: DecisionLog[]) => {
  const byProject = new Map<string, DecisionLog[]>();
  for (const entry of logs) {
    const group = byProject.get(entry.projectId) ?? [];
    group.push(entry);
    byProject.set(entry.projectId, group);
  }
  for (const group of byProject.values()) {
    group.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    for (let index = 0; index < group.length; index += 1) {
      group[index]!.chainPrev = group[index - 1]?.id ?? null;
      group[index]!.chainNext = group[index + 1]?.id ?? null;
    }
  }
};

const addMonthsIso = (value: string, months: number) => {
  const source = parseIsoDate(value);
  const result = new Date(source);
  const expectedDay = source.getDate();
  result.setMonth(result.getMonth() + months);
  if (result.getDate() !== expectedDay) result.setDate(0);
  return formatIsoDate(result);
};

const isOnOrAfter = (candidate: string, threshold: string) =>
  parseIsoDate(candidate).getTime() >= parseIsoDate(threshold).getTime();

const twoYearDueDate = (project: Project) => (project.lastOnsiteDate ? addMonthsIso(project.lastOnsiteDate, 24) : null);

const normalizeCount = (frequency: FrequencyValue, project: Project, period: PlanPeriod) => {
  if (frequency.special) return null;
  if (!frequency.count) return 0;
  if (frequency.period === "two_years") {
    if (!project.lastOnsiteDate) return 1;
    const periodEnd = `${period.year}-12-31`;
    return isOnOrAfter(periodEnd, twoYearDueDate(project)!) ? 1 : 0;
  }
  if (period.scope === "h2") return Math.ceil(frequency.count / 2);
  return frequency.count;
};

const planPeriodWithCycleWindow = (period: PlanPeriod, planCycle: PlanCycle): PlanPeriod => {
  const window = planCycleWindows[planCycle];
  return window.windowStart && window.windowEnd
    ? { ...period, windowStart: `${period.year}-${window.windowStart}`, windowEnd: `${period.year}-${window.windowEnd}` }
    : period;
};

const isCreditStartInPlanCycle = (project: Project, planCycle: PlanCycle, year: number) => {
  if (planCycle === "annual") return true;
  if (!project.creditStart) return false;
  const date = parseIsoDate(project.creditStart);
  if (date.getFullYear() !== year) return false;
  const month = date.getMonth() + 1;
  return planCycle === "q1_new" ? month >= 1 && month <= 3 : month >= 1 && month <= 6;
};

/**
 * 新增项目计划只覆写「现场」轴（业务反馈 2026-07-07 的简化口径）。
 * 非现场轴仍走制度的通用口径 —— 实施细则第八条把新增项目的下半年计划也算作检查计划，
 * 没有任何条文把新增项目排除在「其他类型客户每年一次非现场」之外。
 */
const newPlanOnsiteAxis = (
  project: Project,
  groupMemberCount: number | null | undefined
): FrequencyAxisDecision => {
  if (project.partyType === "group") {
    if (groupMemberCount === null || groupMemberCount === undefined) {
      return {
        value: { special: "asset_department_decides", note: "集团新增项目缺少旗下存量客户数，需补充数据后确认" },
        ruleId: "P5",
        ruleName: "集团新增项目存量数据待补齐",
        source: "业务反馈 2026-07-07 新增集团项目不套用简化规则",
        status: "rule_gap"
      };
    }
    return {
      value: { special: "asset_department_decides", note: "集团新增项目需部门确认是否检查及检查次数" },
      ruleId: "N3",
      ruleName: "集团新增项目人工确认",
      source: "业务反馈 2026-07-07 新增集团项目不套用简化规则",
      status: "manual_needed"
    };
  }
  if (project.exposureBalance > 300_000_000) {
    return {
      value: { count: 1, period: "year" },
      ruleId: "N1",
      ruleName: "新增大额项目当年现场检查",
      source: "业务反馈 2026-07-07 新增项目剩余敞口>3亿当年安排一次现场",
      status: "covered"
    };
  }
  return {
    value: { count: 0, period: "year" },
    ruleId: "N2",
    ruleName: "新增小额项目本年不安排",
    source: "业务反馈 2026-07-07 新增项目剩余敞口≤3亿本年度不安排",
    status: "covered"
  };
};

const buildGroupMaintainerMap = (projects: Project[], people: Person[], mode: AssigneePoolMode) => {
  const pool = peopleForMode(people, mode);
  const byId = new Map(pool.map((person) => [person.id, person]));
  const byName = new Map(pool.map((person) => [person.name, person]));
  const result = new Map<string, Person>();
  for (const project of projects) {
    if (!project.groupId || result.has(project.groupId)) continue;
    const maintainer =
      (project.onsiteMaintainerId ? byId.get(project.onsiteMaintainerId) : null) ??
      (project.offsiteMaintainerId ? byId.get(project.offsiteMaintainerId) : null) ??
      (project.onsiteMaintainerName ? byName.get(project.onsiteMaintainerName) : null) ??
      (project.offsiteMaintainerName ? byName.get(project.offsiteMaintainerName) : null) ??
      null;
    if (maintainer) result.set(project.groupId, maintainer);
  }
  return result;
};

const pickAnchorMonth = (project: Project) => {
  if (project.termHalf?.startsWith("2026")) {
    return { month: monthOf(project.termHalf), basis: "term_half" as const };
  }
  if (project.creditStart) {
    return { month: monthOf(project.creditStart), basis: "credit_anniversary" as const };
  }
  return { month: 6, basis: "balanced" as const };
};

const weekKey = (assigneeId: string | null, week: string) => `${assigneeId ?? "self"}:${week}`;

const createTask = (
  runId: string,
  project: Project,
  input: Omit<Task, "id" | "runId" | "projectId" | "projectName" | "durationDays" | "reportRef" | "actualCompletedAt" | "slotSource">
): Task => ({
  id: newId("task"),
  runId,
  projectId: project.id,
  projectName: project.name,
  durationDays: 5,
  reportRef: null,
  actualCompletedAt: null,
  slotSource: "system",
  ...input
});

/**
 * 一名检查人一周能承接几个现场检查。
 *
 * 制度对单次检查的工时没有任何规定；此前系统假设「一次检查独占一个完整工作周」，
 * 而 2026 年只有 44 个可用整周，真实计划却要求主力资产经理各排 44–46 次 —— 物理上无解。
 * 业务确认的实际作业强度是每人每周 2 个（同城/同区域项目可在一次出差里合并走访）。
 */
export const DEFAULT_ONSITE_PER_WEEK = 2;

const onsiteWeekLimit = (person: Person | null) => person?.onsiteWeeklyLimit ?? DEFAULT_ONSITE_PER_WEEK;

const placeOnsite = (
  project: Project,
  assignee: Person | null,
  targetMonth: number,
  halfReq: "H1" | "H2" | null,
  weeks: string[],
  personWeek: Map<string, number>
) => {
  const candidates = sortWeeksNearMonth(weeks, targetMonth);
  const dueDate = twoYearDueDate(project);
  const limit = onsiteWeekLimit(assignee);
  for (const week of candidates) {
    if (halfReq && halfOf(week) !== halfReq) continue;
    if ((personWeek.get(weekKey(assignee?.id ?? null, week)) ?? 0) >= limit) continue;
    if (dueDate && !isOnOrAfter(week, dueDate)) continue;
    return week;
  }
  return null;
};

const defaultAssignmentPriority: AssignmentPriorityKey[] = [
  "maintainer",
  "ownership_group",
  "healthcare_default",
  "direct_default",
  "capability",
  "load_balance"
];

const assignmentPriorityForRule = (ruleset: RuleSet, ruleId: string | null | undefined) =>
  ruleset.rules.find((rule) => rule.id === ruleId)?.assignmentPriority ?? defaultAssignmentPriority;

const ruleTagSnapshot = (ruleset: RuleSet, ruleId: string | null | undefined) =>
  ruleId ? ruleset.rules.find((rule) => rule.id === ruleId)?.tagRefs ?? [] : [];

const hasRunnableAssignee = (task: Pick<Task, "assigneeId" | "assigneeName">) =>
  Boolean(task.assigneeId) || task.assigneeName === "上海分公司自检";

const normalizeManualTaskState = <T extends Task>(task: T): T => {
  const ready = Boolean(task.scheduledDate) && hasRunnableAssignee(task);
  return {
    ...task,
    status: ready ? "pending" : "manual_needed",
    isPlaced: ready
  };
};

const skipManualTask = <T extends Task>(task: T): T => ({
  ...task,
  scheduledDate: null,
  endDate: null,
  dateBasis: "manual_override",
  slotSource: "manual",
  status: "exempted",
  isPlaced: false
});

const reopenManualTask = <T extends Task>(task: T): T => ({
  ...task,
  scheduledDate: null,
  endDate: null,
  dateBasis: "manual_needed",
  slotSource: "manual",
  status: "manual_needed",
  isPlaced: false
});

const renumberProjectTasks = (tasks: Task[], projectId: string) => {
  const groups = new Map<Task["checkType"], Task[]>();
  for (const task of tasks.filter((item) => item.projectId === projectId && item.status !== "exempted")) {
    const group = groups.get(task.checkType) ?? [];
    group.push(task);
    groups.set(task.checkType, group);
  }
  const occurrence = new Map<string, Pick<Task, "occurrenceIndex" | "occurrenceTotal">>();
  for (const group of groups.values()) {
    group.sort((a, b) =>
      (a.scheduledDate ?? "9999-12-31").localeCompare(b.scheduledDate ?? "9999-12-31") ||
      a.id.localeCompare(b.id)
    );
    for (let index = 0; index < group.length; index += 1) {
      occurrence.set(group[index]!.id, {
        occurrenceIndex: index + 1,
        occurrenceTotal: group.length
      });
    }
  }
  return tasks.map((task) => (occurrence.has(task.id) ? { ...task, ...occurrence.get(task.id)! } : task));
};

export const latestRunEndDate = (run: SchedulingRun) => {
  const dates = run.tasks
    .filter((task) => task.status !== "exempted" && task.endDate)
    .map((task) => task.endDate!)
    .sort();
  return dates.at(-1) ?? null;
};

export const isRunLocked = (run: SchedulingRun, now = new Date().toISOString()) => {
  const latestEndDate = latestRunEndDate(run);
  if (!latestEndDate) return false;
  return parseIsoDate(now.slice(0, 10)).getTime() > parseIsoDate(latestEndDate).getTime();
};

const offsiteGapScore = (week: string, onsiteDates: string[]) => {
  if (onsiteDates.length === 0) return { hard: false, soft: false };
  const gaps = onsiteDates.map((date) => daysApart(date, week));
  return {
    hard: gaps.some((gap) => gap < 28),
    soft: gaps.some((gap) => gap < 84)
  };
};

const validateTasks = (
  runId: string,
  tasks: Task[],
  calendar: HolidayCalendar,
  onsiteWeekLimitById: Map<string, number> = new Map()
) => {
  const conflicts: Conflict[] = [];
  const onsite = tasks.filter((task) => task.checkType === "onsite" && task.scheduledDate && task.isPlaced);
  const byPersonWeek = new Map<string, Task[]>();
  for (const task of onsite) {
    const key = weekKey(task.assigneeId, task.scheduledDate!);
    const group = byPersonWeek.get(key) ?? [];
    group.push(task);
    byPersonWeek.set(key, group);
    if (!isCompleteWorkWeek(task.scheduledDate!, calendar)) {
      conflicts.push({
        id: newId("conflict"),
        runId,
        taskIds: [task.id],
        kind: "H-5",
        severity: "hard",
        message: `${task.projectName} 现场周 ${task.scheduledDate} 被法定节假日打断`,
        status: "open",
        resolution: null
      });
    }
  }

  for (const group of byPersonWeek.values()) {
    // 同一人一周可承接 DEFAULT_ONSITE_PER_WEEK 个现场检查（同城/同区域合并出差），
    // 超过才算硬冲突。
    const limit = onsiteWeekLimitById.get(group[0]!.assigneeId ?? "") ?? DEFAULT_ONSITE_PER_WEEK;
    if (group.length <= limit) continue;
    conflicts.push({
      id: newId("conflict"),
      runId,
      taskIds: group.map((task) => task.id),
      kind: "H-4",
      severity: "hard",
      message: `${group[0]!.assigneeName} 同周存在 ${group.length} 个现场任务，超过每周 ${limit} 个上限`,
      status: "open",
      resolution: null
    });
  }

  const byProject = new Map<string, Task[]>();
  for (const task of tasks) {
    const group = byProject.get(task.projectId) ?? [];
    group.push(task);
    byProject.set(task.projectId, group);
  }

  for (const group of byProject.values()) {
    const onsiteTasks = group.filter((task) => task.checkType === "onsite" && task.scheduledDate);
    const offsiteTasks = group.filter((task) => task.checkType === "offsite" && task.scheduledDate);
    if (onsiteTasks.length === 2 && new Set(onsiteTasks.map((task) => halfOf(task.scheduledDate!))).size !== 2) {
      conflicts.push({
        id: newId("conflict"),
        runId,
        taskIds: onsiteTasks.map((task) => task.id),
        kind: "H-1",
        severity: "hard",
        message: `${onsiteTasks[0]!.projectName} 现场 2 次未拆分到上下半年`,
        status: "open",
        resolution: null
      });
    }
    for (const site of onsiteTasks) {
      for (const offsiteTask of offsiteTasks) {
        const gap = daysApart(site.scheduledDate!, offsiteTask.scheduledDate!);
        if (gap < 28) {
          conflicts.push({
            id: newId("conflict"),
            runId,
            taskIds: [site.id, offsiteTask.id],
            kind: "H-2",
            severity: "hard",
            message: `${site.projectName} 现场与非现场间隔 ${gap} 天，不足 28 天`,
            status: "open",
            resolution: null
          });
        } else if (gap < 84) {
          conflicts.push({
            id: newId("conflict"),
            runId,
            taskIds: [site.id, offsiteTask.id],
            kind: "S-1",
            severity: "soft",
            message: `${site.projectName} 现场与非现场间隔不足一季度`,
            status: "open",
            resolution: null
          });
        }
      }
    }
  }

  return conflicts;
};

export const generateRun = (
  period: PlanPeriod,
  projects: Project[],
  options: GenerateRunOptions = {}
): SchedulingRun => {
  const now = options.now ?? new Date().toISOString();
  const runId = newId("run");
  const ruleset = options.ruleset ?? defaultRuleSet;
  const runType = options.runType ?? "official";
  const planCycle = options.planCycle ?? "annual";
  const runPeriod = planPeriodWithCycleWindow(period, planCycle);
  const people = options.people ?? buildPeopleFromProjects(projects);
  const assigneePoolMode = options.assigneePoolMode ?? "sampleMaintainers";
  const groupCounts = buildGroupMemberCounts(projects);
  // 制度第八条：检查计划以客户为检查单位。频次在客户层面判定，任务落到代表项目上。
  const customers = buildCustomerIndex(projects);
  const calendar = holidayCalendarFor(period.year);
  const weeks = availableWeeks(period.year, calendar);
  const logs: DecisionLog[] = [];
  const tasks: Task[] = [];
  const conflicts: Conflict[] = [];
  const plans: ProjectPlan[] = [];
  const onsiteLoad = new Map<string, number>();
  const groupMaintainerByGroupId = buildGroupMaintainerMap(projects, people, assigneePoolMode);

  for (const project of projects) {
    const customer = customers.byProjectId.get(project.id);
    // 频次按客户判定：敞口取该客户各笔融资之和，风险分类取最差（见 customers.ts）。
    const frequencySubject = customer?.aggregatedProject ?? project;
    const groupMemberCount =
      project.partyType === "group"
        ? project.memberCount ?? null
        : project.groupId ? groupCounts.get(project.groupId) ?? null : null;
    const ctx: RuleEvaluationContext = {
      ...frequencySubject,
      // 身份类字段仍取本项目，只有频次相关的敞口/风险按客户聚合
      id: project.id,
      name: project.name,
      groupMemberCount,
      manualFrequencyRequested: Boolean(frequencySubject.manualFrequencyRequested),
      tenureYears: projectTenureYears(frequencySubject, period.year)
    };

    const inPlanCycleWindow = isCreditStartInPlanCycle(project, planCycle, period.year);
    const scope = planCycle === "annual"
      ? evaluateInScope(ruleset, ctx)
      : inPlanCycleWindow
        ? {
            inScope: true,
            ruleId: "IN-5",
            ruleName: "新增项目进入本次检查计划判断",
            source: "业务反馈 2026-07-07 新增项目计划",
            reason: `${planCycleWindows[planCycle].label}覆盖授信开始日在${runPeriod.windowStart}至${runPeriod.windowEnd}之间的项目`
          }
        : {
            inScope: false,
            ruleId: "N0",
            ruleName: "不属于本次新增计划窗口",
            source: "业务反馈 2026-07-07 新增项目计划",
            reason: "项目授信开始日不在本次新增计划窗口内"
          };
    logs.push(
      log(
        {
          runId,
          projectId: project.id,
          taskId: null,
          step: "scope",
          ruleHit: scope.ruleId,
          ruleText: ruleToHumanText(scope.ruleId, scope.ruleName, scope.source),
          inputs: {
            exposureBalance: project.exposureBalance,
            isSettledThisYear: project.isSettledThisYear,
            isNewWithin1y: project.isNewWithin1y,
            creditStart: project.creditStart,
            planCycle,
            windowStart: runPeriod.windowStart ?? null,
            windowEnd: runPeriod.windowEnd ?? null
          },
          output: { inScope: scope.inScope },
          result: scope.inScope ? "pass" : "excluded",
          reason: scope.reason,
          override: null,
          tagSnapshot: {
            projectTagIds: project.tagIds ?? [],
            ruleTagIds: ruleTagSnapshot(ruleset, scope.ruleId)
          }
        },
        now
      )
    );

    if (!scope.inScope) {
      plans.push({ project, frequency: null, assignee: null, assigneeBasis: null, assigneeRequiresManual: false });
      continue;
    }

    const frequency: FrequencyDecision =
      planCycle === "annual"
        ? evaluateFrequency(ruleset, ctx)
        : {
            onsite: newPlanOnsiteAxis(project, groupMemberCount),
            offsite: evaluateFrequencyAxis(ruleset, ctx, "offsite")
          };

    // One log per axis: 现场和非现场各有独立的制度依据，合并成一条会让业务只看得到其中一条。
    const frequencyInputs = {
      riskGrade: project.riskGrade,
      customerType: project.customerType,
      partyType: project.partyType,
      industry: project.industry,
      isNpl: project.isNpl,
      isOverdue: project.isOverdue ?? false,
      exposureBalance: project.exposureBalance,
      exposureInit: project.exposureInit,
      hospitalType: project.hospitalType,
      groupMemberCount: ctx.groupMemberCount,
      memberCount: project.memberCount,
      relatedPartyStockCount: project.relatedPartyStockCount,
      manualFrequencyRequested: project.manualFrequencyRequested ?? false,
      projectTags: project.tagIds ?? [],
      planCycle,
      windowStart: runPeriod.windowStart ?? null,
      windowEnd: runPeriod.windowEnd ?? null
    };
    for (const checkType of ["onsite", "offsite"] as const) {
      const axis = frequency[checkType];
      logs.push(
        log(
          {
            runId,
            projectId: project.id,
            taskId: null,
            step: "frequency",
            ruleHit: axis.ruleId,
            ruleText: ruleToHumanText(axis.ruleId, axis.ruleName, axis.source),
            inputs: { ...frequencyInputs, checkType },
            output: { checkType, value: axis.value, status: axis.status },
            result: axis.status === "rule_gap" ? "block" : axis.status === "manual_needed" ? "warn" : "pass",
            reason: axis.status === "rule_gap" ? axis.value.note ?? "待规则补全" : `${checkType === "onsite" ? "现场" : "非现场"}频次规则已覆盖`,
            override: null,
            tagSnapshot: {
              projectTagIds: project.tagIds ?? [],
              ruleTagIds: ruleTagSnapshot(ruleset, axis.ruleId)
            }
          },
          now
        )
      );
    }

    const assigneePriority = assignmentPriorityForRule(ruleset, frequency.onsite.ruleId);
    const effectiveAssigneePriority: AssignmentPriorityKey[] =
      planCycle !== "annual" && project.industry === "healthcare" && project.bizType === "direct_lease"
        ? ["healthcare_default", ...assigneePriority.filter((item) => item !== "healthcare_default")]
        : assigneePriority;
    const forceOwnershipMatch = false;
    const groupMaintainer = project.groupId ? groupMaintainerByGroupId.get(project.groupId) ?? null : null;
    const assigneeDecision = pickAssignee(project, people, assigneePoolMode, onsiteLoad, effectiveAssigneePriority, forceOwnershipMatch, groupMaintainer);
    if (assigneeDecision.person) {
      onsiteLoad.set(assigneeDecision.person.id, onsiteLoad.get(assigneeDecision.person.id) ?? 0);
    }
    logs.push(
      log(
        {
          runId,
          projectId: project.id,
          taskId: null,
          step: "assignee",
          ruleHit: assigneeDecision.basis.split(" ")[0] ?? "A-4",
          ruleText: assigneeDecision.basis,
          inputs: {
            dept: project.dept,
            bizType: project.bizType,
            isNpl: project.isNpl,
            maintainer: project.onsiteMaintainerName,
            maintainerId: project.onsiteMaintainerId ?? project.offsiteMaintainerId ?? null,
            groupId: project.groupId,
            priority: effectiveAssigneePriority,
            planCycle,
            projectTags: project.tagIds ?? []
          },
          output: {
            assigneeId: assigneeDecision.person?.id ?? null,
            assigneeName: assigneeDecision.person?.name ?? (project.dept.includes("上海") ? "上海分公司自检" : "待人工"),
            assigneeTags: assigneeDecision.person?.tagIds ?? []
          },
          result: assigneeDecision.person || project.dept.includes("上海") ? "pass" : "warn",
          reason: assigneeDecision.basis,
          override: null,
          tagSnapshot: {
            projectTagIds: project.tagIds ?? [],
            personTagIds: assigneeDecision.person?.tagIds ?? [],
            ruleTagIds: ruleTagSnapshot(ruleset, frequency.onsite.ruleId)
          }
        },
        now
      )
    );

    plans.push({
      project,
      frequency,
      assignee: assigneeDecision.person,
      assigneeBasis: assigneeDecision.basis,
      assigneeRequiresManual: Boolean(assigneeDecision.requiresManual)
    });
  }

  // key -> 该人该周已排入的现场任务数
  const personWeek = new Map<string, number>();
  // 检查以客户为单位：同一客户的多笔融资只在代表项目上生成任务，其余项目留说明日志，
  // 避免一个客户被排成多份检查（制度第八条）。
  for (const plan of plans) {
    const customer = customers.byProjectId.get(plan.project.id);
    if (!customer || customer.projectIds.length <= 1) continue;
    if (customer.representativeProjectId === plan.project.id) continue;
    plan.frequency = null;
    logs.push(
      log(
        {
          runId,
          projectId: plan.project.id,
          taskId: null,
          step: "frequency",
          ruleHit: "CUST-1",
          ruleText: "CUST-1 以客户为检查单位｜实施细则 §3 第八条 检查计划以客户（联合承租人中为主债务人）为检查单位制定",
          inputs: {
            customerName: customer.customerName,
            customerProjectIds: customer.projectIds,
            representativeProjectId: customer.representativeProjectId
          },
          output: { status: "covered", coveredBy: customer.representativeProjectId },
          result: "pass",
          reason: `本客户共有 ${customer.projectIds.length} 笔融资，检查已合并安排在项目 ${customer.representativeProjectId} 上。`,
          override: null
        },
        now
      )
    );
  }

  const inScopePlans = plans.filter((plan) => plan.frequency && frequencyDecisionStatus(plan.frequency) !== "rule_gap");
  const sortedForOnsite = [...inScopePlans].sort((a, b) => {
    const aCount = normalizeCount(a.frequency!.onsite.value, a.project, period) ?? 0;
    const bCount = normalizeCount(b.frequency!.onsite.value, b.project, period) ?? 0;
    return bCount - aCount || a.project.name.localeCompare(b.project.name, "zh-CN");
  });

  for (const plan of sortedForOnsite) {
    const onsiteCount = normalizeCount(plan.frequency!.onsite.value, plan.project, period);
    if (onsiteCount === null) {
      const task = createTask(runId, plan.project, {
        checkType: "onsite",
        occurrenceIndex: 1,
        occurrenceTotal: 1,
        assigneeId: plan.assignee?.id ?? null,
        assigneeName: plan.assignee?.name ?? "待人工",
        scheduledDate: null,
        endDate: null,
        dateBasis: "manual_needed",
        status: "manual_needed",
        isPlaced: false
      });
      tasks.push(task);
      logs.push(
        log(
          {
            runId,
            projectId: plan.project.id,
            taskId: task.id,
            step: "time",
            ruleHit: plan.frequency!.onsite.ruleId,
            ruleText: "按预警方案/不强制项目需人工确定时间",
            inputs: {},
            output: { status: "manual_needed" },
            result: "warn",
            reason: "规则已覆盖但次数需人工确定",
            override: null
          },
          now
        )
      );
      continue;
    }
    if (onsiteCount <= 0) continue;

    if (plan.assigneeRequiresManual) {
      for (let index = 0; index < onsiteCount; index += 1) {
        const task = createTask(runId, plan.project, {
          checkType: "onsite",
          occurrenceIndex: index + 1,
          occurrenceTotal: onsiteCount,
          assigneeId: null,
          assigneeName: "待人工",
          scheduledDate: null,
          endDate: null,
          dateBasis: "manual_needed",
          status: "manual_needed",
          isPlaced: false
        });
        tasks.push(task);
        logs.push(
          log(
            {
              runId,
              projectId: plan.project.id,
              taskId: task.id,
              step: "time",
              ruleHit: "A-1",
              ruleText: "人员关系标签缺失，需人工确认负责人和时间",
              inputs: { assigneeBasis: plan.assigneeBasis, projectTags: plan.project.tagIds ?? [] },
              output: { status: "manual_needed" },
              result: "warn",
              reason: plan.assigneeBasis ?? "人员关系标签缺失",
              override: null,
              tagSnapshot: {
                projectTagIds: plan.project.tagIds ?? [],
                ruleTagIds: ruleTagSnapshot(ruleset, plan.frequency!.onsite.ruleId)
              }
            },
            now
          )
        );
      }
      continue;
    }

    const anchor = pickAnchorMonth(plan.project);
    const targets =
      onsiteCount === 1
        ? [{ month: anchor.month, halfReq: null as "H1" | "H2" | null }]
        : [
            { month: Math.min(anchor.month, 5), halfReq: "H1" as const },
            { month: Math.max(Math.min(anchor.month + 6, 12), 7), halfReq: "H2" as const }
          ];

    for (let index = 0; index < onsiteCount; index += 1) {
      const target = targets[index] ?? {
        month: ((index * Math.max(1, Math.floor(12 / onsiteCount))) % 12) + 1,
        halfReq: null
      };
      const placedWeek = placeOnsite(plan.project, plan.assignee, target.month, target.halfReq, weeks, personWeek);
      const task = createTask(runId, plan.project, {
        checkType: "onsite",
        occurrenceIndex: index + 1,
        occurrenceTotal: onsiteCount,
        assigneeId: plan.assignee?.id ?? null,
        assigneeName: plan.assignee?.name ?? "上海分公司自检",
        scheduledDate: placedWeek,
        endDate: placedWeek ? endOfFiveWorkdayWindow(placedWeek) : null,
        dateBasis: placedWeek ? anchor.basis : "unplaceable",
        status: placedWeek ? "pending" : "unplaceable",
        isPlaced: Boolean(placedWeek)
      });
      tasks.push(task);

      if (placedWeek) {
        const placedKey = weekKey(plan.assignee?.id ?? null, placedWeek);
        personWeek.set(placedKey, (personWeek.get(placedKey) ?? 0) + 1);
        if (plan.assignee) onsiteLoad.set(plan.assignee.id, (onsiteLoad.get(plan.assignee.id) ?? 0) + 1);
      }

      logs.push(
        log(
          {
            runId,
            projectId: plan.project.id,
            taskId: task.id,
            step: "time",
            ruleHit: placedWeek ? "H-1/H-4/H-5" : "UNPLACEABLE",
            ruleText: placedWeek ? "现场按完整工作周排期，同人同周不重叠" : "全年无可用现场整周",
            inputs: { anchorMonth: anchor.month, targetMonth: target.month, halfReq: target.halfReq },
            output: { scheduledDate: placedWeek, endDate: task.endDate },
            result: placedWeek ? "pass" : "warn",
            reason: placedWeek ? `${task.scheduledDate}~${task.endDate}，依据 ${task.dateBasis}` : "负责人全年可用周已满，进入人工队列",
            override: null
          },
          now
        )
      );
    }
  }

  const weekRot = new Map<number, number>();
  const monthLoad = new Map<number, number>();

  for (const plan of [...inScopePlans].sort((a, b) => a.project.name.localeCompare(b.project.name, "zh-CN"))) {
    const offsiteCount = normalizeCount(plan.frequency!.offsite.value, plan.project, period);
    if (offsiteCount === null) {
      // 非现场轴命中「由部门确认」（内部客户 OFF-3 / 协同A OFF-4）。制度不强制，但业务
      // 必须表态，所以留一条待人工事项，而不是让它无声消失。
      const task = createTask(runId, plan.project, {
        checkType: "offsite",
        occurrenceIndex: 1,
        occurrenceTotal: 1,
        assigneeId: plan.assignee?.id ?? null,
        assigneeName: plan.assignee?.name ?? "待人工",
        scheduledDate: null,
        endDate: null,
        dateBasis: "manual_needed",
        status: "manual_needed",
        isPlaced: false
      });
      tasks.push(task);
      logs.push(
        log(
          {
            runId,
            projectId: plan.project.id,
            taskId: task.id,
            step: "time",
            ruleHit: plan.frequency!.offsite.ruleId,
            ruleText: ruleToHumanText(
              plan.frequency!.offsite.ruleId,
              plan.frequency!.offsite.ruleName,
              plan.frequency!.offsite.source
            ),
            inputs: { checkType: "offsite" },
            output: { status: "manual_needed" },
            result: "warn",
            reason: plan.frequency!.offsite.value.note ?? "非现场检查由部门确认是否安排",
            override: null
          },
          now
        )
      );
      continue;
    }
    if (!offsiteCount || offsiteCount < 1) continue;
    if (plan.assigneeRequiresManual) {
      for (let index = 0; index < offsiteCount; index += 1) {
        const task = createTask(runId, plan.project, {
          checkType: "offsite",
          occurrenceIndex: index + 1,
          occurrenceTotal: offsiteCount,
          assigneeId: null,
          assigneeName: "待人工",
          scheduledDate: null,
          endDate: null,
          dateBasis: "manual_needed",
          status: "manual_needed",
          isPlaced: false
        });
        tasks.push(task);
        logs.push(
          log(
            {
              runId,
              projectId: plan.project.id,
              taskId: task.id,
              step: "time",
              ruleHit: "A-1",
              ruleText: "人员关系标签缺失，非现场需人工确认",
              inputs: { assigneeBasis: plan.assigneeBasis, projectTags: plan.project.tagIds ?? [] },
              output: { status: "manual_needed" },
              result: "warn",
              reason: plan.assigneeBasis ?? "人员关系标签缺失",
              override: null,
              tagSnapshot: {
                projectTagIds: plan.project.tagIds ?? [],
                ruleTagIds: ruleTagSnapshot(ruleset, plan.frequency!.onsite.ruleId)
              }
            },
            now
          )
        );
      }
      continue;
    }
    const projectOnsiteDates = tasks
      .filter((task) => task.projectId === plan.project.id && task.checkType === "onsite" && task.scheduledDate)
      .map((task) => task.scheduledDate!);

    for (let index = 0; index < offsiteCount; index += 1) {
      const hardSafeWeeks = weeks.filter((week) => !offsiteGapScore(week, projectOnsiteDates).hard);
      const candidateWeeks = hardSafeWeeks.length ? hardSafeWeeks : weeks;
      const week = candidateWeeks
        .map((candidate) => {
          const score = offsiteGapScore(candidate, projectOnsiteDates);
          const month = monthOf(candidate);
          return {
            week: candidate,
            month,
            hard: score.hard,
            soft: score.soft,
            monthLoad: monthLoad.get(month) ?? 0,
            weekRot: weekRot.get(month) ?? 0
          };
        })
        .sort(
          (a, b) =>
            Number(a.hard) - Number(b.hard) ||
            Number(a.soft) - Number(b.soft) ||
            a.monthLoad - b.monthLoad ||
            a.weekRot - b.weekRot ||
            a.week.localeCompare(b.week)
        )[0]!.week;
      const month = monthOf(week);
      const rot = weekRot.get(month) ?? 0;
      monthLoad.set(month, (monthLoad.get(month) ?? 0) + 1);
      weekRot.set(month, rot + 1);

      const task = createTask(runId, plan.project, {
        checkType: "offsite",
        occurrenceIndex: index + 1,
        occurrenceTotal: offsiteCount,
        assigneeId: plan.assignee?.id ?? null,
        assigneeName: plan.assignee?.name ?? "上海分公司自检",
        scheduledDate: week,
        endDate: endOfFiveWorkdayWindow(week),
        dateBasis: "completion_window",
        status: "pending",
        isPlaced: true
      });
      tasks.push(task);
      logs.push(
        log(
          {
            runId,
            projectId: plan.project.id,
            taskId: task.id,
            step: "time",
            ruleHit: "H-2/S-1",
            ruleText: "非现场为 5 工作日完成窗口，全局按月份打散",
            inputs: { siteDates: projectOnsiteDates, monthLoad: Object.fromEntries(monthLoad) },
            output: { scheduledDate: week, endDate: task.endDate },
            result: offsiteGapScore(week, projectOnsiteDates).soft
              ? "warn"
              : "pass",
            reason: "完成窗口，非独占人力",
            override: null
          },
          now
        )
      );
    }
  }

  const validationConflicts = validateTasks(
    runId,
    tasks,
    calendar,
    new Map(people.map((person) => [person.id, onsiteWeekLimit(person)]))
  );
  conflicts.push(...validationConflicts);
  for (const project of projects) {
    const projectConflicts = conflicts.filter((conflict) => conflict.message.includes(project.id) || conflict.taskIds.some((taskId) => tasks.find((t) => t.id === taskId)?.projectId === project.id));
    logs.push(
      log(
        {
          runId,
          projectId: project.id,
          taskId: null,
          step: "validation",
          ruleHit: projectConflicts.length ? projectConflicts.map((conflict) => conflict.kind).join(",") : "H-0..H-5/S-1..S-2",
          ruleText: "日级硬/软约束校验",
          inputs: { taskCount: tasks.filter((task) => task.projectId === project.id).length },
          output: { conflicts: projectConflicts.map((conflict) => conflict.kind) },
          result: projectConflicts.some((conflict) => conflict.severity === "hard") ? "block" : projectConflicts.length ? "warn" : "pass",
          reason: projectConflicts.length ? projectConflicts.map((conflict) => conflict.message).join("；") : "无硬冲突",
          override: null
        },
        now
      )
    );
  }

  linkDecisionChains(logs);
  const audit = createAuditReport(projects.length, logs, tasks, conflicts);

  return {
    id: runId,
    runType,
    planCycle,
    reviewStatus: "needs_review",
    reviewedAt: null,
    reviewedBy: null,
    planPeriod: runPeriod,
    rulesetVersion: ruleset.version,
    inputSnapshotId: newId("snapshot"),
    status: "draft",
    supersedes: options.supersedes ?? null,
    isNamed: false,
    expiresAt: runType === "what_if" ? new Date(Date.parse(now) + 30 * 86_400_000).toISOString() : null,
    createdBy: options.createdBy ?? "dev-user",
    createdAt: now,
    publishedAt: null,
    tasks,
    decisionLogs: logs,
    conflicts,
    audit
  };
};

export const publish = (run: SchedulingRun): SchedulingRun => {
  if (!run.audit.publishable) {
    throw new Error("方案存在 RULE_GAP 或硬冲突，不能发布");
  }
  const now = new Date().toISOString();
  return {
    ...run,
    reviewStatus: "reviewed",
    reviewedAt: now,
    reviewedBy: "业务审核岗",
    status: "published",
    publishedAt: now
  };
};

export const overrideDecision = (
  run: SchedulingRun,
  taskId: string,
  field: "assigneeId" | "scheduledDate" | "manualDisposition" | "checkType",
  value: string | null,
  reason: string,
  operator = "dev-user"
): SchedulingRun => {
  const task = run.tasks.find((candidate) => candidate.id === taskId);
  if (!task) throw new Error(`Task not found: ${taskId}`);
  const prev = field === "manualDisposition" ? task.status : task[field];
  const nextTasks = renumberProjectTasks(
    run.tasks.map((candidate) => {
      if (candidate.id !== taskId) return candidate;
      if (field === "manualDisposition") {
        return value === "skip" ? skipManualTask(candidate) : reopenManualTask(candidate);
      }
      if (field === "scheduledDate") {
        return normalizeManualTaskState({
          ...candidate,
          scheduledDate: value,
          slotSource: "manual" as const,
          endDate: value ? endOfFiveWorkdayWindow(value) : null,
          dateBasis: value ? "manual_override" as const : "manual_needed" as const
        });
      }
      if (field === "checkType") {
        return {
          ...candidate,
          checkType: value === "offsite" ? "offsite" as const : "onsite" as const,
          slotSource: "manual" as const
        };
      }
      return normalizeManualTaskState({
        ...candidate,
        assigneeId: value,
        slotSource: "manual" as const
      });
    }),
    task.projectId
  );
  const now = new Date().toISOString();
  const overrideLog = log(
    {
      runId: run.id,
      projectId: task.projectId,
      taskId,
      step: "override",
      ruleHit: "override",
      ruleText: "人工覆写",
      inputs: { field, prev },
      output: { field, next: value },
      result: "warn",
      reason,
      override: { operator, reason, prev, next: value, at: now }
    },
    now
  );
  const conflicts = validateTasks(run.id, nextTasks, holidayCalendarFor(run.planPeriod.year));
  const decisionLogs = [...run.decisionLogs, overrideLog];
  linkDecisionChains(decisionLogs);
  return {
    ...run,
    tasks: nextTasks,
    decisionLogs,
    conflicts,
    audit: createAuditReport(run.audit.inputProjects, decisionLogs, nextTasks, conflicts)
  };
};

export const adjustProjectTaskCount = (
  run: SchedulingRun,
  project: Project,
  checkType: Task["checkType"],
  count: number,
  reason: string,
  operator = "dev-user"
): SchedulingRun => {
  const targetCount = Math.max(0, Math.floor(count));
  const currentTasks = run.tasks.filter((task) => task.projectId === project.id && task.checkType === checkType && task.status !== "exempted");
  const currentCount = currentTasks.length;
  if (currentCount === targetCount) return run;

  let nextTasks = [...run.tasks];
  if (targetCount < currentCount) {
    const removableIds = [...currentTasks]
      .sort((a, b) =>
        Number(a.status === "completed") - Number(b.status === "completed") ||
        b.occurrenceIndex - a.occurrenceIndex ||
        b.id.localeCompare(a.id)
      )
      .slice(0, currentCount - targetCount)
      .map((task) => task.id);
    const removable = new Set(removableIds);
    nextTasks = nextTasks.filter((task) => !removable.has(task.id));
  } else {
    for (let index = currentCount; index < targetCount; index += 1) {
      nextTasks.push({
        ...createTask(run.id, project, {
          checkType,
          occurrenceIndex: index + 1,
          occurrenceTotal: targetCount,
          assigneeId: null,
          assigneeName: "待人工",
          scheduledDate: null,
          endDate: null,
          dateBasis: "manual_needed",
          status: "manual_needed",
          isPlaced: false
        }),
        slotSource: "manual"
      });
    }
  }

  nextTasks = renumberProjectTasks(nextTasks, project.id);
  const now = new Date().toISOString();
  const overrideLog = log(
    {
      runId: run.id,
      projectId: project.id,
      taskId: null,
      step: "override",
      ruleHit: "override",
      ruleText: "人工调整检查次数",
      inputs: { field: `${checkType}TaskCount`, prev: currentCount },
      output: { field: `${checkType}TaskCount`, next: targetCount },
      result: "warn",
      reason,
      override: { operator, reason, prev: currentCount, next: targetCount, at: now }
    },
    now
  );
  const conflicts = validateTasks(run.id, nextTasks, holidayCalendarFor(run.planPeriod.year));
  const decisionLogs = [...run.decisionLogs, overrideLog];
  linkDecisionChains(decisionLogs);
  return {
    ...run,
    tasks: nextTasks,
    decisionLogs,
    conflicts,
    audit: createAuditReport(run.audit.inputProjects, decisionLogs, nextTasks, conflicts)
  };
};

export const recompute = (
  _run: SchedulingRun,
  _fromStep: "scope" | "frequency" | "assignee" | "time" | "validation",
  period: PlanPeriod,
  projects: Project[],
  options: GenerateRunOptions = {}
) =>
  generateRun(period, projects, {
    ...options,
    supersedes: _run.id,
    runType: options.runType ?? "manual_recompute"
  });
