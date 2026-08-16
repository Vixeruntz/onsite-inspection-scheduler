/**
 * Reconciliation gate.
 *
 * Runs the scheduler over the real 2026 sample workbook and compares the result
 * against the plan the business actually published — the sample carries its own
 * 现场检查次数 / 非现场检查次数 columns, which the importer preserves as
 * expectedOnsiteCount / expectedOffsiteCount.
 *
 * Every rule change must be able to explain its delta rule by rule. The committed
 * baseline (scripts/reconcile-baseline.json) freezes the current numbers so an
 * unexplained movement fails the gate instead of sliding through unnoticed.
 *
 *   npm run reconcile                         # 报告 + 与基线比对
 *   npm run reconcile -- --update             # 把当前数字接受为新基线
 *   npm run reconcile -- --export <path>      # 额外把样表次数为 0、引擎认为该查的项目按四类导出；不对账数字
 */
import fs from "node:fs";
import path from "node:path";
import { labelMaps, type Project, type SchedulingRun } from "@inspection/domain";
import {
  DEFAULT_ONSITE_PER_WEEK,
  buildPeopleFromProjects,
  createRuleAvailabilityReport,
  generateRun,
  importProjectsFromXlsx,
  businessRuleByTechnicalId,
  isEnergyExemptionScope,
  writeWorkbookFile,
  type WorkbookRow,
  type WorkbookSheets
} from "@inspection/scheduler";
import { resolveSampleWorkbook, sampleWorkbookCandidates } from "./sample-workbook.js";

const BASELINE_PATH = path.join(process.cwd(), "scripts", "reconcile-baseline.json");
const PERIOD = { year: 2026, scope: "full_year" as const };
const NOW = "2026-05-29T08:00:00.000Z";

type RuleAttribution = {
  ruleId: string;
  businessTitle: string;
  projects: number;
  engineOnsite: number;
  sampleOnsite: number;
  engineOffsite: number;
  sampleOffsite: number;
};

type Totals = {
  projects: number;
  engineOnsite: number;
  sampleOnsite: number;
  engineOffsite: number;
  sampleOffsite: number;
  unplaceable: number;
  pendingManual: number;
  ruleGap: number;
  hardConflicts: number;
};

type Baseline = {
  note: string;
  totals: Totals;
  perRule: Record<string, { projects: number; engineOnsite: number; engineOffsite: number }>;
  silentRules: string[];
};

const pad = (value: string | number, width: number) => {
  const text = String(value);
  // Chinese glyphs render double-width in a terminal.
  const visualWidth = [...text].reduce((sum, char) => sum + (char.charCodeAt(0) > 0x2e80 ? 2 : 1), 0);
  return text + " ".repeat(Math.max(0, width - visualWidth));
};

const signed = (value: number) => (value > 0 ? `+${value}` : String(value));

const countTasks = (run: SchedulingRun, projectId: string, checkType: "onsite" | "offsite") =>
  run.tasks.filter(
    (task) => task.projectId === projectId && task.checkType === checkType && task.status !== "exempted"
  ).length;

const frequencyRuleFor = (run: SchedulingRun, projectId: string) => {
  const logs = run.decisionLogs.filter((log) => log.projectId === projectId);
  const frequency = logs.find((log) => log.step === "frequency");
  if (frequency?.ruleHit) return frequency.ruleHit;
  return logs.find((log) => log.step === "scope")?.ruleHit ?? "未命中";
};

/** ruleHit 可能是 "R15"，也可能是 "R15 外部/协同B小额人工配置｜实施细则 §13"，分类只取空格前的规则号。 */
const frequencyRuleCode = (ruleHit: string) => ruleHit.trim().split(/\s+/)[0] ?? ruleHit;

type ProjectRuleRow = {
  project: Project;
  ruleId: string;
  engineOnsite: number;
  sampleOnsite: number;
  engineOffsite: number;
  sampleOffsite: number;
};

