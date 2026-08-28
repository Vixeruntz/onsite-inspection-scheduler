import { labelMaps, type DecisionLog, type Project, type SchedulingRun, type Task } from "@inspection/domain";
import { businessRuleByTechnicalId } from "./business-rules.js";
import { writeWorkbookFile, type WorkbookRow, type WorkbookSheets } from "./workbook.js";

const checkTypeLabel = (type: Task["checkType"]) => labelMaps.checkType[type];
const planCycleLabel = (run: SchedulingRun) => labelMaps.planCycle[run.planCycle ?? "annual"];
const reviewStatusLabel = (run: SchedulingRun) => labelMaps.reviewStatus[run.reviewStatus ?? "needs_review"];

const taskStatusLabel: Record<Task["status"], string> = {
  pending: "待执行",
  completed: "已完成",
  delayed: "延期",
  exempted: "人工确认不安排",
  unplaceable: "需人工改期",
  manual_needed: "待人工确认"
};

const dateBasisLabel: Record<Task["dateBasis"], string> = {
  history: "参考历史时间",
  term_half: "按期限中点",
  credit_anniversary: "按授信周年",
  balanced: "负荷均衡",
  balanced_shift: "负荷均衡后顺延",
  completion_window: "完成窗口",
  unplaceable: "无可用完整工作周",
  manual_needed: "发布前人工确认",
  manual_override: "人工调整"
};

const slotSourceLabel: Record<Task["slotSource"], string> = {
  system: "系统生成",
  manual: "人工调整"
};

const stepLabel: Record<DecisionLog["step"], string> = {
  scope: "数据准备/入池",
  frequency: "规则判断/频次",
  assignee: "人员匹配",
  time: "时间安排",
  validation: "发布校验",
  override: "人工调整"
};

const resultLabel: Record<DecisionLog["result"], string> = {
  pass: "通过",
  warn: "提示",
  block: "阻断",
  excluded: "免检"
};

const conflictSeverityLabel: Record<SchedulingRun["conflicts"][number]["severity"], string> = {
  hard: "阻断",
  soft: "提示"
};

const conflictStatusLabel: Record<SchedulingRun["conflicts"][number]["status"], string> = {
  open: "待处理",
  resolved: "已解决",
  overridden: "已人工处理"
};

const formatWindow = (task: Task) =>
  task.scheduledDate && task.endDate ? `${task.scheduledDate}~${task.endDate.slice(5)}` : "待人工";

const monthOf = (task: Task) => task.scheduledDate ? Number(task.scheduledDate.slice(5, 7)) : null;

const businessRuleLabel = (ruleId: string | null | undefined) => {
  if (!ruleId || ruleId === "RULE_GAP") return "检查口径待补全";
  if (ruleId === "override") return "人工调整";
  return businessRuleByTechnicalId(ruleId)?.businessTitle ?? "业务规则";
};

const countBy = <T>(items: T[], keyFn: (item: T) => string) => {
  const rows = new Map<string, number>();
  for (const item of items) rows.set(keyFn(item), (rows.get(keyFn(item)) ?? 0) + 1);
  return [...rows.entries()].map(([name, count]) => ({ 分类: name, 数量: count }));
};

const projectIdsInScope = (run: SchedulingRun) => [...new Set(run.tasks.map((task) => task.projectId))];

