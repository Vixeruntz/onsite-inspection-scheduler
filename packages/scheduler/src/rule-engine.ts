import type {
  CheckType,
  FieldCondition,
  FrequencyAxisDecision,
  FrequencyDecision,
  Project,
  Rule,
  RuleCondition,
  RuleSet
} from "@inspection/domain";

export type RuleEvaluationContext = Project & {
  groupMemberCount?: number | null;
  manualFrequencyRequested?: boolean;
  /** 计划年初时的项目存续年数，翻单续做从首次放款起算（细则第十三条(1)1）。 */
  tenureYears?: number | null;
};

/**
 * 项目存续期（年）。制度要求翻单续做项目从**第一次放款**起算，所以优先用
 * firstDrawdownDate；没有该字段时退回授信开始日，此时翻单项目会被低估。
 */
export const projectTenureYears = (project: Project, year: number): number | null => {
  const start = project.firstDrawdownDate ?? project.creditStart;
  if (!start) return null;
  const startTime = new Date(start).getTime();
  if (Number.isNaN(startTime)) return null;
  const reference = new Date(`${year}-01-01`).getTime();
  const years = (reference - startTime) / (365.25 * 86_400_000);
  return Math.round(years * 100) / 100;
};

const isFieldCondition = (condition: RuleCondition): condition is FieldCondition =>
  "field" in condition && "op" in condition;

const getField = (ctx: RuleEvaluationContext, field: string) => (ctx as unknown as Record<string, unknown>)[field];

export const evaluateFieldCondition = (ctx: RuleEvaluationContext, condition: FieldCondition) => {
  const actual = getField(ctx, condition.field);
  const expected = condition.value;

  switch (condition.op) {
    case "=":
      return actual === expected;
    case "!=":
      return actual !== expected;
    case "in":
      return Array.isArray(expected) && expected.includes(actual);
    case "not_in":
      return Array.isArray(expected) && !expected.includes(actual);
    case ">":
      return Number(actual) > Number(expected);
    case ">=":
      return Number(actual) >= Number(expected);
    case "<":
      return Number(actual) < Number(expected);
    case "<=":
      return Number(actual) <= Number(expected);
    case "between":
      return Array.isArray(expected) && Number(actual) >= Number(expected[0]) && Number(actual) <= Number(expected[1]);
    case "is_null":
      return actual === null || actual === undefined || actual === "";
    case "not_null":
      return actual !== null && actual !== undefined && actual !== "";
    default:
      return false;
  }
};

export const evaluateCondition = (ctx: RuleEvaluationContext, condition: RuleCondition): boolean => {
  if (isFieldCondition(condition)) return evaluateFieldCondition(ctx, condition);
  if ("all" in condition) return condition.all.every((child) => evaluateCondition(ctx, child));
  if ("any" in condition) return condition.any.some((child) => evaluateCondition(ctx, child));
  if ("not" in condition) return !evaluateCondition(ctx, condition.not);
  return false;
};

export const matchingRules = (rules: Rule[], ctx: RuleEvaluationContext) =>
  rules
    .filter((rule) => rule.enabled)
    .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id))
    .filter((rule) => evaluateCondition(ctx, rule.when));

export const evaluateInScope = (ruleset: RuleSet, ctx: RuleEvaluationContext) => {
  const rules = ruleset.rules.filter((rule) => rule.group === "in_scope");
  const exclusions = matchingRules(rules, ctx).filter((rule) => "inScope" in rule.then && rule.then.inScope === false);
  if (exclusions.length > 0) {
    const hit = exclusions[0]!;
    return {
      inScope: false,
      ruleId: hit.id,
      ruleName: hit.name,
      source: hit.source,
      reason: "reason" in hit.then ? hit.then.reason : "规则性排除"
    };
  }
  return {
    inScope: true,
    ruleId: "IN-5",
    ruleName: "一般风险业务入池",
    source: "实施细则 §3",
    reason: "未命中排除规则"
  };
};

const axisGap = (ruleId: string, ruleName: string, source: string, note: string): FrequencyAxisDecision => ({
  value: { special: "asset_department_decides", note },
  ruleId,
  ruleName,
  source,
  status: "rule_gap"
});

/**
 * Evaluates one frequency axis. `checkType` selects which of the two rule groups
 * is consulted, so onsite and offsite frequencies are decided independently and
 * each carries its own policy basis.
 */
export const evaluateFrequencyAxis = (
  ruleset: RuleSet,
  ctx: RuleEvaluationContext,
  checkType: CheckType
): FrequencyAxisDecision => {
  const group = checkType === "onsite" ? "frequency" : "frequency_offsite";
  const hit = matchingRules(ruleset.rules.filter((rule) => rule.group === group), ctx)[0];
  const axisLabel = checkType === "onsite" ? "现场" : "非现场";

  if (!hit) return axisGap("RULE_GAP", "待规则补全", "规则覆盖红线", `未命中${axisLabel}频次规则`);
  if ("gap" in hit.then) return axisGap(hit.id, hit.name, hit.source, hit.then.reason);
  if (!("onsite" in hit.then)) return axisGap(hit.id, hit.name, hit.source, "规则结论类型错误");

  const value = checkType === "onsite" ? hit.then.onsite : hit.then.offsite;
  return {
    value,
    ruleId: hit.id,
    ruleName: hit.name,
    source: hit.source,
    status: value.special ? "manual_needed" : "covered"
  };
};

export const evaluateFrequency = (ruleset: RuleSet, ctx: RuleEvaluationContext): FrequencyDecision => ({
  onsite: evaluateFrequencyAxis(ruleset, ctx, "onsite"),
  offsite: evaluateFrequencyAxis(ruleset, ctx, "offsite")
});

/** Worst status across both axes — drives the publish gate and the audit report. */
export const frequencyDecisionStatus = (decision: FrequencyDecision) => {
  const statuses = [decision.onsite.status, decision.offsite.status];
  if (statuses.includes("rule_gap")) return "rule_gap" as const;
  if (statuses.includes("manual_needed")) return "manual_needed" as const;
  if (statuses.every((status) => status === "excluded")) return "excluded" as const;
  return "covered" as const;
};

export const ruleToHumanText = (ruleId: string, name: string, source: string) => `${ruleId} ${name}｜${source}`;
