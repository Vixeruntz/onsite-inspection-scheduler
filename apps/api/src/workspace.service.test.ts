import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { RunsController } from "./runs.controller.js";
import { WorkspaceService } from "./workspace.service.js";

const originalStatePath = process.env.WORKSPACE_STATE_PATH;
const originalAdminToken = process.env.WORKSPACE_ADMIN_TOKEN;

const restoreEnv = (key: string, value: string | undefined) => {
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
};

afterEach(() => {
  restoreEnv("WORKSPACE_STATE_PATH", originalStatePath);
  restoreEnv("WORKSPACE_ADMIN_TOKEN", originalAdminToken);
});

describe("WorkspaceService project bulk delete", () => {
  it("removes selected projects from the current project pool and refreshes the candidate run", () => {
    const service = new WorkspaceService();
    const before = service.summary();
    const idsToDelete = ["T04", "T05", "T08"];

    const result = service.bulkDeleteProjects({ projectIds: [...idsToDelete, "not-exists"] });
    const after = service.summary();

    expect(result).toEqual({
      deletedCount: idsToDelete.length,
      deletedProjectIds: idsToDelete,
      remainingProjects: before.projects.length - idsToDelete.length
    });
    expect(after.projects.map((project) => project.id)).not.toEqual(expect.arrayContaining(idsToDelete));
    expect(after.planningYear.projectBatch.dataRows).toBe(before.projects.length - idsToDelete.length);
    expect(after.planningYear.projectBatch.worksheetRows).toBe(before.projects.length - idsToDelete.length + 1);
    expect(after.publishCandidateRun.audit.inputProjects).toBe(before.projects.length - idsToDelete.length);
    expect(after.issueBoard.summary.manual_confirm).toBeLessThanOrEqual(before.issueBoard.summary.manual_confirm);
    expect(after.planningYear.activeSnapshotId).toBeNull();
  });

  it("keeps existing official runs unchanged after projects are removed from the pool", () => {
    const service = new WorkspaceService();
    const official = { ...service.summary().currentRun, id: "run-official-test", runType: "official" as const };
    const internal = service as unknown as { runs: Map<string, typeof official> };
    internal.runs.set(official.id, official);
    const officialTaskCount = official.tasks.length;
    const officialT04TaskCount = official.tasks.filter((task) => task.projectId === "T04").length;

    service.bulkDeleteProjects({ projectIds: ["T04", "T05"] });
    const archivedOfficial = service.summary().officialRuns.find((run) => run.id === official.id);

    expect(archivedOfficial).toBeTruthy();
    expect(archivedOfficial?.tasks.length).toBe(officialTaskCount);
    expect(archivedOfficial?.tasks.filter((task) => task.projectId === "T04").length).toBe(officialT04TaskCount);
    expect(service.summary().projects.some((project) => project.id === "T04")).toBe(false);
  });

  it("rejects an empty bulk delete request", () => {
    const service = new WorkspaceService();
    expect(() => service.bulkDeleteProjects({ projectIds: [] })).toThrow("请选择需要移出项目池的项目");
  });
});