const makeSummaryRows = (run: SchedulingRun): WorkbookRow[] => {
  const tasks = run.tasks;
  const projectCount = projectIdsInScope(run).length;
  const manualTasks = tasks.filter((task) => task.status === "manual_needed" || task.status === "unplaceable").length;
  const placedTasks = tasks.filter((task) => task.isPlaced).length;
  const manuallySkippedTasks = tasks.filter((task) => task.status === "exempted" && task.slotSource === "manual").length;
  return [
    { 项目: "年度", 内容: run.planPeriod.year },
    { 项目: "计划类型", 内容: planCycleLabel(run) },
    { 项目: "计划窗口", 内容: run.planPeriod.windowStart && run.planPeriod.windowEnd ? `${run.planPeriod.windowStart}~${run.planPeriod.windowEnd}` : "全年" },
    { 项目: "审核状态", 内容: reviewStatusLabel(run) },
    { 项目: "项目总数", 内容: run.audit.inputProjects },
    { 项目: "纳入检查项目", 内容: projectCount || run.audit.inScope },
    { 项目: "免检/不纳入项目", 内容: run.audit.excluded },
    { 项目: "现场任务", 内容: run.audit.onsiteTasks },
    { 项目: "非现场任务", 内容: run.audit.offsiteTasks },
    { 项目: "已排入任务", 内容: placedTasks },
    { 项目: "待人工任务", 内容: manualTasks },
    { 项目: "人工确认不安排任务", 内容: manuallySkippedTasks },
    { 项目: "阻断冲突", 内容: run.audit.hardConflicts },
    { 项目: "人工调整", 内容: run.audit.manualOverrides },
    { 项目: "审核时间", 内容: run.reviewedAt ?? "" },
    { 项目: "生成时间", 内容: run.createdAt },
    { 项目: "发布版本", 内容: run.rulesetVersion }
  ];
};

type WorkbookContext = {
  projects?: Project[];
};

const projectMapFrom = (projects?: Project[]) => new Map((projects ?? []).map((project) => [project.id, project]));

const makeCategoryRows = (run: SchedulingRun, context: WorkbookContext): WorkbookRow[] => {
  const tasks = run.tasks;
  const uniqueProjects = new Map<string, Task>();
  for (const task of tasks) if (!uniqueProjects.has(task.projectId)) uniqueProjects.set(task.projectId, task);
  const projectById = projectMapFrom(context.projects);
  const inScopeProjects = [...uniqueProjects.keys()]
    .map((id) => projectById.get(id))
    .filter((project): project is Project => Boolean(project));
  const projectCategoryRows = inScopeProjects.length
    ? [
        ...countBy(inScopeProjects, (project) => labelMaps.customerType[project.customerType]).map((row) => ({ 统计维度: "客户类型", ...row })),
        ...countBy(inScopeProjects, (project) => labelMaps.riskGrade[project.riskGrade]).map((row) => ({ 统计维度: "风险分类", ...row })),
        ...countBy(inScopeProjects, (project) => labelMaps.industry[project.industry]).map((row) => ({ 统计维度: "行业", ...row })),
        ...countBy(inScopeProjects, (project) => labelMaps.bizType[project.bizType]).map((row) => ({ 统计维度: "业务类型", ...row }))
      ]
    : countBy([...uniqueProjects.values()], (task) => task.projectName.includes("内部") ? "内部/集团内" : task.projectName.includes("保理") ? "保理" : "一般项目")
      .map((row) => ({ 统计维度: "项目名称识别", ...row }));
  return [
    { 统计维度: "项目类别", 分类: "纳入检查", 数量: uniqueProjects.size || run.audit.inScope },
    { 统计维度: "项目类别", 分类: "免检/不纳入", 数量: run.audit.excluded },
    ...projectCategoryRows,
    ...countBy(tasks.filter((task) => task.status !== "exempted"), (task) => checkTypeLabel(task.checkType)).map((row) => ({ 统计维度: "检查形式", ...row })),
    ...countBy(tasks.filter((task) => task.status !== "exempted"), (task) => task.assigneeName ?? "待人工").map((row) => ({ 统计维度: "负责人", ...row })),
    ...countBy(tasks, (task) => task.status === "exempted" ? "人工确认不安排" : task.status === "manual_needed" || task.status === "unplaceable" ? "待人工" : task.isPlaced ? "已排入" : "未排入")
      .map((row) => ({ 统计维度: "任务状态", ...row }))
  ];
};

/**
 * 一条检查任务在业务口径下的状态。
 *
 * 原先这里有三列在说同一件事：任务状态、排入状态、待人工处理。业务读表时要在
 * 三列之间自己对照才知道到底什么情况，而三列还可能互相矛盾。合成一列。
 */
const taskBusinessStatus = (task: Task) =>
  task.status === "exempted"
    ? "本年不安排"
    : task.status === "manual_needed" || task.status === "unplaceable"
      ? "待人工确认"
      : task.isPlaced
        ? taskStatusLabel[task.status]
        : "未排入";

const windowText = (task: Task, field: "scheduledDate" | "endDate") =>
  task.status === "exempted" ? "本年不安排" : task[field] ?? "待人工确认";

