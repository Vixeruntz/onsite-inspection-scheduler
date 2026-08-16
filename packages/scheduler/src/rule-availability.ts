import type { Project, Rule, RuleCondition, RuleGroup, RuleSet, SchedulingRun } from "@inspection/domain";
import { businessRuleByTechnicalId } from "./business-rules.js";
import { buildGroupMemberCounts } from "./importer.js";
import { defaultRuleSet } from "./rulesets.js";
import { projectTenureYears, type RuleEvaluationContext } from "./rule-engine.js";

/**
 * 规则可用性检测。
 *
 * 一条规则「本期零命中」可能有两种完全不同的原因：
 *
 *   1. 数据里没有项目满足条件 —— 正常，不需要处理；
 *   2. 规则依赖的字段在导入源里根本不存在 —— 规则**永远不会**命中，
 *      而系统此前对此完全静默：ruleGap 是 0，publishable 是 true，一切看起来正常。
 *
 * 第 2 种在真实数据上大量存在：2026 样表没有「是否并网 / 账户监管 / 近三年还款正常 /
 * 是否逾期」等列，导致 R0（逾期每年两次现场）、R1（预警）、R5（能源豁免，射程覆盖
 * 69% 的项目池）、P7（酌情增减）四条规则全部失效。本模块负责把这种静默失效显式报出来。
 */

export type RuleAvailabilityStatus = "active" | "missing_fields" | "constant_fields" | "no_match";

export type RuleFieldCoverage = {
  field: string;
  present: number;
  total: number;
  /** 0–100，保留一位小数 */
  rate: number;
  /** 该字段在整个项目池里的不同取值个数 */
  distinctValues: number;
  /** 只有一种取值 —— 无法区分任何项目，通常意味着导入源列缺失后被填了默认值 */
  constant: boolean;
};

export type RuleAvailabilityItem = {
  ruleId: string;
  ruleName: string;
  businessTitle: string;
  group: RuleGroup;
  status: RuleAvailabilityStatus;
  hitCount: number;
  requiredFields: string[];
  /** 整池全为空的字段 */
  missingFields: string[];
  /** 有值但整池只有一种取值的字段 */
  constantFields: string[];
  fieldCoverage: RuleFieldCoverage[];
  severity: "block" | "warn" | "info";
  message: string;
  suggestedAction: string;
};

export type RuleAvailabilityReport = {
  checkedRules: number;
  activeRules: number;
  /** 因字段缺失或字段无区分度而无法命中的规则 —— 这是需要业务补数据的清单 */
  unusableRules: RuleAvailabilityItem[];
  /** 字段齐全但本期没有项目满足条件 —— 正常情况 */
  unmatchedRules: RuleAvailabilityItem[];
  fieldCoverage: RuleFieldCoverage[];
};

/** 递归取出一条规则条件里引用的全部字段名。 */
export const ruleConditionFields = (condition: RuleCondition, into = new Set<string>()) => {
  if ("field" in condition) into.add(condition.field);
  else if ("all" in condition) condition.all.forEach((child) => ruleConditionFields(child, into));
  else if ("any" in condition) condition.any.forEach((child) => ruleConditionFields(child, into));
  else if ("not" in condition) ruleConditionFields(condition.not, into);
  return into;
};

/**
 * 构造规则求值上下文，与 generateRun 内部保持一致：集团检查对象用自己申报的
 * memberCount，其余项目用同集团在本期计划内的项目数。
 */
export const buildRuleEvaluationContexts = (projects: Project[], year = 2026): RuleEvaluationContext[] => {
  const groupCounts = buildGroupMemberCounts(projects);
  return projects.map((project) => ({
    ...project,
    groupMemberCount:
      project.partyType === "group"
        ? project.memberCount ?? null
        : project.groupId
          ? groupCounts.get(project.groupId) ?? null
          : null,
    manualFrequencyRequested: Boolean(project.manualFrequencyRequested),
    tenureYears: projectTenureYears(project, year)
  }));
};

const hasUsableValue = (value: unknown) => value !== null && value !== undefined && value !== "";

// 这些字段是规则内部使用的恒真占位或派生标识，不参与可得性判断。
const nonDataFields = new Set(["id"]);

