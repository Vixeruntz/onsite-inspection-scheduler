import type { Project } from "@inspection/domain";
import { projectTenureYears } from "./rule-engine.js";
import {
  energyExemptionFieldLabels,
  energyExemptionFields,
  isEnergyExemptionScope,
  needsEnergyExemptionReview,
  satisfiesEnergyExemption,
  type EnergyExemptionField
} from "./rulesets.js";
import type { WorkbookRow, WorkbookSheets } from "./workbook.js";

/**
 * 能源豁免条件补录表。
 *
 * 为什么需要它：R5（能源环保满足条件免现场）依赖五个字段，而这五个字段在业务系统里
 * 根本没有——304 行真实样表里它们全是空的，规则可用性报告把 R5 列为「字段全空」。
 * 结果是这批项目一律按敞口分档安排现场检查，制度写明的豁免形同虚设。
 *
 * 界面上已有「能源豁免条件批量确认工作台」可以逐个勾，但要先知道去问谁、问哪几项。
 * 这张表就是拿去线下收集的：一行一个项目，空着的格子就是要补的东西，
 * 最后一列直接写明这个项目还差什么。
 *
 * **判定只有一处**：本文件不重写 R5 的任何条件，「还差什么」是靠把空白假设成「是」
 * 再问一次 satisfiesEnergyExemption 得出的。这条约束是硬的——这段逻辑曾经在
 * rulesets、workspace.service 和 page.tsx 里各写一份，三份口径已经漂移过一次。
 */

const boolLabel = (value: boolean | null | undefined) => (value === null || value === undefined ? "" : value ? "是" : "否");

const missingFieldsOf = (project: Project): EnergyExemptionField[] =>
  energyExemptionFields.filter((field) => project[field] === null || project[field] === undefined);

/**
 * 把空白字段全部假设为「是」。用来回答「补齐之后能不能免」，
 * 而不用在这里复述 R5 的三组并列条件。
 */
const withBlanksAssumedTrue = (project: Project): Project => {
  const patch = Object.fromEntries(missingFieldsOf(project).map((field) => [field, true]));
  return { ...project, ...patch };
};

/** 这一列是给业务看的行动指引，所以说的是「去确认什么」，不是字段名。 */
const gapAdvice = (project: Project, referenceYear: number): string => {
  if (satisfiesEnergyExemption(project, referenceYear)) return "已满足豁免条件，本年免现场检查";
  const missing = missingFieldsOf(project);
  if (!missing.length) return "已确认不满足豁免条件，按敞口分档安排现场检查";
  if (!satisfiesEnergyExemption(withBlanksAssumedTrue(project), referenceYear)) {
    return "即使待确认项全部为「是」仍不满足豁免，按敞口分档安排现场检查";
  }
  return `待确认：${missing.map((field) => energyExemptionFieldLabels[field]).join("、")}`;
};

const rowOf = (project: Project, referenceYear: number): WorkbookRow => {
  const tenure = projectTenureYears(project, referenceYear);
  return {
    项目编号: project.id,
    客户名称: project.groupName || project.name,
    融资项目名称: project.name,
    维护人: project.dept ?? "",
    "剩余风险敞口（亿元）": Math.round((project.exposureBalance / 100_000_000) * 100) / 100,
    项目存续年限: tenure === null ? "" : tenure,
    并网情况: boolLabel(project.gridConnected),
    近三年还款正常: boolLabel(project.repayClean3y),
    实时监控: boolLabel(project.realtimeMonitored),
    账户监管: boolLabel(project.accountMonitored),
    "近6个月电费结算单和发票": boolLabel(project.powerBillEvidence6m),
    当前判定: satisfiesEnergyExemption(project, referenceYear) ? "免现场检查" : "不免",
    还差什么: gapAdvice(project, referenceYear)
  };
};

const instructionRows: WorkbookRow[] = [
  { 项目: "适用范围", 说明: "行业为能源环保、且剩余风险敞口不超过 3 亿元的项目。超过 3 亿元的能源项目不在豁免射程内，不会出现在本表。" },
  { 项目: "怎么填", 说明: "五个条件列只填「是」或「否」，留空表示尚未确认。填完把本表交回，在「项目维护 · 能源豁免条件批量确认工作台」按表录入。" },
  { 项目: "并网情况", 说明: "公共前提之一。未并网则一律不豁免，其余几项不必再问。" },
  { 项目: "近三年还款正常", 说明: "公共前提之一。有过逾期则一律不豁免。" },
  { 项目: "三组条件（满足任意一组即可）", 说明: "① 项目存续期超过 3 年；② 实时监控且账户监管；③ 近 6 个月能提供电费结算单和发票且账户监管。" },
  { 项目: "项目存续年限", 说明: "系统按首次放款日（无则按授信起始日）自动算出，不需要填。超过 3 年即满足第 ① 组。" },
  { 项目: "还差什么", 说明: "系统按现有信息算出的行动指引。写「待确认」的，把点名的那几项问清楚即可；写「即使全部为是仍不满足」的，不必再花时间收集。" },
  { 项目: "豁免的范围", 说明: "只免现场检查。非现场检查不在豁免范围内，仍按每年一次执行。" },
  { 项目: "制度依据", 说明: "《授信后检查管理实施细则》第十三条（1）。" }
];

/**
 * 补录表。默认只列还需要确认的项目；传 includeSettled 时把已确认的也列进来，
 * 便于复核整批能源项目的结论。
 */
export const energyExemptionWorkbook = (
  projects: Project[],
  { referenceYear = 2026, includeSettled = false }: { referenceYear?: number; includeSettled?: boolean } = {}
): WorkbookSheets => {
  const inScope = projects.filter(isEnergyExemptionScope);
  // 「还需要确认」的口径复用 needsEnergyExemptionReview——界面上的「待确认项目数」
  // 也是它算的，两处各写一遍必然会对不上。
  const rows = (includeSettled ? inScope : inScope.filter(needsEnergyExemptionReview))
    .slice()
    .sort((a, b) => b.exposureBalance - a.exposureBalance || a.id.localeCompare(b.id, "zh-CN"))
    .map((project) => rowOf(project, referenceYear));
  return [
    { name: "能源豁免补录", rows },
    { name: "填表说明", rows: instructionRows }
  ];
};