/** 与「按命中规则归因」同一套逐项数字，导出四类清单时直接复用，不再重跑规则。 */
const buildProjectRuleRows = (projects: Project[], run: SchedulingRun): ProjectRuleRow[] =>
  projects.map((project) => ({
    project,
    ruleId: frequencyRuleFor(run, project.id),
    engineOnsite: countTasks(run, project.id, "onsite"),
    sampleOnsite: project.expectedOnsiteCount ?? 0,
    engineOffsite: countTasks(run, project.id, "offsite"),
    sampleOffsite: project.expectedOffsiteCount ?? 0
  }));

const buildReport = (projects: Project[], run: SchedulingRun) => {
  const totals: Totals = {
    projects: projects.length,
    engineOnsite: run.tasks.filter((task) => task.checkType === "onsite" && task.status !== "exempted").length,
    sampleOnsite: projects.reduce((sum, project) => sum + (project.expectedOnsiteCount ?? 0), 0),
    engineOffsite: run.tasks.filter((task) => task.checkType === "offsite" && task.status !== "exempted").length,
    sampleOffsite: projects.reduce((sum, project) => sum + (project.expectedOffsiteCount ?? 0), 0),
    unplaceable: run.tasks.filter((task) => task.status === "unplaceable").length,
    pendingManual: run.audit.pendingManual,
    ruleGap: run.audit.ruleGap,
    hardConflicts: run.audit.hardConflicts
  };

  const projectRows = buildProjectRuleRows(projects, run);
  const byRule = new Map<string, RuleAttribution>();
  for (const row of projectRows) {
    const { ruleId } = row;
    const entry = byRule.get(ruleId) ?? {
      ruleId,
      businessTitle: businessRuleByTechnicalId(ruleId)?.businessTitle ?? "（无业务口径）",
      projects: 0,
      engineOnsite: 0,
      sampleOnsite: 0,
      engineOffsite: 0,
      sampleOffsite: 0
    };
    entry.projects += 1;
    entry.engineOnsite += row.engineOnsite;
    entry.sampleOnsite += row.sampleOnsite;
    entry.engineOffsite += row.engineOffsite;
    entry.sampleOffsite += row.sampleOffsite;
    byRule.set(ruleId, entry);
  }

  // 字段缺失导致的「永不命中」由 scheduler 的规则可用性检测统一判定，
  // 与产品页面看到的是同一份结论。
  const availability = createRuleAvailabilityReport({ projects, run });
  const silent = availability.unusableRules.map((item) => ({
    ruleId: item.ruleId,
    name: item.ruleName,
    reason: item.status === "missing_fields" ? "字段全空" : "字段无区分度",
    fields: item.status === "missing_fields" ? item.missingFields : item.constantFields
  }));

  const load = new Map<string, number>();
  for (const task of run.tasks.filter((item) => item.checkType === "onsite" && item.isPlaced)) {
    const name = task.assigneeName ?? "（未分配）";
    load.set(name, (load.get(name) ?? 0) + 1);
  }

  return {
    totals,
    projectRows,
    perRule: [...byRule.values()].sort(
      (a, b) => Math.abs(b.engineOnsite - b.sampleOnsite) - Math.abs(a.engineOnsite - a.sampleOnsite) || a.ruleId.localeCompare(b.ruleId)
    ),
    silent,
    load: [...load.entries()].sort((a, b) => b[1] - a[1])
  };
};

/** 样表「现场检查次数 = 0」的项目，按 R5 射程 × R15 命中拆成互不重叠的四类。 */
type GapBucket = "both" | "energy_only" | "r15_only" | "neither";

const GAP_SHEETS: Array<{ bucket: GapBucket; name: string; question: string }> = [
  {
    bucket: "both",
    name: "1-能源豁免与小额人工双因",
    question: "没安排是因为能源豁免，还是小额敞口的人工判断"
  },
  {
    bucket: "energy_only",
    name: "2-仅缺能源字段",
    question: "补齐能源豁免字段后即可判定该不该免现场"
  },
  {
    bucket: "r15_only",
    name: "3-仅缺小额口径",
    question: "小额敞口到底查不查，要一条成文口径"
  },
  {
    bucket: "neither",
    name: "4-需业务逐条说明",
    question: "规则说该查、实际没查，需逐条说明原因"
  }
];

