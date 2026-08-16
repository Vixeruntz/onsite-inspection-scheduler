import { describe, expect, it } from "vitest";
import type { Person } from "@inspection/domain";
import { createAcceptanceFixture } from "./acceptance-fixtures.js";
import {
  assignmentBasisExplanations,
  assignmentChainPosition,
  explainAssignmentBasis
} from "./assignment-explanation.js";
import { createDecisionExplanations } from "./decision-explanations.js";
import { defaultAssignmentPriority, deptSpecialtyTag, pickAssignee } from "./people.js";
import { businessRuleItems } from "./business-rules.js";
import { defaultRuleSet } from "./rulesets.js";
import { generateRun } from "./scheduler.js";

const now = "2026-05-29T08:00:00.000Z";
const period = { year: 2026, scope: "full_year" as const };

describe("why this inspection went to this person", () => {
  it("explains every basis pickAssignee can actually return", () => {
    // 防止 pickAssignee 新增一种依据、而业务界面还在显示「人工指定负责人」兜底文案。
    const known = new Set(assignmentBasisExplanations.map((item) => item.basis));
    const producedByPickAssignee = [
      "A-1 长期负责项目",
      "A-1 长期负责集团",
      "A-1 同集团原维护人",
      "A-1 长期负责集团缺失，需人工确认",
      "A-2 新增医疗健康默认严浩",
      "A-2 新增直租默认姚浩",
      "A-2 直租专员",
      "A-2 问题项目专员",
      "A-3 Excel原维护人",
      "A-4 负荷参考",
      "上海分公司自检",
      "未找到可用资产经理"
    ];
    for (const basis of producedByPickAssignee) expect(known.has(basis)).toBe(true);
  });

  it("keeps the three A-1 cases distinct instead of collapsing them", () => {
    const project = explainAssignmentBasis("A-1 长期负责项目");
    const group = explainAssignmentBasis("A-1 长期负责集团");
    const inherited = explainAssignmentBasis("A-1 同集团原维护人");
    expect(new Set([project.title, group.title, inherited.title]).size).toBe(3);
    expect(inherited.why).toContain("集团内其他项目此前由此人维护");
  });

  it("reports where on the matching chain the hit happened and what was skipped", () => {
    const chain = ["ownership_project", "ownership_group", "maintainer", "capability", "load_balance"] as const;
    const position = assignmentChainPosition("A-3 Excel原维护人", [...chain]);
    expect(position).toEqual({
      step: 3,
      totalSteps: 5,
      skipped: ["ownership_project", "ownership_group"]
    });

    // 第一步就命中时没有跳过项
    expect(assignmentChainPosition("A-1 长期负责项目", [...chain])?.skipped).toEqual([]);
    // 兜底依据不在链上
    expect(assignmentChainPosition("上海分公司自检", [...chain])).toBeNull();
  });

  it("falls back safely for a basis nobody has taught it", () => {
    const unknown = explainAssignmentBasis("A-9 某种新依据");
    expect(unknown.requiresManual).toBe(true);
    expect(unknown.title).toBe("人工指定负责人");
  });

  it("surfaces the specific basis in the five-step explanation, not just the A-n prefix", () => {
    const fixture = createAcceptanceFixture();
    const run = generateRun(period, fixture.projects, {
      people: fixture.people,
      assigneePoolMode: "sampleMaintainers",
      now
    });
    // T14 的集团归属靠同集团原维护人继承而来
    const logs = run.decisionLogs.filter((log) => log.projectId === "T14");
    const explanations = createDecisionExplanations({
      project: fixture.projects.find((project) => project.id === "T14")!,
      logs,
      tasks: run.tasks.filter((task) => task.projectId === "T14"),
      conflicts: run.conflicts
    });
    const assignee = explanations.find((item) => item.step === "assignee")!;

    expect(assignee.businessAnswer).toContain("沿用同集团其他项目的维护人");
    expect(assignee.businessAnswer).toContain("人员匹配第");
    expect(assignee.keyFacts.some((fact) => fact.label === "匹配依据")).toBe(true);
    expect(assignee.keyFacts.some((fact) => fact.label === "匹配链位置")).toBe(true);
  });

  it("names the higher-priority steps that did not match", () => {
    const fixture = createAcceptanceFixture();
    const run = generateRun(period, fixture.projects, {
      people: fixture.people,
      assigneePoolMode: "sampleMaintainers",
      now
    });
    // T11 一路走到负荷均衡才落位，前面每一步都该被列为未命中
    const logs = run.decisionLogs.filter((log) => log.projectId === "T11");
    const explanations = createDecisionExplanations({
      project: fixture.projects.find((project) => project.id === "T11")!,
      logs,
      tasks: run.tasks.filter((task) => task.projectId === "T11"),
      conflicts: run.conflicts
    });
    const assignee = explanations.find((item) => item.step === "assignee")!;
    const skipped = assignee.keyFacts.find((fact) => fact.label === "未命中的更高优先级");

    expect(assignee.businessAnswer).toContain("按负荷均衡分配");
    expect(skipped?.value).toContain("存量项目原维护人");
  });

  it("marks an unmatched assignment as needing a person, not as a good outcome", () => {
    const fixture = createAcceptanceFixture();
    const project = { ...fixture.projects[0]!, dept: "资产管理部", groupId: "G-NOBODY" };
    const result = pickAssignee(project, [], "asset7", new Map(), ["ownership_group", "load_balance"], true);
    const explanation = explainAssignmentBasis(result.basis);
    expect(explanation.requiresManual).toBe(true);
  });
});