describe("WorkspaceService energy exemption bulk update", () => {
  it("confirms missing energy fields in bulk and refreshes R5 scheduling", () => {
    const service = new WorkspaceService();
    service.updateProject("T27", { gridConnected: null, accountMonitored: null, repayClean3y: null });

    const result = service.bulkUpdateEnergyFields({
      projectIds: ["T27"],
      updates: { gridConnected: true, accountMonitored: true, repayClean3y: true },
      reason: "导入后批量确认能源豁免条件"
    });
    const summary = service.summary();
    const project = summary.projects.find((item) => item.id === "T27");
    const frequencyLog = summary.publishCandidateRun.decisionLogs.find((log) => log.projectId === "T27" && log.step === "frequency");
    const tasks = summary.publishCandidateRun.tasks.filter((task) => task.projectId === "T27");

    expect(result.updatedCount).toBe(1);
    expect(result.afterSummary.pendingEnergyProjects).toBeLessThan(result.beforeSummary.pendingEnergyProjects);
    expect(result.r5CandidateProjectIds).toContain("T27");
    expect(project?.gridConnected).toBe(true);
    expect(project?.accountMonitored).toBe(true);
    expect(project?.repayClean3y).toBe(true);
    expect(project?.tagIds?.length).toBeGreaterThan(0);
    expect(frequencyLog?.ruleHit).toBe("R5");
    expect(tasks.filter((task) => task.checkType === "onsite")).toHaveLength(0);
    // 制度只写「可免除现场检查」，非现场不在豁免范围内：T27 仍按 OFF-5 每年一次。
    expect(tasks.filter((task) => task.checkType === "offsite")).toHaveLength(1);
    expect(summary.planningYear.activeSnapshotId).toBeNull();
  });

  it("keeps projects out of R5 when a confirmed energy condition is false", () => {
    const service = new WorkspaceService();
    service.updateProject("T27", { gridConnected: null, accountMonitored: null, realtimeMonitored: false, repayClean3y: null });

    service.bulkUpdateEnergyFields({
      projectIds: ["T27"],
      updates: { gridConnected: true, accountMonitored: false, repayClean3y: true },
      reason: "导入后批量确认能源豁免条件"
    });
    const summary = service.summary();
    const frequencyLog = summary.publishCandidateRun.decisionLogs.find((log) => log.projectId === "T27" && log.step === "frequency");

    expect(frequencyLog?.ruleHit).not.toBe("R5");
  });

  it("rejects non-energy-field updates", () => {
    const service = new WorkspaceService();

    expect(() =>
      service.bulkUpdateEnergyFields({
        projectIds: ["T27"],
        updates: { exposureBalance: 1 },
        reason: "导入后批量确认能源豁免条件"
      })
    ).toThrow("仅允许更新能源豁免判断字段");
  });
});

describe("WorkspaceService project field refresh", () => {
  it("removes stale P5 data-gap tags and issues after group member count is filled", () => {
    const service = new WorkspaceService();
    const before = service.summary();

    expect(before.projects.find((project) => project.id === "T14")?.memberCount).toBeNull();
    expect(before.projects.find((project) => project.id === "T14")?.tagIds).toContain("tag-related-party-stock-unknown");
    expect(before.issueBoard.issues.some((issue) => issue.kind === "project_data_gap" && issue.technicalRuleId === "P5" && issue.projectIds.includes("T14"))).toBe(true);

    service.updateProject("T14", { memberCount: 2 });
    const after = service.summary();
    const project = after.projects.find((item) => item.id === "T14");

    expect(project?.memberCount).toBe(2);
    expect(project?.tagIds).toContain("tag-related-party-stock-le-3");
    expect(project?.tagIds).not.toContain("tag-related-party-stock-unknown");
    expect(project?.tagIds).not.toContain("tag-schedule-publish-blocked");
    expect(after.issueBoard.issues.some((issue) => issue.kind === "project_data_gap" && issue.technicalRuleId === "P5" && issue.projectIds.includes("T14"))).toBe(false);
    expect(after.publishCandidateRun.decisionLogs.some((log) => log.projectId === "T14" && log.ruleHit === "P5")).toBe(false);
    expect(after.planningYear.activeSnapshotId).toBeNull();
  });

  it("restores the P5 project data gap when group member count is cleared", () => {
    const service = new WorkspaceService();

    service.updateProject("T14", { memberCount: 2 });
    service.updateProject("T14", { memberCount: null });
    const after = service.summary();
    const project = after.projects.find((item) => item.id === "T14");

    expect(project?.memberCount).toBeNull();
    expect(project?.tagIds).toContain("tag-related-party-stock-unknown");
    expect(after.issueBoard.issues.some((issue) => issue.kind === "project_data_gap" && issue.technicalRuleId === "P5" && issue.projectIds.includes("T14"))).toBe(true);
    expect(after.publishCandidateRun.decisionLogs.some((log) => log.projectId === "T14" && log.ruleHit === "P5")).toBe(true);
  });
});