/**
 * 检查排期表的一行。**这是唯一一份列定义**——完整报告的「正式排期」表和排期页
 * 单独导出的「检查排期表」都用它。
 *
 * 同一件事若有两套列必然漂移，这个仓库被口径漂移坑过（R5 判定曾散在三处）。
 *
 * 剔除掉的旧列及理由：
 * 项目编号保留：业务和系统之间就是用 T14、R5 这样的编号对话的，
 * 而且客户名称相近时它是唯一能消歧的东西。
 * - 时间依据：引擎内部概念（balanced / manual_override 这类），业务读不懂。
 *   排期来源保留——它是「系统生成 / 人工调整」，审计要看这条日期有没有人改过
 * - 任务状态 / 排入状态 / 待人工处理：三列说同一件事，已合成「状态」
 * - 计划类型 / 审核状态：每行重复同一个值，改放「发布摘要」页
 * - 月份：开始日期已经含月份
 * - 报告引用：执行阶段才有值，排期表里恒为空
 */
const scheduleRow = (task: Task, project: Project | undefined): WorkbookRow => ({
  项目编号: task.projectId,
  负责人: task.assigneeName ?? "待安排",
  开始日期: windowText(task, "scheduledDate"),
  结束日期: windowText(task, "endDate"),
  客户名称: project?.customerName ?? project?.name ?? task.projectName,
  融资项目名称: project?.projectName ?? "",
  检查形式: checkTypeLabel(task.checkType),
  第几次: `${task.occurrenceIndex}/${task.occurrenceTotal}`,
  状态: taskBusinessStatus(task),
  // 保留排期来源：它的取值是「系统生成 / 人工调整」，本来就是业务语言，
  // 而且是审计要的信息——这条日期是系统排的还是有人改过。
  // 读不懂的是 时间依据（balanced / manual_override 这类引擎内部取值），那个才该去掉。
  排期来源: slotSourceLabel[task.slotSource]
});

/**
 * 真实样表 22 列里没有「融资项目名称」这个概念——业务以「商业伙伴名称」为准，
 * 于是这一列在两份下发文件里 100% 为空。导入器仍支持 项目名称/合同名称 等别名，
 * 别的表可能有值，所以不是删掉列，而是整列无值时不出这一列：空列比没有列更糟。
 */
const optionalScheduleColumns = ["融资项目名称"];

const withoutEmptyColumns = (rows: WorkbookRow[], optionalKeys: string[]): WorkbookRow[] => {
  const blank = optionalKeys.filter((key) => rows.every((row) => !String(row[key] ?? "").trim()));
  if (!blank.length) return rows;
  return rows.map((row) => {
    const next = { ...row };
    for (const key of blank) delete next[key];
    return next;
  });
};

/** 下发给检查人：按负责人、再按开始日期排。回答的是「我什么时候去查谁」。 */
export const scheduleSheetRows = (run: SchedulingRun, projects: Project[]): WorkbookRow[] => {
  const projectById = projectMapFrom(projects);
  const rows = run.tasks
    .map((task) => scheduleRow(task, projectById.get(task.projectId)))
    .sort(
      (a, b) =>
        String(a.负责人).localeCompare(String(b.负责人), "zh-CN") ||
        String(a.开始日期).localeCompare(String(b.开始日期)) ||
        String(a.客户名称).localeCompare(String(b.客户名称), "zh-CN")
    );
  return withoutEmptyColumns(rows, optionalScheduleColumns);
};

const makeScheduleRows = (run: SchedulingRun, context: WorkbookContext): WorkbookRow[] =>
  scheduleSheetRows(run, context.projects ?? []);