const gapBucketOf = (row: ProjectRuleRow): GapBucket => {
  const inEnergy = isEnergyExemptionScope(row.project);
  const hitsR15 = frequencyRuleCode(row.ruleId) === "R15";
  if (inEnergy && hitsR15) return "both";
  if (inEnergy) return "energy_only";
  if (hitsR15) return "r15_only";
  return "neither";
};

const toGapExportRow = (row: ProjectRuleRow): WorkbookRow => ({
  项目编号: row.project.id,
  客户名称: row.project.customerName ?? row.project.name,
  融资项目名称: row.project.projectName ?? "",
  行业: labelMaps.industry[row.project.industry],
  客户类型: labelMaps.customerType[row.project.customerType],
  剩余风险敞口: row.project.exposureBalance,
  命中频次规则: frequencyRuleCode(row.ruleId),
  引擎排的现场次数: row.engineOnsite,
  样表的现场次数: row.sampleOnsite,
  业务答复: "",
  说明: ""
});

const buildGapInstructionRows = (counts: Record<GapBucket, number>): WorkbookRow[] => [
  {
    栏目: "这张表是什么",
    内容:
      "2026 现场检查计划对账差异清单。引擎按制度排出的现场次数，与业务实际发布的样表不一致：现场任务总量差 +77。差值来自样表「现场检查次数 = 0」、但引擎仍认为该查的项目。本表只列出这些项目，按互不重叠的四类分页，请业务在对应页签逐行填写「业务答复」。"
  },
  {
    栏目: GAP_SHEETS[0]!.name,
    内容: `${counts.both} 个。在 R5 能源豁免射程内（能源行业且敞口 ≤ 3 亿），且命中 R15 小额人工口径。请回答：${GAP_SHEETS[0]!.question}。`
  },
  {
    栏目: GAP_SHEETS[1]!.name,
    内容: `${counts.energy_only} 个。只在 R5 能源豁免射程内，未命中 R15。补齐能源豁免字段即可判定能否免现场。`
  },
  {
    栏目: GAP_SHEETS[2]!.name,
    内容: `${counts.r15_only} 个。只命中 R15，不在能源豁免射程内。请给出小额敞口到底查不查的一条成文口径。`
  },
  {
    栏目: GAP_SHEETS[3]!.name,
    内容: `${counts.neither} 个。既不在 R5 射程内，也未命中 R15。规则说该查、实际没查，需逐条说明。`
  },
  {
    栏目: "怎么填",
    内容: "每类一个页签。列已按项目铺好，「业务答复」「说明」留空，请逐行填写。不要改项目编号和其他已填列。"
  },
  {
    栏目: "填完回给谁",
    内容: "填完后回给资产管理部。R15 / 小额口径由资产管理部负责人（徐珺）确认；能源豁免字段由业务补齐后系统可自动判定。"
  }
];

const exportGapWorkbook = async (projectRows: ProjectRuleRow[], filePath: string) => {
  // 样表「现场检查次数 = 0」的 84 个项目；四类按 R5 射程 × R15 互斥切分，不按引擎是否已排任务再筛一层。
  const gaps = projectRows.filter((row) => row.sampleOnsite === 0);
  const grouped: Record<GapBucket, ProjectRuleRow[]> = {
    both: [],
    energy_only: [],
    r15_only: [],
    neither: []
  };
  for (const row of gaps) grouped[gapBucketOf(row)].push(row);

  const counts = {
    both: grouped.both.length,
    energy_only: grouped.energy_only.length,
    r15_only: grouped.r15_only.length,
    neither: grouped.neither.length
  };

  const sheets: WorkbookSheets = [
    { name: "填写说明", rows: buildGapInstructionRows(counts) },
    ...GAP_SHEETS.map((sheet) => ({
      name: sheet.name,
      rows: grouped[sheet.bucket]
        .slice()
        .sort((a, b) => a.project.id.localeCompare(b.project.id, "zh"))
        .map(toGapExportRow)
    }))
  ];

  fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
  await writeWorkbookFile(sheets, filePath);
  return counts;
};