describe("WorkspaceService person name update", () => {
  it("syncs edited person names to project maintainers and editable run tasks", () => {
    const service = new WorkspaceService();
    const before = service.summary();
    const oldName = before.people.find((person) => person.id === "qa-maintainer")?.name;
    expect(oldName).toBe("李思远");
    const oldTaskCount = before.currentRun.tasks.filter((task) => task.assigneeId === "qa-maintainer").length;
    const internalBefore = service as unknown as { runs: Map<string, typeof before.currentRun> };
    const oldEditableTaskRefCount = [...internalBefore.runs.values()]
      .flatMap((run) => run.tasks)
      .filter((task) => task.assigneeId === "qa-maintainer").length;
    const oldMaintainerProjectCount = before.projects.filter((project) => project.onsiteMaintainerId === "qa-maintainer" || project.offsiteMaintainerId === "qa-maintainer").length;

    const saved = service.updatePerson("qa-maintainer", { name: "李思远（更名）" }) as ReturnType<WorkspaceService["updatePerson"]> & {
      syncSummary: { projectMaintainerRefs: number; taskAssigneeRefs: number; decisionLogRefs: number };
    };
    const after = service.summary();

    expect(saved.name).toBe("李思远（更名）");
    expect(saved.syncSummary.projectMaintainerRefs).toBe(oldMaintainerProjectCount);
    expect(saved.syncSummary.taskAssigneeRefs).toBe(oldEditableTaskRefCount);
    expect(after.people.find((person) => person.id === "qa-maintainer")?.name).toBe("李思远（更名）");
    expect(after.projects.filter((project) => project.onsiteMaintainerId === "qa-maintainer").every((project) => project.onsiteMaintainerName === "李思远（更名）")).toBe(true);
    expect(after.currentRun.tasks.filter((task) => task.assigneeId === "qa-maintainer").every((task) => task.assigneeName === "李思远（更名）")).toBe(true);
    expect(after.currentRun.decisionLogs.filter((log) => log.output.assigneeId === "qa-maintainer").every((log) => log.output.assigneeName === "李思远（更名）")).toBe(true);
    expect(after.planningYear.rosterVersion.status).toBe("draft");
  });

  it("rejects blank or duplicate names inside the same people pool", () => {
    const service = new WorkspaceService();

    expect(() => service.updatePerson("qa-maintainer", { name: "   " })).toThrow("人员姓名不能为空");
    expect(() => service.updatePerson("qa-maintainer", { name: "陈启明" })).toThrow("同一人员池内已存在姓名为“陈启明”的人员");
  });

  it("keeps locked historical runs unchanged when a person is renamed", () => {
    const service = new WorkspaceService();
    const lockedRun = {
      ...service.summary().currentRun,
      id: "locked-history-run",
      runType: "official" as const,
      status: "archived" as const,
      tasks: service.summary().currentRun.tasks.map((task) => ({
        ...task,
        runId: "locked-history-run",
        endDate: "2026-01-02",
        scheduledDate: task.scheduledDate ?? "2026-01-01"
      })),
      decisionLogs: service.summary().currentRun.decisionLogs.map((log) => ({
        ...log,
        runId: "locked-history-run"
      }))
    };
    const internal = service as unknown as { runs: Map<string, typeof lockedRun> };
    internal.runs.set(lockedRun.id, lockedRun);
    const lockedTaskCount = lockedRun.tasks.filter((task) => task.assigneeId === "qa-maintainer" && task.assigneeName === "李思远").length;

    service.updatePerson("qa-maintainer", { name: "李思远（新名）" });
    const after = service.summary();
    const archived = after.officialRuns.find((run) => run.id === lockedRun.id);

    expect(lockedTaskCount).toBeGreaterThan(0);
    expect(archived?.tasks.filter((task) => task.assigneeId === "qa-maintainer" && task.assigneeName === "李思远")).toHaveLength(lockedTaskCount);
    expect(after.currentRun.tasks.filter((task) => task.assigneeId === "qa-maintainer").every((task) => task.assigneeName === "李思远（新名）")).toBe(true);
  });
});