const makeRuleRows = (run: SchedulingRun, context: WorkbookContext): WorkbookRow[] => {
  const projectById = projectMapFrom(context.projects);
  const logsByProject = new Map<string, DecisionLog[]>();
  for (const log of run.decisionLogs) {
    const rows = logsByProject.get(log.projectId) ?? [];
    rows.push(log);
    logsByProject.set(log.projectId, rows);
  }
  return [...logsByProject.entries()].map(([projectId, logs]) => {
    const tasks = run.tasks.filter((task) => task.projectId === projectId);
    const executableTasks = tasks.filter((task) => task.status !== "exempted");
    const project = projectById.get(projectId);
    const frequencyLogs = logs.filter((log) => log.step === "frequency");
    const blockingLogs = logs.filter((log) => log.result === "block");
    const manualLogs = logs.filter((log) => log.result === "warn");
    return {
      项目编号: projectId,
      项目名称: tasks[0]?.projectName ?? projectId,
      计划类型: planCycleLabel(run),
      计划窗口: run.planPeriod.windowStart && run.planPeriod.windowEnd ? `${run.planPeriod.windowStart}~${run.planPeriod.windowEnd}` : "全年",
      是否当年新增: project?.creditStart?.startsWith(`${run.planPeriod.year}-`) ? "是" : "否",
      计划时剩余风险敞口: project?.exposureBalance ?? "",
      客户类型: project ? labelMaps.customerType[project.customerType] : "",
      风险分类: project ? labelMaps.riskGrade[project.riskGrade] : "",
      行业: project ? labelMaps.industry[project.industry] : "",
      业务类型: project ? labelMaps.bizType[project.bizType] : "",
      现场任务: executableTasks.filter((task) => task.checkType === "onsite").length,
      非现场任务: executableTasks.filter((task) => task.checkType === "offsite").length,
      命中规则: [...new Set(frequencyLogs.map((log) => businessRuleLabel(log.ruleHit)))].join("；") || "无频次任务",
      阻断原因: blockingLogs.map((log) => log.reason).join("；"),
      待人工原因: manualLogs.map((log) => log.reason).join("；"),
      任务负责人: [...new Set(tasks.map((task) => task.assigneeName ?? "待安排"))].join("、"),
      时间安排: tasks.map(formatWindow).join("；")
    };
  });
};

const makePeopleRows = (run: SchedulingRun): WorkbookRow[] => {
  const people = new Map<string, WorkbookRow>();
  for (const task of run.tasks.filter((item) => item.status !== "exempted")) {
    const key = task.assigneeName ?? "待人工";
    const row = people.get(key) ?? {
      负责人: key,
      现场任务: 0,
      非现场任务: 0,
      待人工任务: 0,
      未排入任务: 0,
      "1月": 0,
      "2月": 0,
      "3月": 0,
      "4月": 0,
      "5月": 0,
      "6月": 0,
      "7月": 0,
      "8月": 0,
      "9月": 0,
      "10月": 0,
      "11月": 0,
      "12月": 0
    };
    if (task.checkType === "onsite") row.现场任务 = Number(row.现场任务) + 1;
    if (task.checkType === "offsite") row.非现场任务 = Number(row.非现场任务) + 1;
    if (task.status === "manual_needed" || task.status === "unplaceable") row.待人工任务 = Number(row.待人工任务) + 1;
    if (!task.isPlaced) row.未排入任务 = Number(row.未排入任务) + 1;
    const month = monthOf(task);
    if (month) row[`${month}月`] = Number(row[`${month}月`]) + 1;
    people.set(key, row);
  }
  return [...people.values()];
};

const makeIssueRows = (run: SchedulingRun): WorkbookRow[] => {
  const manualRows = run.tasks
    .filter((task) => task.status !== "exempted" && (task.status === "manual_needed" || task.status === "unplaceable" || !task.isPlaced))
    .map((task) => ({
      类型: "待人工/未排入",
      项目编号: task.projectId,
      项目名称: task.projectName,
      检查形式: checkTypeLabel(task.checkType),
      当前负责人: task.assigneeName ?? "待安排",
      当前时间: formatWindow(task),
      问题: task.status === "unplaceable" ? "缺少可用完整工作周" : task.scheduledDate ? "需人工确认" : "缺少开始日期",
      建议动作: "确认负责人和开始日期"
    }));
  // 冲突行原先项目编号和名称都是空的，只有一串 taskId——业务拿到报告没法把冲突
  // 对到具体客户上。「建议动作」这一列填的还是状态（「待处理」），不是动作。
  const conflictRows = run.conflicts.map((conflict) => {
    const related = conflict.taskIds
      .map((taskId) => run.tasks.find((task) => task.id === taskId))
      .filter((task): task is Task => Boolean(task));
    const resolution = conflict.resolution as { reason?: string; operator?: string; at?: string } | null;
    const action =
      conflict.status !== "open"
        ? `${conflictStatusLabel[conflict.status]}：${resolution?.reason ?? "无理由记录"}（${resolution?.operator ?? "未知"}）`
        : conflict.severity === "hard"
          ? "到排期方案用「系统重排」另找周次；确实无法避开时可例外放行，需填写理由"
          : "确认可以接受后点「已确认接受」";
    return {
      类型: conflictSeverityLabel[conflict.severity],
      项目编号: [...new Set(related.map((task) => task.projectId))].join("；"),
      项目名称: [...new Set(related.map((task) => task.projectName))].join("；"),
      检查形式: [...new Set(related.map((task) => checkTypeLabel(task.checkType)))].join("；"),
      当前负责人: [...new Set(related.map((task) => task.assigneeName ?? "待安排"))].join("；"),
      当前时间: related.map((task) => formatWindow(task)).join("；"),
      问题: conflict.message,
      建议动作: action,
      关联任务: conflict.taskIds.join("；")
    };
  });
  return [...manualRows, ...conflictRows];
};