const coverageFor = (field: string, contexts: RuleEvaluationContext[]): RuleFieldCoverage => {
  const values = contexts.map((ctx) => (ctx as Record<string, unknown>)[field]);
  const present = values.filter(hasUsableValue).length;
  const total = contexts.length;
  const distinctValues = new Set(values.map((value) => JSON.stringify(value ?? null))).size;
  return {
    field,
    present,
    total,
    rate: total ? Math.round((present / total) * 1000) / 10 : 0,
    distinctValues,
    // 整池只有一种取值：该字段无法区分任何项目。导入器对缺失的布尔列会填 false，
    // 这类「看起来有值、其实没数据」正是需要报出来的静默失效。
    constant: total > 1 && distinctValues <= 1
  };
};

const messageFor = (rule: Rule, fields: string[], status: RuleAvailabilityStatus) => {
  if (status === "missing_fields") {
    return `规则「${rule.name}」依赖的字段在本期导入数据中全部缺失（${fields.join("、")}），该规则永远不会命中。`;
  }
  if (status === "constant_fields") {
    return `规则「${rule.name}」依赖的字段在整个项目池里只有一种取值（${fields.join("、")}），很可能是导入源列缺失后被填了默认值，该规则本期无法命中。`;
  }
  if (status === "no_match") {
    return `规则「${rule.name}」字段齐全且有区分度，本期没有项目满足其条件。`;
  }
  return `规则「${rule.name}」本期正常参与判断。`;
};

const actionFor = (rule: Rule, status: RuleAvailabilityStatus) => {
  if (status === "no_match" || status === "active") return "无需处理。";
  if (rule.group === "in_scope") return "补齐字段后，相关项目才可能被正确排除或纳入检查池。";
  return "在导入模板中补充这些列，或到项目维护页批量补录后重新生成排期。";
};

export const createRuleAvailabilityReport = ({
  projects,
  run,
  ruleset = defaultRuleSet
}: {
  projects: Project[];
  run?: SchedulingRun;
  ruleset?: RuleSet;
}): RuleAvailabilityReport => {
  const contexts = buildRuleEvaluationContexts(projects);
  const hits = run?.audit.ruleHitDistribution ?? {};
  const coverageCache = new Map<string, RuleFieldCoverage>();
  const coverage = (field: string) => {
    const cached = coverageCache.get(field);
    if (cached) return cached;
    const computed = coverageFor(field, contexts);
    coverageCache.set(field, computed);
    return computed;
  };

  const items = ruleset.rules
    .filter((rule) => rule.enabled)
    .map<RuleAvailabilityItem>((rule) => {
      const requiredFields = [...ruleConditionFields(rule.when)].filter((field) => !nonDataFields.has(field)).sort();
      const fieldCoverage = requiredFields.map(coverage);
      const missingFields = fieldCoverage.filter((entry) => entry.present === 0).map((entry) => entry.field);
      const constantFields = fieldCoverage
        .filter((entry) => entry.constant && entry.present > 0)
        .map((entry) => entry.field);
      const hitCount = hits[rule.id] ?? 0;
      const status: RuleAvailabilityStatus =
        hitCount > 0
          ? "active"
          : missingFields.length
            ? "missing_fields"
            : constantFields.length
              ? "constant_fields"
              : "no_match";
      const blockingFields = status === "constant_fields" ? constantFields : missingFields;
      return {
        ruleId: rule.id,
        ruleName: rule.name,
        businessTitle: businessRuleByTechnicalId(rule.id)?.businessTitle ?? rule.name,
        group: rule.group,
        status,
        hitCount,
        requiredFields,
        missingFields,
        constantFields,
        fieldCoverage,
        severity: status === "missing_fields" || status === "constant_fields" ? "warn" : "info",
        message: messageFor(rule, blockingFields, status),
        suggestedAction: actionFor(rule, status)
      };
    });

  return {
    checkedRules: items.length,
    activeRules: items.filter((item) => item.status === "active").length,
    unusableRules: items.filter((item) => item.status === "missing_fields" || item.status === "constant_fields"),
    unmatchedRules: items.filter((item) => item.status === "no_match"),
    fieldCoverage: [...coverageCache.values()].sort((a, b) => a.rate - b.rate || a.field.localeCompare(b.field))
  };
};