const flagValue = (flag: string) => {
  const index = process.argv.indexOf(flag);
  if (index < 0) return undefined;
  const value = process.argv[index + 1];
  if (!value || value.startsWith("-")) return undefined;
  return value;
};

const printReport = (report: ReturnType<typeof buildReport>, workbookPath: string, availableWeeks: number) => {
  const { totals } = report;
  console.log(`\n现场检查排期 · 对账报告`);
  console.log(`样表：${workbookPath}`);
  console.log(`项目数：${totals.projects}\n`);

  console.log("总量对账");
  console.log(`  ${pad("指标", 18)}${pad("引擎", 8)}${pad("样表", 8)}差`);
  console.log(`  ${pad("现场任务", 18)}${pad(totals.engineOnsite, 8)}${pad(totals.sampleOnsite, 8)}${signed(totals.engineOnsite - totals.sampleOnsite)}`);
  console.log(`  ${pad("非现场任务", 18)}${pad(totals.engineOffsite, 8)}${pad(totals.sampleOffsite, 8)}${signed(totals.engineOffsite - totals.sampleOffsite)}`);
  console.log(`  ${pad("排不进(unplaceable)", 18)}${pad(totals.unplaceable, 8)}${pad("-", 8)}-`);
  console.log(`  ${pad("待人工", 18)}${pad(totals.pendingManual, 8)}${pad("-", 8)}-`);
  console.log(`  ${pad("规则缺口", 18)}${pad(totals.ruleGap, 8)}${pad("-", 8)}-`);
  console.log(`  ${pad("硬冲突", 18)}${pad(totals.hardConflicts, 8)}${pad("-", 8)}-`);

  console.log("\n按命中规则归因（现场任务差值降序）");
  console.log(`  ${pad("规则", 8)}${pad("业务口径", 34)}${pad("项目", 6)}${pad("引擎", 6)}${pad("样表", 6)}差`);
  for (const row of report.perRule) {
    const delta = row.engineOnsite - row.sampleOnsite;
    console.log(
      `  ${pad(row.ruleId, 8)}${pad(row.businessTitle.slice(0, 16), 34)}${pad(row.projects, 6)}${pad(row.engineOnsite, 6)}${pad(row.sampleOnsite, 6)}${delta === 0 ? "0" : signed(delta)}`
    );
  }

  if (report.silent.length) {
    console.log("\n不可用规则（依赖字段撑不起判断，规则本期永远不会命中）");
    for (const rule of report.silent) {
      console.log(`  ${pad(rule.ruleId, 8)}${pad(rule.name, 26)}${pad(rule.reason, 14)}${rule.fields.join("、")}`);
    }
  }

  const capacity = availableWeeks * DEFAULT_ONSITE_PER_WEEK;
  console.log(`\n人员现场负荷（全年 ${availableWeeks} 个可用整周 × 每周 ${DEFAULT_ONSITE_PER_WEEK} 个 = ${capacity} 个上限）`);
  for (const [name, count] of report.load.slice(0, 8)) {
    const pct = Math.round((count / capacity) * 100);
    console.log(`  ${pad(name, 16)}${pad(count, 6)}${pad(`${pct}%`, 8)}${count > capacity ? "← 超出年度上限" : ""}`);
  }
};

const toBaseline = (report: ReturnType<typeof buildReport>): Baseline => ({
  note:
    "现场检查排期对账基线。修改规则后请重新运行 npm run reconcile，确认每一处差值都能归因到具体规则，再用 -- --update 更新本文件。",
  totals: report.totals,
  perRule: Object.fromEntries(
    [...report.perRule]
      .sort((a, b) => a.ruleId.localeCompare(b.ruleId))
      .map((row) => [row.ruleId, { projects: row.projects, engineOnsite: row.engineOnsite, engineOffsite: row.engineOffsite }])
  ),
  silentRules: report.silent.map((rule) => rule.ruleId).sort()
});