const makeTraceRows = (run: SchedulingRun): WorkbookRow[] => {
  const decisionRows = run.decisionLogs.map((log) => ({
    记录时间: log.createdAt,
    项目编号: log.projectId,
    任务编号: log.taskId ?? "",
    计划类型: planCycleLabel(run),
    审核状态: reviewStatusLabel(run),
    处理阶段: stepLabel[log.step],
    命中规则: businessRuleLabel(log.ruleHit),
    判断结果: resultLabel[log.result],
    业务说明: log.reason,
    是否人工调整: log.override ? "是" : "否",
    人工原因: log.override?.reason ?? ""
  }));
  const overrideRows = run.decisionLogs
    .filter((log) => log.override)
    .map((log) => ({
      记录时间: log.override?.at ?? log.createdAt,
      项目编号: log.projectId,
      任务编号: log.taskId ?? "",
      处理阶段: "人工调整",
      命中规则: "人工调整",
      判断结果: "已留痕",
      业务说明: log.override?.reason ?? "",
      是否人工调整: "是",
      人工原因: log.override?.reason ?? ""
    }));
  return [...decisionRows, ...overrideRows];
};

const fieldRows: WorkbookRow[] = [
  { 字段: "发布摘要", 说明: "展示年度、项目分类、任务数量、待人工和冲突数量；不作为发布审批结论。" },
  { 字段: "正式排期", 说明: "执行主表，只保留项目、检查形式、日期、负责人、状态和时间依据。" },
  { 字段: "客户名称", 说明: "检查以客户为单位（细则第八条）。同一客户的多笔融资合并为一次检查，任务挂在代表项目上。" },
  { 字段: "排期来源", 说明: "系统生成＝按规则自动排出；人工调整＝有人改过负责人、日期、检查形式或次数，详见审计留痕。" },
  { 字段: "待人工处理", 说明: "该任务还缺负责人、开始日期或可用完整工作周，发布前需要处理。" },
  { 字段: "项目规则说明", 说明: "说明每个项目的频次来源、阻断或待人工原因。" },
  { 字段: "人员负荷", 说明: "按负责人统计年度任务和 1-12 月分布。" },
  { 字段: "异常与待人工", 说明: "集中列出待人工、未排入、冲突和建议处理动作。" },
  { 字段: "审计留痕", 说明: "记录规则判断、人工调整、判断结果和业务说明。" }
];

/**
 * 报送存档：按客户汇总，带上「为什么这么排」。
 *
 * 与「检查排期表」的分工：那张回答「我什么时候去查谁」，给执行人；
 * 这张回答「这个客户为什么排这么多次」，给管理层和审计。
 * 一次导出满足两种读者，不必各导一次。
 */
