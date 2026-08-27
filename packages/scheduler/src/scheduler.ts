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
import { businessRuleByTechnicalId } from "./business-rules.js";
import {
  availableWeeks,
  resolveHolidayCalendar,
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
import {
  DEFAULT_ONSITE_PER_WEEK,
  capacityOf,
  createGreedyTaskPlacer
} from "./task-placer.js";
import { buildGroupMemberCounts } from "./importer.js";
import { buildPeopleFromProjects, defaultAssignmentPriority, peopleForMode, pickAssignee } from "./people.js";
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

/**
 * 冲突的稳定身份。
 *
 * validateTasks 每次都重算并用 newId 发新 ID，所以 conflict.id 不能用来记「这条已经处理过」——
 * 下一次任何改动都会把它冲掉。同一组任务上的同一类冲突，键必须恒定，
 * 业务的放行/接受决定才留得住。
 */
export const conflictKey = (conflict: Pick<Conflict, "kind" | "taskIds">) =>
  `${conflict.kind}:${[...conflict.taskIds].sort().join("|")}`;

/** 放行/接受的决定记在决策日志里，这是识别那条日志的标记。 */
const CONFLICT_DECISION_RULE = "conflict";

export type ConflictDecision = {
  conflictKey: string;
  status: "resolved" | "overridden";
  reason: string;
  operator: string;
  at: string;
};

/** 从决策日志里把冲突决定读出来。后写的覆盖先写的，业务可以改主意。 */
export const conflictDecisionsFromLogs = (logs: DecisionLog[]): Map<string, ConflictDecision> => {
  const decisions = new Map<string, ConflictDecision>();
  for (const entry of logs) {
    if (entry.step !== "override" || entry.ruleHit !== CONFLICT_DECISION_RULE) continue;
    const key = typeof entry.output?.conflictKey === "string" ? entry.output.conflictKey : null;
    const status = entry.output?.status === "resolved" || entry.output?.status === "overridden" ? entry.output.status : null;
    if (!key || !status) continue;
    decisions.set(key, {
      conflictKey: key,
      status,
      reason: entry.override?.reason ?? entry.reason,
      operator: entry.override?.operator ?? "unknown",
      at: entry.override?.at ?? entry.createdAt
    });
  }
  return decisions;
};

/**
 * 把业务做过的决定回填到刚算出来的冲突上。
 *
 * audit 与 issue-board 早就按 status === "open" 过滤了，只是从来没有代码写过别的值——
 * 这里补上的正是那个缺失的写入方。
 */
const applyConflictDecisions = (conflicts: Conflict[], logs: DecisionLog[]): Conflict[] => {
  const decisions = conflictDecisionsFromLogs(logs);
  if (!decisions.size) return conflicts;
  return conflicts.map((conflict) => {
    const decision = decisions.get(conflictKey(conflict));
    if (!decision) return conflict;
    return {
      ...conflict,
      status: decision.status,
      resolution: { reason: decision.reason, operator: decision.operator, at: decision.at }
    };
  });
};

const validateTasks = (
  runId: string,
  tasks: Task[],
  calendar: HolidayCalendar,
  onsiteWeekLimitById: Map<string, number> = new Map(),
  /** 已有的决策日志。业务放行过的冲突不再算作未处理。 */
  decisionLogs: DecisionLog[] = []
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

  return applyConflictDecisions(conflicts, decisionLogs);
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
  const calendar = resolveHolidayCalendar(period.year);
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

  // 时间放置委托给 TaskPlacer（贪心实现），主流程不关心怎么挑周次。
  const placer = createGreedyTaskPlacer(weeks);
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
            // 这一支底下躺着七条规则，其中 R1/R3/R4/OFF-3/OFF-4 的制度口径是
            // 「部门确认是否安排检查」，跟次数没关系。原先这里对所有任务盖同一句
            // 「次数需人工确定」，业务正要做决定时看到的是一句错话。
            reason:
              businessRuleByTechnicalId(plan.frequency!.onsite.ruleId)?.businessOutcome ??
              "制度未给出固定口径，需要业务人员确认",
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
      const placedWeek = placer.place({
        project: plan.project,
        assignee: plan.assignee,
        targetMonth: target.month,
        halfRequirement: target.halfReq,
        notBefore: twoYearDueDate(plan.project)
      });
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
        placer.commit(plan.assignee?.id ?? null, placedWeek);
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
    new Map(people.map((person) => [person.id, capacityOf(person).weeklyLimit]))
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

  /*
    「生成年度检查计划」就是发布这个动作本身。

    此前另有一条 publish() 路径，但界面从来没有调用过它——顶栏那颗「可正式发布」
    是个没有 onClick 的按钮。于是正式方案永远停在 draft、reviewedBy 永远是空，
    而 verify:runtime 测的却是界面做不到的 生成→publish→归档 流程，所以一直是绿的。

    这个动作本身就是有闸门把守的：四道准备闸门全绿、且 publishable 为真才能触发。
    所以生成正式方案的人就是把它定为正式的人，如实记下来。
  */
  const isOfficial = runType === "official";
  const operator = options.createdBy ?? "dev-user";

  return {
    id: runId,
    runType,
    planCycle,
    reviewStatus: isOfficial ? "reviewed" : "needs_review",
    reviewedAt: isOfficial ? now : null,
    reviewedBy: isOfficial ? operator : null,
    planPeriod: runPeriod,
    rulesetVersion: ruleset.version,
    inputSnapshotId: newId("snapshot"),
    status: isOfficial ? "published" : "draft",
    supersedes: options.supersedes ?? null,
    isNamed: false,
    expiresAt: runType === "what_if" ? new Date(Date.parse(now) + 30 * 86_400_000).toISOString() : null,
    createdBy: operator,
    createdAt: now,
    publishedAt: isOfficial ? now : null,
    tasks,
    decisionLogs: logs,
    conflicts,
    audit
  };
};

/**
 * 人工确认「安排检查」时给待人工任务落位。
 *
 * 为什么需要它：待人工任务缺的是开始日期，而制度要业务确认的是「这个客户今年查不查」，
 * 不是「哪天查」。此前界面逼着业务自己敲一个日期，否则保存按钮不亮——把系统的活推给了人，
 * 而系统给同一份方案里另外八十多个任务全都自动排了日期。
 *
 * 落位口径与 generateRun 完全一致：现场走 createGreedyTaskPlacer（容量、每周上限、
 * 上下半年、两年一次），非现场走「与本项目现场错开 28 天 + 月度负荷均衡」。
 * 这里不重写任何约束——重写就会变成第二份口径，而这个仓库被口径漂移坑过。
 *
 * 找不到安全周时返回 null，调用方据此报「排不进去」，而不是硬塞一个会冲突的日期。
 */
const arrangeManualTask = (
  run: SchedulingRun,
  task: Task,
  people: Person[],
  projects: Project[]
): { scheduledDate: string; dateBasis: Task["dateBasis"] } | null => {
  const calendar = resolveHolidayCalendar(run.planPeriod.year);
  const weeks = availableWeeks(run.planPeriod.year, calendar);
  if (!weeks.length) return null;

  const project = projects.find((item) => item.id === task.projectId) ?? null;
  const siblings = run.tasks.filter(
    (item) => item.projectId === task.projectId && item.id !== task.id && item.status !== "exempted" && item.scheduledDate
  );

  if (task.checkType === "onsite") {
    // 现场也要避开本项目非现场的 28 天窗口（H-2）。
    // generateRun 里不需要这一步，因为它先排现场、再让非现场避开——靠的是顺序。
    // 但重排一个已排的现场任务时，非现场早就落好了，不加这个约束就永远修不掉 H-2：
    // 落位器会把它放回原来那一周，用户看到「重排了但冲突还在」。
    const projectOffsiteDates = siblings
      .filter((item) => item.checkType === "offsite")
      .map((item) => item.scheduledDate!);
    const usableWeeks = weeks.filter((week) => !offsiteGapScore(week, projectOffsiteDates).hard);
    const placer = createGreedyTaskPlacer(usableWeeks.length ? usableWeeks : weeks);
    // 先把方案里已排的现场任务灌进放置器，容量才反映真实占用；
    // 不灌的话会把本任务排进一个已经满员的周，落位完立刻变成 H-4 冲突。
    for (const placed of run.tasks) {
      if (placed.id !== task.id && placed.checkType === "onsite" && placed.isPlaced && placed.scheduledDate) {
        placer.commit(placed.assigneeId, placed.scheduledDate);
      }
    }
    const assignee = people.find((person) => person.id === task.assigneeId) ?? null;
    const anchor = project ? pickAnchorMonth(project) : { month: 6, basis: "balanced" as const };
    // 同项目已有一次现场时，本次必须落到另外半年（H-1）。
    const otherOnsite = siblings.filter((item) => item.checkType === "onsite");
    const halfRequirement =
      otherOnsite.length === 1 ? (halfOf(otherOnsite[0]!.scheduledDate!) === "H1" ? ("H2" as const) : ("H1" as const)) : null;
    const week = placer.place({
      project: project ?? ({ id: task.projectId } as Project),
      assignee,
      targetMonth: anchor.month,
      halfRequirement,
      notBefore: project ? twoYearDueDate(project) : null
    });
    return week ? { scheduledDate: week, dateBasis: anchor.basis } : null;
  }

  // 非现场：先排除与本项目现场间隔不足 28 天的周（H-2），再挑当月负荷最轻的。
  const projectOnsiteDates = siblings
    .filter((item) => item.checkType === "onsite")
    .map((item) => item.scheduledDate!);
  const monthLoad = new Map<number, number>();
  for (const placed of run.tasks) {
    if (placed.id !== task.id && placed.checkType === "offsite" && placed.scheduledDate) {
      const month = monthOf(placed.scheduledDate);
      monthLoad.set(month, (monthLoad.get(month) ?? 0) + 1);
    }
  }
  const safeWeeks = weeks.filter((week) => !offsiteGapScore(week, projectOnsiteDates).hard);
  const candidates = safeWeeks.length ? safeWeeks : weeks;
  const week = candidates
    .map((candidate) => ({
      week: candidate,
      soft: offsiteGapScore(candidate, projectOnsiteDates).soft,
      load: monthLoad.get(monthOf(candidate)) ?? 0
    }))
    .sort((a, b) => Number(a.soft) - Number(b.soft) || a.load - b.load || a.week.localeCompare(b.week))[0]?.week;
  return week ? { scheduledDate: week, dateBasis: "completion_window" } : null;
};

/** 人工确认动作。skip=本年不安排，arrange=确认安排（由系统落位），reopen=退回待确认。 */
export type ManualDisposition = "skip" | "arrange" | "reopen";

export class ManualArrangeUnplaceableError extends Error {
  constructor(task: Task) {
    super(
      `${task.projectName} 的${task.checkType === "onsite" ? "现场" : "非现场"}检查排不进今年任何一个可用周次——` +
        "负责人的周次可能已排满。请改派负责人，或在「调整」里手动指定日期。"
    );
    this.name = "ManualArrangeUnplaceableError";
  }
}

export const overrideDecision = (
  run: SchedulingRun,
  taskId: string,
  field: "assigneeId" | "scheduledDate" | "manualDisposition" | "checkType",
  value: string | null,
  reason: string,
  operator = "dev-user",
  /** arrange 需要 people/projects 才能按与自动排期相同的口径落位；其余动作用不到。 */
  context: { people?: Person[]; projects?: Project[] } = {}
): SchedulingRun => {
  const task = run.tasks.find((candidate) => candidate.id === taskId);
  if (!task) throw new Error(`Task not found: ${taskId}`);
  const arranged =
    field === "manualDisposition" && value === "arrange"
      ? arrangeManualTask(run, task, context.people ?? [], context.projects ?? [])
      : null;
  if (field === "manualDisposition" && value === "arrange" && !arranged) {
    throw new ManualArrangeUnplaceableError(task);
  }
  const prev = field === "manualDisposition" ? task.status : task[field];
  const nextTasks = renumberProjectTasks(
    run.tasks.map((candidate) => {
      if (candidate.id !== taskId) return candidate;
      if (field === "manualDisposition") {
        if (value === "skip") return skipManualTask(candidate);
        if (value === "arrange" && arranged) {
          return normalizeManualTaskState({
            ...candidate,
            scheduledDate: arranged.scheduledDate,
            endDate: endOfFiveWorkdayWindow(arranged.scheduledDate),
            dateBasis: arranged.dateBasis,
            slotSource: "manual" as const
          });
        }
        return reopenManualTask(candidate);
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
  // 先拼日志再算冲突：冲突的放行决定就存在日志里，顺序反了本次决定看不到。
  const decisionLogs = [...run.decisionLogs, overrideLog];
  linkDecisionChains(decisionLogs);
  const conflicts = validateTasks(run.id, nextTasks, resolveHolidayCalendar(run.planPeriod.year), new Map(), decisionLogs);
  return {
    ...run,
    tasks: nextTasks,
    decisionLogs,
    conflicts,
    audit: createAuditReport(run.audit.inputProjects, decisionLogs, nextTasks, conflicts)
  };
};

/**
 * 系统重排：给一个已排任务另找一个不冲突的周次。
 *
 * 四种硬冲突全都能靠重排解决，因为落位器本来就在避开它们——
 * H-5 靠 availableWeeks 只返回完整工作周，H-4 靠 weeklyLimit，
 * H-1 靠 halfRequirement，H-2 靠 offsiteGapScore 排除不足 28 天的周。
 * 所以这里直接复用 arrangeManualTask，不写第二套落位逻辑。
 *
 * 重排优先于放行：能改到不冲突就不该带着偏离发布。
 */
export const rescheduleTask = (
  run: SchedulingRun,
  taskId: string,
  reason: string,
  operator = "dev-user",
  context: { people?: Person[]; projects?: Project[] } = {}
): SchedulingRun => {
  const task = run.tasks.find((candidate) => candidate.id === taskId);
  if (!task) throw new Error(`Task not found: ${taskId}`);
  const placed = arrangeManualTask(run, task, context.people ?? [], context.projects ?? []);
  if (!placed) throw new ManualArrangeUnplaceableError(task);
  // 落位算出来的周次和现在一样，说明冲突不是这个任务能自己让开的
  // （例如 H-4 里另一个任务才是后来的），如实告诉用户去改另一个。
  if (placed.scheduledDate === task.scheduledDate) {
    throw new RescheduleNoBetterSlotError(task);
  }
  return overrideDecision(run, taskId, "scheduledDate", placed.scheduledDate, reason, operator, context);
};

export class RescheduleNoBetterSlotError extends Error {
  constructor(task: Task) {
    super(
      `${task.projectName} 重排后仍是同一个周次——换这个任务解决不了冲突。` +
        "请改另一条相关任务的时间，或调整负责人。"
    );
    this.name = "RescheduleNoBetterSlotError";
  }
}

/**
 * 对一条时间冲突做出决定：硬冲突「例外放行」，软冲突「已确认接受」。
 *
 * 硬冲突是制度硬要求（上下半年各一次、错开 28 天、同人同周上限、不排进节假日），
 * 放行等于带着已知偏离发布，所以理由必填、记录操作人，导出报告里也会标出来。
 * 优先走「系统重排」——能改到不冲突就不该放行。
 *
 * 决定按稳定键存进决策日志，不另起状态容器：留痕天然完整，
 * 也不用改 SchedulingRun 的形状。
 */
export const decideConflict = (
  run: SchedulingRun,
  key: string,
  status: "resolved" | "overridden",
  reason: string,
  operator = "dev-user"
): SchedulingRun => {
  const target = run.conflicts.find((conflict) => conflictKey(conflict) === key);
  if (!target) throw new Error(`Conflict not found: ${key}`);
  if (!reason.trim()) {
    throw new ConflictDecisionReasonRequiredError(target);
  }
  const now = new Date().toISOString();
  const decisionLog = log(
    {
      runId: run.id,
      projectId: run.tasks.find((task) => target.taskIds.includes(task.id))?.projectId ?? "",
      taskId: target.taskIds[0] ?? null,
      step: "override",
      ruleHit: CONFLICT_DECISION_RULE,
      ruleText: status === "overridden" ? "硬冲突例外放行" : "软冲突已确认接受",
      inputs: { conflictKind: target.kind, message: target.message },
      output: { conflictKey: key, status },
      result: "warn",
      reason: reason.trim(),
      override: { operator, reason: reason.trim(), prev: "open", next: status, at: now }
    },
    now
  );
  const decisionLogs = [...run.decisionLogs, decisionLog];
  linkDecisionChains(decisionLogs);
  const conflicts = validateTasks(run.id, run.tasks, resolveHolidayCalendar(run.planPeriod.year), new Map(), decisionLogs);
  return {
    ...run,
    decisionLogs,
    conflicts,
    audit: createAuditReport(run.audit.inputProjects, decisionLogs, run.tasks, conflicts)
  };
};

export class ConflictDecisionReasonRequiredError extends Error {
  constructor(conflict: Conflict) {
    super(
      conflict.severity === "hard"
        ? `例外放行「${conflict.message}」必须填写理由——这是带着已知的制度偏离发布，理由会写入审计留痕。`
        : `确认接受「${conflict.message}」需要填写说明，说明会写入审计留痕。`
    );
    this.name = "ConflictDecisionReasonRequiredError";
  }
}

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
  const decisionLogs = [...run.decisionLogs, overrideLog];
  linkDecisionChains(decisionLogs);
  const conflicts = validateTasks(run.id, nextTasks, resolveHolidayCalendar(run.planPeriod.year), new Map(), decisionLogs);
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