describe("WorkspaceService plan cycle generation", () => {
  it("generates q1 and h1 new project plans without duplicating q1 projects", () => {
    const service = new WorkspaceService();
    service.updateProject("T14", { memberCount: 2 });
    service.freezeProjects(2026);
    service.confirmRosterVersion(2026);

    const h1BeforeQ1 = service.generateForPlanningYear(2026, "asset7", "official", "h1_new");
    expect(h1BeforeQ1.planCycle).toBe("h1_new");
    expect(new Set(h1BeforeQ1.decisionLogs.map((log) => log.projectId))).toEqual(new Set(["T03", "T50"]));

    const q1 = service.generateForPlanningYear(2026, "asset7", "official", "q1_new");
    expect(q1.planCycle).toBe("q1_new");
    expect(new Set(q1.decisionLogs.map((log) => log.projectId))).toEqual(new Set(["T03", "T50"]));
    // 生成正式排期即发布，官方方案一出来就是已确认的
    expect(q1.reviewStatus).toBe("reviewed");

    const h1AfterQ1 = service.generateForPlanningYear(2026, "asset7", "official", "h1_new");
    expect(h1AfterQ1.planCycle).toBe("h1_new");
    expect(h1AfterQ1.audit.inputProjects).toBe(0);
    expect(h1AfterQ1.tasks).toHaveLength(0);
  });
});

describe("WorkspaceService snapshot persistence", () => {
  it("exports and restores the full workspace state", () => {
    const service = new WorkspaceService();
    const official = { ...service.summary().currentRun, id: "snapshot-official-run", runType: "official" as const, status: "archived" as const };
    const internal = service as unknown as { runs: Map<string, typeof official> };
    internal.runs.set(official.id, official);
    const snapshot = service.workspaceSnapshot();
    const projectCount = snapshot.workspace.projects.length;
    const officialCount = snapshot.runs.filter((run) => run.runType === "official").length;
    const archivedCount = snapshot.runs.filter((run) => run.runType === "official" && run.status === "archived").length;

    service.bulkDeleteProjects({ projectIds: ["T04", "T05", "T06"] });
    service.restoreWorkspaceSnapshot(snapshot);
    const restored = service.summary();

    expect(restored.projects).toHaveLength(projectCount);
    expect(restored.officialRuns).toHaveLength(officialCount);
    expect(restored.officialRuns.filter((run) => run.status === "archived")).toHaveLength(archivedCount);
    expect(restored.projects.some((project) => project.id === "T04")).toBe(true);
  });

  it("persists mutations to WORKSPACE_STATE_PATH and reloads them on startup", () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "inspection-workspace-"));
    const statePath = path.join(tempDir, "workspace-state.json");
    process.env.WORKSPACE_STATE_PATH = statePath;

    const service = new WorkspaceService();
    service.updateProject("T27", { name: "云端已导入项目持久化验证" });

    const reloaded = new WorkspaceService();
    expect(fs.existsSync(statePath)).toBe(true);
    expect(reloaded.summary().projects.find((project) => project.id === "T27")?.name).toBe("云端已导入项目持久化验证");

    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("rotates previous snapshots into .1/.2/.3 before each persist", () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "inspection-workspace-"));
    const statePath = path.join(tempDir, "workspace-state.json");
    process.env.WORKSPACE_STATE_PATH = statePath;

    const service = new WorkspaceService();
    service.updateProject("T27", { name: "轮转-1" });
    service.updateProject("T27", { name: "轮转-2" });
    service.updateProject("T27", { name: "轮转-3" });
    service.updateProject("T27", { name: "轮转-4" });

    expect(fs.existsSync(`${statePath}.1`)).toBe(true);
    expect(fs.existsSync(`${statePath}.2`)).toBe(true);
    expect(fs.existsSync(`${statePath}.3`)).toBe(true);

    const current = JSON.parse(fs.readFileSync(statePath, "utf8")) as { workspace: { projects: Array<{ id: string; name: string }> } };
    const backup1 = JSON.parse(fs.readFileSync(`${statePath}.1`, "utf8")) as { workspace: { projects: Array<{ id: string; name: string }> } };
    const backup2 = JSON.parse(fs.readFileSync(`${statePath}.2`, "utf8")) as { workspace: { projects: Array<{ id: string; name: string }> } };
    const backup3 = JSON.parse(fs.readFileSync(`${statePath}.3`, "utf8")) as { workspace: { projects: Array<{ id: string; name: string }> } };
    const nameOf = (snapshot: typeof current) => snapshot.workspace.projects.find((project) => project.id === "T27")?.name;

    expect(nameOf(current)).toBe("轮转-4");
    expect(nameOf(backup1)).toBe("轮转-3");
    expect(nameOf(backup2)).toBe("轮转-2");
    expect(nameOf(backup3)).toBe("轮转-1");
    expect(service.workspaceStateStatus().backupCount).toBe(3);

    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("lists available backup paths when the primary snapshot is unreadable", () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "inspection-workspace-"));
    const statePath = path.join(tempDir, "workspace-state.json");
    process.env.WORKSPACE_STATE_PATH = statePath;

    const service = new WorkspaceService();
    service.updateProject("T27", { name: "主快照" });
    service.updateProject("T27", { name: "备份一" });
    fs.writeFileSync(statePath, "{not-json");

    expect(() => new WorkspaceService()).toThrow(`${statePath}.1`);

    fs.rmSync(tempDir, { recursive: true, force: true });
  });
});

