import { describe, expect, it } from "vitest";
import { policyClausePathByRule, policyClauseTree, type PolicyClauseNode } from "./policy-tree.js";
import { defaultRuleSet } from "./rulesets.js";

const flatten = (nodes: PolicyClauseNode[]): PolicyClauseNode[] =>
  nodes.flatMap((node) => [node, ...(node.children ? flatten(node.children) : [])]);

const allNodes = policyClauseTree.axes.flatMap((axis) => flatten(axis.nodes));
const mappedRuleIds = new Set(allNodes.flatMap((node) => node.ruleIds));

describe("policy clause tree", () => {
  it("maps every frequency rule in the ruleset to a clause", () => {
    const frequencyRules = defaultRuleSet.rules
      .filter((rule) => rule.group === "frequency" || rule.group === "frequency_offsite")
      .map((rule) => rule.id);
    // 漏掉一条规则，业务在条文层级里就找不到它的出处
    expect(frequencyRules.filter((ruleId) => !mappedRuleIds.has(ruleId))).toEqual([]);
  });

  it("never points at a rule that does not exist", () => {
    const known = new Set(defaultRuleSet.rules.map((rule) => rule.id));
    expect([...mappedRuleIds].filter((ruleId) => !known.has(ruleId))).toEqual([]);
  });

  it("keeps 不良类 outside the branch that holds the hospital tier", () => {
    // 这正是业务反复误读的地方：不良类走（一），根本进不到（二）下面的医院分档。
    const nplPath = policyClausePathByRule.get("R2")!;
    const hospitalPath = policyClausePathByRule.get("R7")!;
    expect(nplPath).toEqual(["现场检查", "（一） 风险分类为不良类客户"]);
    expect(hospitalPath).toEqual([
      "现场检查",
      "（二） 非不良类客户",
      "1、 外部客户及协同B类客户",
      "（2） 公立医院类项目"
    ]);
    // 「非不良类客户」里含「不良」二字，所以按分支标记判断而不是按子串
    expect(hospitalPath.some((step) => step.startsWith("（一）"))).toBe(false);
  });

  it("keeps 内部客户 and 协同A on branches that never reach the industry tiers", () => {
    for (const ruleId of ["R3", "R4"]) {
      const path = policyClausePathByRule.get(ruleId)!;
      expect(path).toContain("（二） 非不良类客户");
      expect(path.some((step) => step.startsWith("1、"))).toBe(false);
    }
  });

  it("separates the two frequency axes", () => {
    expect(policyClauseTree.axes.map((axis) => axis.checkType).sort()).toEqual(["offsite", "onsite"]);
    for (const ruleId of ["OFF-1", "OFF-2", "OFF-3", "OFF-4", "OFF-5"]) {
      expect(policyClausePathByRule.get(ruleId)?.[0]).toBe("非现场检查");
    }
    for (const ruleId of ["R2", "R5", "R10"]) {
      expect(policyClausePathByRule.get(ruleId)?.[0]).toBe("现场检查");
    }
  });

  it("flags the clauses whose current wording is a business deviation", () => {
    const byId = new Map(allNodes.map((node) => [node.id, node]));
    expect(byId.get("on-hospital")?.note).toContain("业务已把口径改为");
    expect(byId.get("on-group")?.note).toContain("R13 为制度无依据");
    expect(byId.get("off-party")?.note).toContain("已业务追认");
    expect(byId.get("off-others")?.note).toContain("协同A");
  });
});