const basisSheetRows = (run: SchedulingRun, projects: Project[]): WorkbookRow[] => {
  const projectById = projectMapFrom(projects);
  const byProject = new Map<string, Task[]>();
  for (const task of run.tasks) {
    byProject.set(task.projectId, [...(byProject.get(task.projectId) ?? []), task]);
  }
  const frequencyRules = new Map<string, string[]>();
  for (const log of run.decisionLogs) {
    if (log.step !== "frequency") continue;
    const label = businessRuleLabel(log.ruleHit);
    const current = frequencyRules.get(log.projectId) ?? [];
    if (!current.includes(label)) frequencyRules.set(log.projectId, [...current, label]);
  }

  const rows = [...byProject.entries()]
    .map(([projectId, tasks]) => {
      const project = projectById.get(projectId);
      const live = tasks.filter((task) => task.status !== "exempted");
      const onsite = live.filter((task) => task.checkType === "onsite");
      const offsite = live.filter((task) => task.checkType === "offsite");
      const windows = live
        .filter((task) => task.scheduledDate)
        .map((task) => `${checkTypeLabel(task.checkType)} ${task.scheduledDate}`)
        .join("；");
      return {
        客户名称: project?.customerName ?? project?.name ?? tasks[0]?.projectName ?? projectId,
        融资项目名称: project?.projectName ?? "",
        客户类型: project ? labelMaps.customerType[project.customerType] : "",
        行业: project ? labelMaps.industry[project.industry] : "",
        风险分类: project ? labelMaps.riskGrade[project.riskGrade] : "",
        "剩余风险敞口（亿元）": project ? Math.round((project.exposureBalance / 100_000_000) * 100) / 100 : "",
        现场次数: onsite.length,
        非现场次数: offsite.length,
        检查依据: (frequencyRules.get(projectId) ?? []).join("；") || "无频次任务",
        负责人: [...new Set(live.map((task) => task.assigneeName ?? "待安排"))].join("；"),
        时间安排: windows || "待人工确认",
        状态: tasks.every((task) => task.status === "exempted")
          ? "本年不安排"
          : live.some((task) => task.status === "manual_needed" || task.status === "unplaceable")
            ? "待人工确认"
            : "已排入"
      };
    })
    .sort((a, b) => String(a.客户名称).localeCompare(String(b.客户名称), "zh-CN"));
  return withoutEmptyColumns(rows, optionalScheduleColumns);
};

const scheduleFieldRows: WorkbookRow[] = [
  { 字段: "检查排期表", 说明: "下发给检查人执行。按负责人、再按开始日期排序，回答「我什么时候去查谁」。" },
  { 字段: "排期依据表", 说明: "报送与存档用。按客户汇总，回答「这个客户为什么排这么多次」。" },
  { 字段: "客户名称", 说明: "检查以客户为单位（细则第八条）。同一客户的多笔融资合并为一次检查。" },
  { 字段: "第几次", 说明: "本客户本种检查形式的第几次 / 共几次。例如 1/2 表示上半年这一次。" },
  { 字段: "状态", 说明: "已排入＝时间人员都已确定；待人工确认＝还需业务确认，不阻断发布；本年不安排＝已人工确认今年不查。" },
  { 字段: "检查依据", 说明: "命中的业务规则。规则编号与《授信后检查管理实施细则》对应，可回查条文。" },
  { 字段: "时间安排", 说明: "现场检查按完整工作周执行，已避开法定节假日。" }
];

/** 排期专用导出：两个工作表，一份给执行、一份给报送。 */
export const scheduleToWorkbook = (run: SchedulingRun, projects: Project[]): WorkbookSheets => [
  { name: "检查排期表", rows: scheduleSheetRows(run, projects) },
  { name: "排期依据表", rows: basisSheetRows(run, projects) },
  { name: "字段说明", rows: scheduleFieldRows }
];

export const runToWorkbook = (run: SchedulingRun, context: WorkbookContext = {}): WorkbookSheets => [
  { name: "发布摘要", rows: [...makeSummaryRows(run), {}, ...makeCategoryRows(run, context)] },
  { name: "正式排期", rows: makeScheduleRows(run, context) },
  { name: "项目规则说明", rows: makeRuleRows(run, context) },
  { name: "人员负荷", rows: makePeopleRows(run) },
  { name: "异常与待人工", rows: makeIssueRows(run) },
  { name: "审计留痕", rows: makeTraceRows(run) },
  { name: "字段说明", rows: fieldRows }
];

export const writeRunWorkbook = async (run: SchedulingRun, filePath: string) => {
  await writeWorkbookFile(runToWorkbook(run), filePath);
};