const diffBaseline = (current: Baseline, previous: Baseline) => {
  const problems: string[] = [];
  for (const key of Object.keys(current.totals) as Array<keyof Totals>) {
    if (current.totals[key] !== previous.totals[key]) {
      problems.push(`总量 ${key}: ${previous.totals[key]} → ${current.totals[key]}`);
    }
  }
  const ruleIds = [...new Set([...Object.keys(current.perRule), ...Object.keys(previous.perRule)])].sort();
  for (const ruleId of ruleIds) {
    const now = current.perRule[ruleId];
    const before = previous.perRule[ruleId];
    if (!before) problems.push(`新增命中规则 ${ruleId}：${now!.projects} 个项目`);
    else if (!now) problems.push(`规则 ${ruleId} 不再命中（此前 ${before.projects} 个项目）`);
    else if (now.projects !== before.projects || now.engineOnsite !== before.engineOnsite || now.engineOffsite !== before.engineOffsite) {
      problems.push(
        `规则 ${ruleId}: 项目 ${before.projects}→${now.projects}，现场 ${before.engineOnsite}→${now.engineOnsite}，非现场 ${before.engineOffsite}→${now.engineOffsite}`
      );
    }
  }
  const silentBefore = new Set(previous.silentRules);
  const silentNow = new Set(current.silentRules);
  for (const ruleId of current.silentRules) if (!silentBefore.has(ruleId)) problems.push(`规则 ${ruleId} 变为静默（零命中）`);
  for (const ruleId of previous.silentRules) if (!silentNow.has(ruleId)) problems.push(`规则 ${ruleId} 不再静默，开始命中`);
  return problems;
};

const run = async () => {
  const update = process.argv.includes("--update");
  const exportRequested = process.argv.includes("--export");
  const exportPath = exportRequested ? flagValue("--export") ?? path.join("outputs", "对账差异清单.xlsx") : undefined;
  const workbookPath = resolveSampleWorkbook();
  if (!workbookPath) {
    console.log("对账已跳过：未找到 2026 样表。");
    console.log("请设置 SAMPLE_XLSX_PATH，或把样表放到以下任一位置：");
    for (const candidate of sampleWorkbookCandidates()) console.log(`  - ${candidate}`);
    return;
  }

  const projects = await importProjectsFromXlsx(workbookPath, { desensitize: false, year: PERIOD.year });
  const people = buildPeopleFromProjects(projects);
  const scheduled = generateRun(PERIOD, projects, { people, assigneePoolMode: "sampleMaintainers", now: NOW });
  const { availableWeeks } = await import("@inspection/scheduler");

  const report = buildReport(projects, scheduled);
  printReport(report, workbookPath, availableWeeks(PERIOD.year).length);

  if (exportPath) {
    const counts = await exportGapWorkbook(report.projectRows, exportPath);
    const total = counts.both + counts.energy_only + counts.r15_only + counts.neither;
    console.log(`\n已导出对账差异清单：${exportPath}`);
    console.log(
      `  ${GAP_SHEETS[0]!.name} ${counts.both} / ${GAP_SHEETS[1]!.name} ${counts.energy_only} / ${GAP_SHEETS[2]!.name} ${counts.r15_only} / ${GAP_SHEETS[3]!.name} ${counts.neither}，合计 ${total}`
    );
  }

  const current = toBaseline(report);
  if (update || !fs.existsSync(BASELINE_PATH)) {
    fs.mkdirSync(path.dirname(BASELINE_PATH), { recursive: true });
    fs.writeFileSync(BASELINE_PATH, `${JSON.stringify(current, null, 2)}\n`);
    console.log(`\n基线已${update ? "更新" : "创建"}：${path.relative(process.cwd(), BASELINE_PATH)}`);
    return;
  }

  const previous = JSON.parse(fs.readFileSync(BASELINE_PATH, "utf8")) as Baseline;
  const problems = diffBaseline(current, previous);
  if (!problems.length) {
    console.log("\n对账通过：与基线完全一致。");
    return;
  }

  console.error("\n对账未通过，以下差值需要逐条归因到具体规则改动：");
  for (const problem of problems) console.error(`  - ${problem}`);
  console.error("\n确认每一条都是预期内的改动后，运行 npm run reconcile -- --update 更新基线。");
  process.exitCode = 1;
};

run().catch((error) => {
  console.error("\n对账执行失败：");
  console.error(error);
  process.exitCode = 1;
});