describe("assignment priority chain", () => {
  const base = () => createAcceptanceFixture().projects.find((project) => project.id === "T05")!;
  const person = (overrides: Partial<Person>): Person => ({
    id: "p-1",
    name: "测试人员",
    baseCity: "深圳",
    dept: "资产管理部",
    specialTags: [],
    longTermGroupIds: [],
    longTermProjectIds: [],
    isActive: true,
    activeFrom: null,
    activeTo: null,
    pool: ["asset7"],
    ...overrides
  });

  it("runs 长期负责项目 first — it was missing from the chain entirely", () => {
    expect(defaultAssignmentPriority[0]).toBe("ownership_project");
    const project = { ...base(), id: "OWN-1", dept: "资产管理部" };
    const result = pickAssignee(
      project,
      [person({ id: "owner", name: "长期负责人", longTermProjectIds: ["OWN-1"] }), person({ id: "other", name: "其他人" })],
      "asset7",
      new Map()
    );
    expect(result.basis).toBe("A-1 长期负责项目");
    expect(result.person?.name).toBe("长期负责人");
  });

  it("puts 集团归属 ahead of 存量项目原维护人, per the confirmed business order", () => {
    expect(defaultAssignmentPriority.indexOf("ownership_group")).toBeLessThan(
      defaultAssignmentPriority.indexOf("maintainer")
    );
  });

  it("matches a 业务部门归口 tag against the project's business unit", () => {
    const project = { ...base(), id: "DEPT-1", dept: "绿色金融部", bizType: "leaseback" as const, isNpl: false };
    const result = pickAssignee(
      project,
      [person({ id: "green", name: "绿金归口人", specialTags: [deptSpecialtyTag("绿色金融部")] }), person({ id: "other", name: "其他人" })],
      "asset7",
      new Map()
    );
    expect(result.basis).toBe("A-2 绿色金融部归口");
    expect(result.person?.name).toBe("绿金归口人");
  });

  it("does not match a 业务部门归口 tag for a different business unit", () => {
    const project = { ...base(), id: "DEPT-2", dept: "北京分公司", bizType: "leaseback" as const, isNpl: false };
    const result = pickAssignee(
      project,
      [person({ id: "green", name: "绿金归口人", specialTags: [deptSpecialtyTag("绿色金融部")] })],
      "asset7",
      new Map()
    );
    expect(result.basis).toBe("A-4 负荷参考");
  });

  it("keeps only genuine exceptions as per-rule overrides", () => {
    // 收敛前有 14 条 per-rule 链，其中 13 条只是复述默认链。
    const overrides = businessRuleItems.filter((item) => item.assignmentPriority);
    expect(overrides).toHaveLength(1);
    // 唯一的例外：新增项目优先走医疗健康默认负责人（业务反馈「新增即是医疗又是直租选严浩」）
    expect(overrides[0]!.technicalRuleId).toBe("N1");
    expect(overrides[0]!.assignmentPriority?.[0]).toBe("healthcare_default");
    // 频次规则集本身不再携带任何链覆盖
    expect(defaultRuleSet.rules.filter((rule) => rule.assignmentPriority)).toHaveLength(0);
  });
});