describe("Workspace snapshot admin token", () => {
  const snapshotRequest = { url: "/admin/workspace-snapshot" };

  it("exposes persistence status on the admin workspace-state route", async () => {
    process.env.WORKSPACE_ADMIN_TOKEN = "secret-token";
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "inspection-workspace-"));
    const statePath = path.join(tempDir, "workspace-state.json");
    process.env.WORKSPACE_STATE_PATH = statePath;
    const service = new WorkspaceService();
    service.updateProject("T27", { name: "落盘可观测" });
    const controller = new RunsController(service);

    const status = (await controller.handleGet({ url: "/admin/workspace-state" }, "Bearer secret-token", undefined)) as {
      statePath: string;
      lastPersistedAt: string;
      bytes: number;
      backupCount: number;
    };
    expect(status.statePath).toBe(statePath);
    expect(status.bytes).toBeGreaterThan(0);
    expect(status.lastPersistedAt).toBeTruthy();
    expect(status.backupCount).toBe(0);

    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("rejects snapshot export without the configured admin token", async () => {
    process.env.WORKSPACE_ADMIN_TOKEN = "secret-token";
    const controller = new RunsController(new WorkspaceService());

    await expect(controller.handleGet(snapshotRequest, undefined, undefined)).rejects.toThrow("工作区快照接口未授权");
    await expect(controller.handleGet(snapshotRequest, "Bearer wrong-token", undefined)).rejects.toThrow("工作区快照接口未授权");

    const snapshot = (await controller.handleGet(snapshotRequest, "Bearer secret-token", undefined)) as ReturnType<
      WorkspaceService["workspaceSnapshot"]
    >;
    expect(snapshot.workspace.projects.length).toBeGreaterThan(0);
  });

  it("accepts the token from the x-workspace-admin-token header as well", async () => {
    process.env.WORKSPACE_ADMIN_TOKEN = "secret-token";
    const controller = new RunsController(new WorkspaceService());

    const snapshot = (await controller.handleGet(snapshotRequest, undefined, "secret-token")) as ReturnType<
      WorkspaceService["workspaceSnapshot"]
    >;
    expect(snapshot.workspace.projects.length).toBeGreaterThan(0);
  });

  it("serves non-admin routes through the same dispatcher without a token", async () => {
    process.env.WORKSPACE_ADMIN_TOKEN = "secret-token";
    const controller = new RunsController(new WorkspaceService());

    const summary = (await controller.handleGet({ url: "/workspace" }, undefined, undefined)) as ReturnType<
      WorkspaceService["summary"]
    >;
    expect(summary.projects.length).toBeGreaterThan(0);
  });

  it("returns 404 for unknown paths instead of silently succeeding", async () => {
    const controller = new RunsController(new WorkspaceService());
    await expect(controller.handleGet({ url: "/nope/nope" }, undefined, undefined)).rejects.toThrow("接口不存在");
  });
});

