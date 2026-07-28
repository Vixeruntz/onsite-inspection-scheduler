import { describe, expect, it } from "vitest";
import { WorkspaceService } from "./workspace.service.js";

/**
 * A1 三条不变式的回归防线。
 *
 * 背景：此前 refreshCurrentCandidateRun() 会在每次字段编辑后用一份新生成的
 * official run 覆盖 workspace.currentRun。由于全站主视图取
 * publishCandidateRun ?? currentRun，其后果是——用户发布方案后只要再编辑
 * 任意一个无关字段，排期页与导出中心就会静默切换到一份全新草稿，
 * 之前逐条处置待人工的成果在界面上凭空消失（发布的那份其实仍在归档里）。
 */

const readyWorkspace = () => {
  const service = new WorkspaceService();
  const project = service
    .summary()
    .projects.find((item) => item.partyType === "group" && item.memberCount === null);
  if (project) service.updateProject(project.id, { memberCount: 4 });
  service.freezeProjects(2026);
  service.confirmRosterVersion(2026);
  return service;
};

const publishOfficialRun = (service: WorkspaceService) => {
  const run = service.generateForPlanningYear(2026, "sampleMaintainers", "official");
  const manualTask = run.tasks.find((task) => task.status === "manual_needed");
  if (manualTask) {
    const person = service.summary().people[0]!;
    service.overrideTask(run.id, manualTask.id, {
      field: "assigneeId",
      value: person.id,
      reason: "回归测试：指派负责人"
    });
    service.overrideTask(run.id, manualTask.id, {
      field: "scheduledDate",
      value: "2026-03-09",
      reason: "回归测试：指定开始日期"
    });
  }
  service.publishRun(run.id);
  return service.summary().currentRun;
};

describe("A1 · 发布完整性不变式", () => {
  it("① 编辑无关字段不会替换已发布方案，人工处置成果不丢失", () => {
    const service = readyWorkspace();
    const published = publishOfficialRun(service);
    expect(published.status).toBe("published");
    const overridesAtPublish = published.audit.manualOverrides;
    expect(overridesAtPublish).toBeGreaterThan(0);

    const other = service.summary().projects.find((item) => item.id !== published.tasks[0]?.projectId);
    service.updateProject(other!.id, { dept: "资产管理部" });

    const after = service.summary();
    expect(after.currentRun.id).toBe(published.id);
    expect(after.currentRun.status).toBe("published");
    expect(after.currentRun.audit.manualOverrides).toBe(overridesAtPublish);
  });

  it("② 候选重算固定为 what_if，official 只能由用户显式生成", () => {
    const service = readyWorkspace();
    const before = service.listRuns("official").length;

    const projects = service.summary().projects;
    for (let index = 0; index < 5; index += 1) {
      service.updateProject(projects[index]!.id, { dept: `资产管理部-${index}` });
    }

    expect(service.listRuns("official").length).toBe(before);
    expect(service.summary().publishCandidateRun.runType).toBe("what_if");
  });

  it("③ 连续编辑不会让 runs 无界增长（候选原地替换）", () => {
    const service = readyWorkspace();
    const projects = service.summary().projects;

    service.updateProject(projects[0]!.id, { dept: "资产管理部-warmup" });
    const afterFirst = service.listRuns().length;

    for (let index = 1; index < 10; index += 1) {
      service.updateProject(projects[index]!.id, { dept: `资产管理部-${index}` });
    }

    expect(service.listRuns().length).toBe(afterFirst);
  });

  it("④ 候选与已发布不一致时，summary 必须给出可提示的差异", () => {
    const service = readyWorkspace();
    const published = publishOfficialRun(service);
    expect(service.summary().publishedDivergence).toBeNull();

    const other = service.summary().projects.find((item) => item.id !== published.tasks[0]?.projectId);
    service.updateProject(other!.id, { dept: "资产管理部" });

    const divergence = service.summary().publishedDivergence;
    expect(divergence).not.toBeNull();
    expect(divergence!.publishedRunId).toBe(published.id);
    expect(divergence!.candidateRunId).not.toBe(published.id);
    // 发布时处置掉的待人工，在候选里又回到未处置状态——正是这条差异需要被提示。
    expect(divergence!.overrideDelta).toBeLessThan(0);
  });

  it("⑤ 编辑后 readiness 仍随最新项目数据更新（候选重算未被误关）", () => {
    const service = readyWorkspace();
    const gapProject = service.summary().projects.find((item) => item.partyType === "group");
    expect(gapProject).toBeDefined();

    service.updateProject(gapProject!.id, { memberCount: 9 });
    const summary = service.summary();
    const projectOfCandidate = summary.publishCandidateRun.decisionLogs.some(
      (log) => log.projectId === gapProject!.id
    );
    expect(projectOfCandidate).toBe(true);
  });
});
