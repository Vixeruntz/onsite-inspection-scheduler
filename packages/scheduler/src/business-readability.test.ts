import { describe, expect, it } from "vitest";
import { createDecisionExplanations } from "./decision-explanations.js";
import { createFiftyProjectWorkspace } from "./fifty-project-data.js";
import { createIssueBoard } from "./issue-board.js";

/**
 * 业务读得懂吗。
 *
 * 这两条都是同一个毛病的两个面：系统算出了精确诊断，却只把计数或状态词交给业务。
 *  - 待人工待办：74 条卡片长得一模一样，背后其实是 5 类要找不同人拍板的决定
 *  - 五步依据卡片：关键事实里混着 partyType / memberCount / tag-project-* 这类原始键名
 */

const workspace = createFiftyProjectWorkspace();
const run = workspace.currentRun;

describe("待人工待办要说清为什么", () => {
  const board = createIssueBoard({ run, projects: workspace.projects, ruleDrafts: [] });
  const manual = board.issues.filter((issue) => issue.kind === "manual_confirm");

  it("有待人工事项可验", () => {
    expect(manual.length).toBeGreaterThan(0);
  });

  it("不再是一句通用文案——命中不同规则的待办说法不同", () => {
    const descriptions = new Set(manual.map((issue) => issue.description));
    // 真实样表里这 74 条背后是 5 类原因；测试夹具规模小些，但只要多于一种就说明
    // 原因确实被带出来了，而不是所有卡片共用「需要人工确认：开始日期」。
    expect(descriptions.size).toBeGreaterThan(1);
  });

  it("说法来自命中的业务规则，不是编号", () => {
    const withRule = manual.filter((issue) => issue.technicalRuleId);
    expect(withRule.length).toBeGreaterThan(0);
    for (const issue of withRule) {
      // 描述里不能只剩通用兜底句
      expect(issue.description).not.toBe("需要人工确认：开始日期。");
      // 也不能把技术规则号直接甩给业务
      expect(issue.description).not.toMatch(/\b(R\d+|P\d+|OFF-\d+)\b/);
    }
  });
});

describe("五步依据的关键事实必须是业务语言", () => {
  const logsByProject = new Map<string, typeof run.decisionLogs>();
  for (const log of run.decisionLogs) {
    logsByProject.set(log.projectId, [...(logsByProject.get(log.projectId) ?? []), log]);
  }

  const allFacts = workspace.projects.flatMap((project) => {
    const logs = logsByProject.get(project.id) ?? [];
    if (!logs.length) return [];
    const tasks = run.tasks.filter((task) => task.projectId === project.id);
    return createDecisionExplanations({ project, logs, tasks, conflicts: run.conflicts }).flatMap((explanation) =>
      explanation.keyFacts.map((fact) => ({ project: project.id, step: explanation.step, ...fact }))
    );
  });

  it("有事实可验", () => {
    expect(allFacts.length).toBeGreaterThan(0);
  });

  it("字段名不会退回英文原名", () => {
    const raw = allFacts.filter((fact) => /^[a-zA-Z][a-zA-Z0-9]*$/.test(String(fact.label)));
    expect(raw.map((fact) => `${fact.project}/${fact.step}: ${fact.label}`)).toEqual([]);
  });

  it("取值也不会漏出枚举键或标签 id", () => {
    const leaked = allFacts.filter((fact) => /(^|、)(annual|lessee|onsite|offsite|group|guarantor|ownership_\w+|tag-[\w-]+)(、|$)/.test(String(fact.value)));
    expect(leaked.map((fact) => `${fact.project}/${fact.step}: ${fact.label}=${fact.value}`)).toEqual([]);
  });

  it("重复的事实不再各列一遍——标签和匹配链另有更好的卡片在说", () => {
    const labels = new Set(allFacts.map((fact) => String(fact.label)));
    for (const dropped of ["projectTags", "priority", "maintainerId", "memberCount"]) {
      expect(labels).not.toContain(dropped);
    }
  });
});