describe("人工调整的审计留痕", () => {
  it("改检查次数要记录真实操作人，而不是默认值", () => {
    const service = new WorkspaceService();
    service.setOperator("张三");
    const run = service.summary().publishCandidateRun ?? service.summary().currentRun;
    const project = service.summary().projects[0]!;
    const next = service.adjustProjectTaskCount(run.id, project.id, {
      checkType: "onsite",
      count: 2,
      reason: "留痕测试"
    });
    const log = next.decisionLogs.filter((entry) => entry.override && entry.projectId === project.id).at(-1);
    expect(log?.override?.operator).toBe("张三");
  });
});

describe("批量确认待人工任务", () => {
  const manualTaskIds = (service: WorkspaceService) => {
    const run = service.summary().publishCandidateRun ?? service.summary().currentRun;
    return {
      runId: run.id,
      ids: run.tasks.filter((task) => task.status === "manual_needed" || task.status === "unplaceable").map((task) => task.id)
    };
  };

  it("批量确认本年不安排后，这些任务移出待人工队列", () => {
    const service = new WorkspaceService();
    service.setOperator("徐珺");
    const { runId, ids } = manualTaskIds(service);
    const picked = ids.slice(0, 3);
    expect(picked.length).toBeGreaterThan(0);
    const before = (service.summary().publishCandidateRun ?? service.summary().currentRun).audit.pendingManual;

    const next = service.bulkTaskDisposition(runId, { taskIds: picked, value: "skip", reason: "业务确认本年不安排" });

    expect(next.audit.pendingManual).toBe(before - picked.length);
    for (const id of picked) {
      expect(next.tasks.find((task) => task.id === id)?.status).toBe("exempted");
    }
  });

  it("每一条都要单独留痕并记录操作人——批量只省点击，不省责任", () => {
    const service = new WorkspaceService();
    service.setOperator("徐珺");
    const { runId, ids } = manualTaskIds(service);
    const picked = ids.slice(0, 2);
    const next = service.bulkTaskDisposition(runId, { taskIds: picked, value: "skip", reason: "业务确认本年不安排" });
    const logs = next.decisionLogs.filter((entry) => entry.override?.reason === "业务确认本年不安排");
    expect(logs.length).toBe(picked.length);
    expect(logs.every((entry) => entry.override?.operator === "徐珺")).toBe(true);
  });

  it("原因必填：把一批客户标记为本年不检查是合规决定", () => {
    const service = new WorkspaceService();
    const { runId, ids } = manualTaskIds(service);
    expect(() => service.bulkTaskDisposition(runId, { taskIds: ids.slice(0, 1), value: "skip", reason: "   " })).toThrow(/原因/);
  });

  it("没选任务、或任务不存在时明确报错，不静默成功", () => {
    const service = new WorkspaceService();
    const { runId } = manualTaskIds(service);
    expect(() => service.bulkTaskDisposition(runId, { taskIds: [], value: "skip", reason: "理由" })).toThrow(/选择/);
    expect(() => service.bulkTaskDisposition(runId, { taskIds: ["task-不存在"], value: "skip", reason: "理由" })).toThrow(/不存在/);
  });
});

describe("WorkspaceService 法定节假日", () => {
  /**
   * 这组测试盯的是一件事：录入的日历必须跟着快照走。
   *
   * 日历原本只是 scheduler 里一个模块级的内存 Map。少了某年日历，排期不会报错，
   * 只会把现场检查排进真实的法定节假日——这个仓库反复踩过的正是这类静默失败。
   */
  const cleanup: number[] = [];
  afterEach(() => {
    const service = new WorkspaceService();
    for (const year of cleanup.splice(0)) {
      try {
        service.deleteHolidayCalendar(year);
      } catch {
        // 已经删掉了就不用管
      }
    }
  });

  it("录入后立刻可用，并出现在已登记年份里", () => {
    const service = new WorkspaceService();
    const saved = service.saveHolidayCalendar(2031, { holidays: "2031-01-01\n2031-01-02", makeUpWorkdays: "2031-01-04" });
    cleanup.push(2031);
    expect(saved.holidayCount).toBe(2);
    expect(saved.makeUpCount).toBe(1);
    expect(service.holidayCalendars().calendars.some((item) => item.year === 2031)).toBe(true);
  });

  it("录入的日历进快照，换一个进程恢复后依然认得——否则重启即丢且不报错", () => {
    const service = new WorkspaceService();
    service.saveHolidayCalendar(2032, { holidays: ["2032-01-01"], makeUpWorkdays: [] });
    cleanup.push(2032);
    const snapshot = JSON.parse(JSON.stringify(service.workspaceSnapshot()));
    expect(snapshot.holidayCalendars.some((item: { year: number }) => item.year === 2032)).toBe(true);

    // 模拟重启：新实例 + 恢复快照
    const restored = new WorkspaceService();
    restored.restoreWorkspaceSnapshot(snapshot);
    expect(restored.holidayCalendars().calendars.some((item) => item.year === 2032)).toBe(true);
  });

  it("代码内置的年份不可删除，避免把已排好的年度弄成不可发布", () => {
    const service = new WorkspaceService();
    expect(() => service.deleteHolidayCalendar(2026)).toThrowError(/系统内置/);
    expect(service.holidayCalendars().calendars.some((item) => item.year === 2026)).toBe(true);
  });

  it("录错年份、格式不对、节假日与补班撞车都要拦下并说清楚", () => {
    const service = new WorkspaceService();
    expect(() => service.saveHolidayCalendar(2033, { holidays: "2032-01-01" })).toThrowError(/无法识别或不属于 2033 年/);
    expect(() => service.saveHolidayCalendar(2033, { holidays: "2033/01/01" })).toThrowError(/无法识别/);
    expect(() => service.saveHolidayCalendar(2033, { holidays: "2033-01-01", makeUpWorkdays: "2033-01-01" })).toThrowError(/不能既是法定节假日又是调休补班/);
    expect(() => service.saveHolidayCalendar(2033, { holidays: "" })).toThrowError(/至少要录入一天/);
  });

  it("保存后重算年度准备，否则界面上闸门还是红的", () => {
    const service = new WorkspaceService();
    const before = service.planningYear(2026);
    service.saveHolidayCalendar(2035, { holidays: "2035-01-01" });
    cleanup.push(2035);
    // 重算会产出新的 planningYear 对象；不重算的话界面拿到的还是保存前那份
    expect(service.planningYear(2026)).not.toBe(before);
  });

  it("2026 的闸门本来就通过——内置日历在，这条用来兜住「日历没了闸门却还绿」", () => {
    const service = new WorkspaceService();
    expect(service.readiness(2026).find((gate) => gate.key === "calendar")?.passed).toBe(true);
  });
});
