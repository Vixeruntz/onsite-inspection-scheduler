import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import net from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { generateRun, importProjectsFromXlsx, readWorkbookSheets } from "@inspection/scheduler";
import { resolveSampleWorkbook, sampleWorkbookCandidates } from "./sample-workbook.js";

type RuntimeCheck = {
  name: string;
  ok: boolean;
  detail: string;
  skipped?: boolean;
};

const root = process.cwd();

const findFreePort = async (preferred: number) =>
  new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(preferred, () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : preferred;
      server.close(() => resolve(port));
    });
  }).catch(
    () =>
      new Promise<number>((resolve, reject) => {
        const server = net.createServer();
        server.on("error", reject);
        server.listen(0, () => {
          const address = server.address();
          const port = typeof address === "object" && address ? address.port : 0;
          server.close(() => resolve(port));
        });
      })
  );

const startProcess = (name: string, command: string, args: string[], env: Record<string, string>) => {
  const child = spawn(command, args, {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
    detached: process.platform !== "win32"
  });

  child.stdout?.on("data", (chunk) => {
    const text = String(chunk).trim();
    if (text) console.log(`[${name}] ${text}`);
  });
  child.stderr?.on("data", (chunk) => {
    const text = String(chunk).trim();
    if (text) console.error(`[${name}] ${text}`);
  });
  return child;
};

const stopProcess = async (child: ChildProcess) => {
  if (!child.pid || child.killed) return;
  if (process.platform !== "win32") {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      child.kill("SIGTERM");
    }
  } else {
    child.kill("SIGTERM");
  }
  await Promise.race([once(child, "exit"), delay(2_000)]);
  if (!child.killed) {
    try {
      child.kill("SIGKILL");
    } catch {
      // Process already exited.
    }
  }
};

const fetchWithRetry = async (url: string, options: RequestInit = {}, attempts = 30) => {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetch(url, { ...options, signal: AbortSignal.timeout(3_000) });
      if (response.status >= 200 && response.status < 500) return response;
      lastError = new Error(`${url} returned ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await delay(500);
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
};

const assert = (condition: boolean, detail: string) => {
  if (!condition) throw new Error(detail);
};

const run = async () => {
  const webPort = await findFreePort(3100);
  const apiPort = await findFreePort(4100);
  // 已启动的进程改不了环境变量；两个 next dev 还会争 .next。
  // 另起一个带令牌的 API，专门验证「鉴权配了就真的生效」。
  const gatedApiPort = await findFreePort(4200);
  const accessToken = "runtime-verify-access-token";
  // 快照接口是 adminOnly。要验「录入的节假日真的落进快照」就必须配一个管理员令牌，
  // 否则拿到的是 401 的错误体，而缺字段看起来和「没存进去」一模一样。
  const adminToken = "runtime-verify-admin-token";
  const checks: RuntimeCheck[] = [];
  const children: ChildProcess[] = [];

  try {
    const api = startProcess("api", "npm", ["run", "start:api"], { PORT: String(apiPort) });
    // The web app's /api/export route fetches the workspace over HTTP. Without
    // API_BASE_URL it falls back to localhost:4000 while the API listens on a
    // free port, so the export check would always see 503.
    const web = startProcess("web", "npm", ["run", "dev:web"], {
      PORT: String(webPort),
      API_BASE_URL: `http://127.0.0.1:${apiPort}`,
      WORKSPACE_ADMIN_TOKEN: adminToken
    });
    const gatedApi = startProcess("api-auth", "npm", ["run", "start:api"], {
      PORT: String(gatedApiPort),
      WORKSPACE_ACCESS_TOKEN: accessToken
    });
    children.push(api, web, gatedApi);

    const webHome = await fetchWithRetry(`http://127.0.0.1:${webPort}/`);
    const webHomeText = await webHome.text();
    checks.push({
      name: "web-home",
      ok:
        webHome.status === 200 &&
        webHome.headers.get("content-type")?.includes("text/html") === true &&
        webHomeText.includes("现场检查调度系统") &&
        webHomeText.includes("/_next/static/"),
      detail: `${webHome.status} ${webHome.headers.get("content-type") ?? ""}`
    });

    const exportResponse = await fetchWithRetry(`http://127.0.0.1:${webPort}/api/export`);
    const exportBytes = await exportResponse.arrayBuffer();
    checks.push({
      name: "web-export",
      ok:
        exportResponse.status === 200 &&
        exportResponse.headers.get("content-type")?.includes("spreadsheetml.sheet") === true &&
        exportBytes.byteLength > 1_000,
      detail: `${exportResponse.status} ${exportResponse.headers.get("content-type") ?? ""} ${exportBytes.byteLength} bytes`
    });

    // 能源豁免补录表走同一条 /api/export，靠 kind 区分。这里连内容一起验：
    // 只回 200 说明不了什么，工作簿里必须真有「能源豁免补录」和「填表说明」两张表，
    // 而且 ASCII 兜底文件名要和排期报告区分开，否则老客户端下载下来分不清。
    const energyExportResponse = await fetchWithRetry(`http://127.0.0.1:${webPort}/api/export?kind=energy-exemption&scope=all`);
    const energyExportBytes = new Uint8Array(await energyExportResponse.arrayBuffer());
    const energySheets = energyExportResponse.ok ? await readWorkbookSheets(energyExportBytes) : {};
    const energyRows = energySheets["能源豁免补录"] ?? [];
    const disposition = energyExportResponse.headers.get("content-disposition") ?? "";
    checks.push({
      name: "web-export-energy-exemption",
      ok:
        energyExportResponse.status === 200 &&
        disposition.includes("energy-exemption-form.xlsx") &&
        Boolean(energySheets["填表说明"]) &&
        energyRows.length > 0 &&
        energyRows.every((row) => typeof row["还差什么"] === "string" && String(row["还差什么"]).length > 0),
      detail: `${energyExportResponse.status} ${energyExportBytes.byteLength} bytes, 补录 ${energyRows.length} 行, 说明表=${Boolean(energySheets["填表说明"])}`
    });

    // 排期导出：只验 200 说明不了什么，要验两个工作表都在、列是业务口径、
    // 且「检查排期表」确实按负责人排好序（下发给检查人的表，排序就是它的用处）。
    const scheduleExport = await fetchWithRetry(`http://127.0.0.1:${webPort}/api/export?kind=schedule`);
    const scheduleBytes = new Uint8Array(await scheduleExport.arrayBuffer());
    const scheduleSheets = scheduleExport.ok ? await readWorkbookSheets(scheduleBytes) : {};
    const scheduleRows = scheduleSheets["检查排期表"] ?? [];
    const basisRows = scheduleSheets["排期依据表"] ?? [];
    const owners = scheduleRows.map((row) => String(row["负责人"] ?? ""));
    const sortedByOwner = [...owners].sort((a, b) => a.localeCompare(b, "zh-CN"));
    const scheduleColumns = Object.keys(scheduleRows[0] ?? {});
    checks.push({
      name: "web-export-schedule",
      ok:
        scheduleExport.status === 200 &&
        scheduleRows.length > 0 &&
        basisRows.length > 0 &&
        basisRows.length < scheduleRows.length &&
        owners.join("|") === sortedByOwner.join("|") &&
        !scheduleColumns.includes("时间依据") &&
        !scheduleColumns.includes("待人工处理") &&
        scheduleColumns.includes("状态"),
      detail: `${scheduleExport.status} ${scheduleBytes.byteLength} bytes, 排期 ${scheduleRows.length} 行/${scheduleColumns.length} 列, 依据 ${basisRows.length} 行, 按负责人有序=${owners.join("|") === sortedByOwner.join("|")}`
    });

    // 法定节假日：手工录入的日历必须落进工作区快照。日历原本是 scheduler 里
    // 一个模块级内存 Map，不进快照的话重启即丢——而且不报错，只会把现场检查
    // 排进真实假期。这里连快照一起验，只验接口 200 说明不了问题。
    const holidayYear = 2039;
    const saveHoliday = await fetchWithRetry(`http://127.0.0.1:${webPort}/api/backend/holiday-calendars/${holidayYear}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ holidays: `${holidayYear}-01-01\n${holidayYear}-01-02`, makeUpWorkdays: `${holidayYear}-01-04` })
    });
    const savedHoliday = saveHoliday.ok ? (await saveHoliday.json()) as { holidayCount: number; makeUpCount: number } : null;
    const badYear = await fetchWithRetry(`http://127.0.0.1:${webPort}/api/backend/holiday-calendars/${holidayYear}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ holidays: "2001-01-01" })
    });
    const snapshotAfter = await fetchWithRetry(`http://127.0.0.1:${webPort}/api/backend/admin/workspace-snapshot`, { headers: { "x-workspace-admin-token": adminToken } });
    const snapshotJson = snapshotAfter.ok ? (await snapshotAfter.json()) as { holidayCalendars?: Array<{ year: number; holidays: string[] }> } : {};
    const persisted = (snapshotJson.holidayCalendars ?? []).find((item) => item.year === holidayYear);
    await fetchWithRetry(`http://127.0.0.1:${webPort}/api/backend/holiday-calendars/${holidayYear}/remove`, { method: "POST" });
    checks.push({
      name: "web-holiday-calendar",
      ok:
        saveHoliday.status === 200 &&
        savedHoliday?.holidayCount === 2 &&
        savedHoliday?.makeUpCount === 1 &&
        badYear.status === 400 &&
        persisted?.holidays.length === 2,
      detail: `保存=${saveHoliday.status} 节假日${savedHoliday?.holidayCount ?? "?"}天/补班${savedHoliday?.makeUpCount ?? "?"}天, 错年份拒绝=${badYear.status}, 进快照=${Boolean(persisted)}`
    });

    // 人工确认「安排检查」：业务只需回答查不查，日期由系统落位。
    // 这里连三件事一起验：任务真的拿到日期、待人工减一、**硬冲突没涨**。
    // 最后一条是底线——确认完反而多出一个阻断，等于把问题从一处挪到另一处。
    const beforeArrange = (await (await fetchWithRetry(`http://127.0.0.1:${webPort}/api/backend/workspace`)).json()) as {
      publishCandidateRun?: { id: string; tasks: Array<{ id: string; status: string; scheduledDate: string | null }>; audit: { pendingManual: number; hardConflicts: number } };
      currentRun: { id: string; tasks: Array<{ id: string; status: string; scheduledDate: string | null }>; audit: { pendingManual: number; hardConflicts: number } };
    };
    const arrangeRun = beforeArrange.publishCandidateRun ?? beforeArrange.currentRun;
    const pendingTask = arrangeRun.tasks.find((task) => task.status === "manual_needed");
    const arrangeResponse = pendingTask
      ? await fetchWithRetry(`http://127.0.0.1:${webPort}/api/backend/runs/${arrangeRun.id}/tasks/${pendingTask.id}/override`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ field: "manualDisposition", value: "arrange", reason: "运行验证：确认安排检查" })
        })
      : null;
    const arranged = arrangeResponse?.ok
      ? ((await arrangeResponse.json()) as { tasks: Array<{ id: string; status: string; scheduledDate: string | null }>; audit: { pendingManual: number; hardConflicts: number } })
      : null;
    const arrangedTask = arranged?.tasks.find((task) => task.id === pendingTask?.id);
    checks.push({
      name: "web-manual-arrange",
      ok:
        Boolean(pendingTask) &&
        arrangeResponse?.status === 200 &&
        Boolean(arrangedTask?.scheduledDate) &&
        arrangedTask?.status === "pending" &&
        arranged?.audit.pendingManual === arrangeRun.audit.pendingManual - 1 &&
        (arranged?.audit.hardConflicts ?? 0) <= arrangeRun.audit.hardConflicts,
      detail: `${arrangeResponse?.status ?? "skip"} 落位=${arrangedTask?.scheduledDate ?? "无"}, 待人工 ${arrangeRun.audit.pendingManual}->${arranged?.audit.pendingManual ?? "?"}, 硬冲突 ${arrangeRun.audit.hardConflicts}->${arranged?.audit.hardConflicts ?? "?"}`
    });

    // 时间冲突：造一个 H-2（把非现场挪到与本项目现场同一天），再用「系统重排」消掉。
    // 光验接口 200 没意义，要验冲突数字真的从 0 涨上去、又真的被重排消回 0。
    const conflictBase = arranged ?? arrangeRun;
    const onsiteTask = conflictBase.tasks.find((task) => (task as { checkType?: string }).checkType === "onsite" && task.scheduledDate);
    const offsiteTask = onsiteTask
      ? conflictBase.tasks.find(
          (task) =>
            (task as { checkType?: string; projectId?: string }).checkType === "offsite" &&
            (task as { projectId?: string }).projectId === (onsiteTask as { projectId?: string }).projectId &&
            task.scheduledDate
        )
      : undefined;
    const makeConflict = offsiteTask
      ? await fetchWithRetry(`http://127.0.0.1:${webPort}/api/backend/runs/${arrangeRun.id}/tasks/${offsiteTask.id}/override`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ field: "scheduledDate", value: onsiteTask!.scheduledDate, reason: "运行验证：制造时间冲突" })
        })
      : null;
    const conflicted = makeConflict?.ok ? ((await makeConflict.json()) as { audit: { hardConflicts: number } }) : null;
    const fixConflict = conflicted
      ? await fetchWithRetry(`http://127.0.0.1:${webPort}/api/backend/runs/${arrangeRun.id}/tasks/${offsiteTask!.id}/reschedule`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason: "运行验证：系统重排" })
        })
      : null;
    const fixed = fixConflict?.ok ? ((await fixConflict.json()) as { hardConflicts: number; scheduledDate: string | null }) : null;
    checks.push({
      name: "web-conflict-reschedule",
      ok:
        Boolean(offsiteTask) &&
        (conflicted?.audit.hardConflicts ?? 0) > 0 &&
        fixConflict?.status === 200 &&
        fixed?.hardConflicts === 0 &&
        Boolean(fixed?.scheduledDate),
      detail: `造冲突=${makeConflict?.status ?? "skip"} 硬冲突->${conflicted?.audit.hardConflicts ?? "?"}, 重排=${fixConflict?.status ?? "skip"} 硬冲突->${fixed?.hardConflicts ?? "?"} 新周次=${fixed?.scheduledDate ?? "无"}`
    });

    const apiWorkspace = await fetchWithRetry(`http://127.0.0.1:${apiPort}/workspace`);
    const workspace = (await apiWorkspace.json()) as {
      projects: Array<{ id: string }>;
      people: unknown[];
      currentRun: {
        id: string;
        tasks: Array<{ id: string; status: string; scheduledDate: string | null; assigneeId: string | null; projectId: string }>;
        decisionLogs: Array<{ projectId: string; step: string; result: string; ruleHit: string | null }>;
        audit: { hardConflicts: number; ruleGap: number; pendingManual: number; manualOverrides: number; publishable: boolean };
      };
      planningYear: { projectBatch: { dataRows: number }; canGenerateSandbox: boolean; canGenerateOfficial: boolean };
      tagLibrary: Array<{ id: string; code: string; name: string }>;
      tagCoverageSummary: {
        projectTagCoverageRate: number;
        personRelationshipCoverageRate: number;
        relationPairs: Array<{ type: string; status: string; objectId: string }>;
        outputTags: Array<{ code: string; count: number }>;
        missingFields: Array<{ id: string; scope: string; severity: string }>;
      };
      ruleDrafts: Array<{ technicalRuleId: string; suggestionMeta?: { reviewStatus: string } }>;
    };
    checks.push({
      name: "api-workspace",
      ok:
        apiWorkspace.status === 200 &&
        workspace.projects.length > 0 &&
        workspace.people.length > 0 &&
        workspace.currentRun.tasks.length > 0 &&
        workspace.planningYear.projectBatch.dataRows === workspace.projects.length &&
        typeof workspace.planningYear.canGenerateSandbox === "boolean" &&
        typeof workspace.planningYear.canGenerateOfficial === "boolean",
      detail: `${workspace.projects.length} projects, ${workspace.people.length} people, ${workspace.currentRun.tasks.length} tasks, planningRows=${workspace.planningYear.projectBatch.dataRows}, sandbox=${workspace.planningYear.canGenerateSandbox}, official=${workspace.planningYear.canGenerateOfficial}, publishable=${workspace.currentRun.audit.publishable}`
    });

    checks.push({
      name: "api-tag-coverage-summary",
      ok:
        workspace.tagCoverageSummary.projectTagCoverageRate > 0 &&
        workspace.tagCoverageSummary.personRelationshipCoverageRate > 0 &&
        workspace.tagCoverageSummary.relationPairs.some((pair) => pair.type === "group") &&
        workspace.tagCoverageSummary.relationPairs.some((pair) => pair.type === "maintainer" && pair.status === "matched") &&
        workspace.tagCoverageSummary.outputTags.some((tag) => tag.code === "schedule.publish_blocked" && tag.count > 0),
      detail: `projectCoverage=${workspace.tagCoverageSummary.projectTagCoverageRate}%, personRelations=${workspace.tagCoverageSummary.personRelationshipCoverageRate}%, relationPairs=${workspace.tagCoverageSummary.relationPairs.length}`
    });

    const readinessResponse = await fetchWithRetry(`http://127.0.0.1:${apiPort}/planning-years/2026/readiness`);
    const readiness = (await readinessResponse.json()) as Array<{ key: string; passed: boolean }>;
    checks.push({
      name: "api-readiness",
      ok:
        readinessResponse.status === 200 &&
        readiness.some((gate) => gate.key === "projects") &&
        readiness.some((gate) => gate.key === "people") &&
        readiness.some((gate) => gate.key === "rules") &&
        readiness.some((gate) => gate.key === "rules" && gate.passed === (workspace.currentRun.audit.ruleGap === 0)),
      detail: readiness.map((gate) => `${gate.key}:${gate.passed ? "pass" : "block"}`).join(", ")
    });

    const projectTagsResponse = await fetchWithRetry(`http://127.0.0.1:${apiPort}/tags?scope=project`);
    const projectTags = (await projectTagsResponse.json()) as Array<{ id: string; code: string; name: string }>;
    const collabATag = projectTags.find((tag) => tag.code === "customer.collab_a");
    assert(collabATag, "customer.collab_a tag missing");
    const editableProjectId = workspace.projects[0]?.id;
    assert(editableProjectId, "editable project missing");
    const editProjectResponse = await fetchWithRetry(`http://127.0.0.1:${apiPort}/projects/${editableProjectId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tagIds: [collabATag.id] })
    });
    const editedProject = (await editProjectResponse.json()) as { customerType: string; tagIds: string[] };
    checks.push({
      name: "api-project-edit-tags",
      ok:
        projectTagsResponse.status === 200 &&
        projectTags.length > 10 &&
        editProjectResponse.status === 200 &&
        editedProject.customerType === "collab_a" &&
        editedProject.tagIds.includes(collabATag.id),
      detail: `${projectTags.length} project tags, ${editableProjectId} customerType=${editedProject.customerType}`
    });

    await fetchWithRetry(`http://127.0.0.1:${apiPort}/planning-years/2026/projects/freeze`, { method: "POST" });

    const personTagsResponse = await fetchWithRetry(`http://127.0.0.1:${apiPort}/tags?scope=person`);
    const personTags = (await personTagsResponse.json()) as Array<{ id: string; code: string; name: string }>;
    const directTag = personTags.find((tag) => tag.code === "person.specialist.direct_lease");
    assert(directTag, "person.specialist.direct_lease tag missing");
    const peopleWorkspace = await (await fetchWithRetry(`http://127.0.0.1:${apiPort}/workspace`)).json() as { people: Array<{ id: string; name: string }> };
    const targetPersonId = peopleWorkspace.people.find((person) => person.name === "徐珺")?.id ?? peopleWorkspace.people[0]?.id;
    assert(targetPersonId, "editable person missing");
    const editPersonResponse = await fetchWithRetry(`http://127.0.0.1:${apiPort}/people/${targetPersonId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tagIds: [directTag.id] })
    });
    const editedPerson = (await editPersonResponse.json()) as { specialTags: string[]; tagIds: string[] };
    const afterPeopleEdit = await (await fetchWithRetry(`http://127.0.0.1:${apiPort}/planning-years/2026/readiness`)).json() as Array<{ key: string; passed: boolean; status: string }>;
    checks.push({
      name: "api-person-edit-tags",
      ok:
        personTagsResponse.status === 200 &&
        editPersonResponse.status === 200 &&
        editedPerson.specialTags.includes("直租专员") &&
        editedPerson.tagIds.includes(directTag.id) &&
        afterPeopleEdit.some((gate) => gate.key === "people" && !gate.passed && gate.status === "needs_attention"),
      detail: `${personTags.length} person tags, ${targetPersonId} specialTags=${editedPerson.specialTags.join("/")}`
    });

    await fetchWithRetry(`http://127.0.0.1:${apiPort}/planning-years/2026/people/versions/confirm`, { method: "POST" });

    const businessRulesResponse = await fetchWithRetry(`http://127.0.0.1:${apiPort}/rules/business-ordering`);
    const businessRules = (await businessRulesResponse.json()) as Array<{ title: string; items: Array<{ technicalRuleId: string; businessTitle: string; tagRefs: string[] }> }>;
    checks.push({
      name: "api-business-rules",
      ok:
        businessRulesResponse.status === 200 &&
        businessRules.length >= 6 &&
        businessRules.some((group) => group.items.some((item) => item.technicalRuleId === "R10" && item.businessTitle.includes("外部/协同B") && item.tagRefs.length > 0)),
      detail: `${businessRules.length} business-order groups`
    });

    const ruleSystemMapResponse = await fetchWithRetry(`http://127.0.0.1:${apiPort}/rules/system-map`);
    const ruleSystemMap = (await ruleSystemMapResponse.json()) as {
      steps: Array<{ id: string; currentStateTitle: string; judgmentBasisTitle: string; decisionResultTitle: string }>;
      pendingDecisions: Array<{ technicalRuleId: string; publishImpact: string; affectedProjectCount: number }>;
    };
    checks.push({
      name: "api-rule-system-map",
      ok:
        ruleSystemMapResponse.status === 200 &&
        ruleSystemMap.steps.length === 5 &&
        ruleSystemMap.steps.every((step) => step.currentStateTitle === "当前状况" && step.judgmentBasisTitle === "判断依据" && step.decisionResultTitle === "判断结果") &&
        ruleSystemMap.pendingDecisions.some((decision) => decision.technicalRuleId?.startsWith("P") && decision.publishImpact === "blocks_publish"),
      detail: `${ruleSystemMap.steps.length} flow steps, ${ruleSystemMap.pendingDecisions.length} pending decisions`
    });

    const tagTaxonomyResponse = await fetchWithRetry(`http://127.0.0.1:${apiPort}/tags/taxonomy`);
    const tagTaxonomy = (await tagTaxonomyResponse.json()) as Array<{ id: string; children: Array<{ title: string; impact: { ruleCount: number; schedulerSteps: string[] } }> }>;
    checks.push({
      name: "api-tag-taxonomy",
      ok:
        tagTaxonomyResponse.status === 200 &&
        tagTaxonomy.some((node) => node.id === "taxonomy-project" && node.children.some((child) => child.title === "客户类型" && child.impact.ruleCount > 0)) &&
        tagTaxonomy.some((node) => node.id === "taxonomy-person" && node.children.some((child) => child.title === "专项能力" && child.impact.schedulerSteps.includes("人员安排"))),
      detail: `${tagTaxonomy.length} taxonomy roots`
    });

    const evidenceResponse = await fetchWithRetry(`http://127.0.0.1:${apiPort}/rules/evidence-library`);
    const evidence = (await evidenceResponse.json()) as Array<{ sourceParagraph: string; policyCitation: { citationLabel: string } }>;
    checks.push({
      name: "api-policy-citations",
      ok:
        evidenceResponse.status === 200 &&
        evidence.length > 0 &&
        evidence.every((entry) => !entry.sourceParagraph.includes("段落") && entry.policyCitation.citationLabel),
      detail: `${evidence.length} citations, first=${evidence[0]?.policyCitation.citationLabel ?? "missing"}`
    });

    const policyTreeResponse = await fetchWithRetry(`http://127.0.0.1:${apiPort}/rules/policy-tree`);
    const policyTree = (await policyTreeResponse.json()) as {
      articleNo: string;
      axes: Array<{ checkType: string; nodes: Array<{ ruleIds: string[]; children?: unknown[] }> }>;
    };
    const onsiteAxis = policyTree.axes.find((axis) => axis.checkType === "onsite");
    checks.push({
      name: "api-policy-clause-tree",
      ok:
        policyTreeResponse.status === 200 &&
        policyTree.articleNo === "第十三条" &&
        policyTree.axes.length === 2 &&
        // 现场轴必须是分层的：不良/非不良二分，行业专项挂在非不良的外部分支下
        Boolean(onsiteAxis?.nodes.some((node) => Array.isArray(node.children) && node.children.length > 0)),
      detail: `${policyTree.articleNo}, ${policyTree.axes.length} 轴, 现场顶层 ${onsiteAxis?.nodes.length ?? 0} 节点`
    });

    const availabilityResponse = await fetchWithRetry(`http://127.0.0.1:${apiPort}/rules/availability`);
    const availability = (await availabilityResponse.json()) as {
      checkedRules: number;
      activeRules: number;
      unusableRules: Array<{ ruleId: string; status: string; missingFields: string[]; constantFields: string[]; message: string }>;
      unmatchedRules: Array<{ ruleId: string; status: string }>;
      fieldCoverage: Array<{ field: string; rate: number; distinctValues: number }>;
    };
    checks.push({
      name: "api-rule-availability",
      ok:
        availabilityResponse.status === 200 &&
        availability.checkedRules > 0 &&
        availability.activeRules > 0 &&
        availability.fieldCoverage.length > 0 &&
        // 不可用的规则必须说明是「字段全空」还是「字段无区分度」，且给出具体字段
        availability.unusableRules.every(
          (rule) =>
            (rule.status === "missing_fields" && rule.missingFields.length > 0) ||
            (rule.status === "constant_fields" && rule.constantFields.length > 0)
        ) &&
        availability.unusableRules.every((rule) => rule.message.length > 0) &&
        availability.unmatchedRules.every((rule) => rule.status === "no_match"),
      detail: `${availability.activeRules}/${availability.checkedRules} 可用, ${availability.unusableRules.length} 不可用(${availability.unusableRules.map((rule) => rule.ruleId).join("/") || "无"}), ${availability.unmatchedRules.length} 本期未命中`
    });

    const suggestionResponse = await fetchWithRetry(`http://127.0.0.1:${apiPort}/rules/suggestions/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope: "current_run", apply: true })
    });
    const suggestionBatch = (await suggestionResponse.json()) as {
      summary: { generatedDrafts: number; manualSuggestions: number; skipped: number };
      ruleSuggestions: Array<{ technicalRuleId: string; status: string; confidence: number }>;
      manualSuggestions: Array<{ taskId: string; missingItems: string[] }>;
    };
    const afterSuggestionWorkspace = (await (await fetchWithRetry(`http://127.0.0.1:${apiPort}/workspace`)).json()) as typeof workspace;
    // The current ruleset has no submittable rule gap: P5 is a project data gap,
    // so the generator produces manual suggestions only and zero rule drafts.
    checks.push({
      name: "api-rule-suggestions",
      ok:
        suggestionResponse.status === 200 &&
        suggestionBatch.summary.generatedDrafts === 0 &&
        suggestionBatch.summary.skipped === 0 &&
        suggestionBatch.summary.manualSuggestions >= 1 &&
        suggestionBatch.manualSuggestions.every((item) => item.taskId && item.missingItems.length > 0) &&
        suggestionBatch.manualSuggestions.length === afterSuggestionWorkspace.currentRun.audit.pendingManual &&
        afterSuggestionWorkspace.currentRun.audit.pendingManual === workspace.currentRun.audit.pendingManual,
      detail: `drafts=${suggestionBatch.summary.generatedDrafts}, manualSuggestions=${suggestionBatch.summary.manualSuggestions}, skipped=${suggestionBatch.summary.skipped}`
    });

    // P5 is the only rule whose `then` carries a gap, so it is the only rule a
    // decision draft can actually rewrite (see applyRuleDecisionDrafts).
    const gapRuleId = "P5";
    const draftResponse = await fetchWithRetry(`http://127.0.0.1:${apiPort}/rules/pending-decisions/pending-${gapRuleId}/draft`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        onsite: { count: 1, period: "year" },
        offsite: { count: 0, period: "year" },
        businessNote: "运行验证：集团存量数据待补齐期间，暂按每年一次现场检查试算。",
        confirmerNote: "runtime verifier"
      })
    });
    const draft = (await draftResponse.json()) as { technicalRuleId: string; status: string; onsite: { count?: number }; offsite: { count?: number } };
    const whatIfResponse = await fetchWithRetry(`http://127.0.0.1:${apiPort}/rules/pending-decisions/pending-${gapRuleId}/what-if`, { method: "POST" });
    const whatIf = (await whatIfResponse.json()) as { runId: string; before: { ruleGap: number }; after: { ruleGap: number }; delta: { ruleGap: number } };
    checks.push({
      name: "api-rule-draft-and-simulation",
      ok:
        draftResponse.status === 200 &&
        [200, 201].includes(whatIfResponse.status) &&
        draft.technicalRuleId === gapRuleId &&
        draft.onsite.count === 1 &&
        whatIf.before.ruleGap > 0 &&
        whatIf.after.ruleGap < whatIf.before.ruleGap,
      detail: `${gapRuleId} draft ${draft.status}, whatIf=${whatIf.runId}, ruleGap ${whatIf.before.ruleGap}->${whatIf.after.ruleGap}`
    });

    // P5 is a project data gap, not a rule-coverage gap: the service must refuse
    // to publish it as a supplementary rule and send the operator to project input.
    const submitResponse = await fetchWithRetry(`http://127.0.0.1:${apiPort}/rules/pending-decisions/pending-${gapRuleId}/submit`, { method: "POST" });
    // NestJS wraps the reason in `message`; the Next route handler puts it in `error`.
    const submitBody = (await submitResponse.json()) as { error?: string; message?: string | string[] };
    const submitReason = [submitBody.message, submitBody.error]
      .flat()
      .filter((part): part is string => typeof part === "string")
      .join("；");
    checks.push({
      name: "api-rule-submit-rejects-data-gap",
      ok: submitResponse.status === 400 && submitReason.includes("项目基础数据缺口"),
      detail: `${submitResponse.status} ${submitReason || "(no error message)"}`
    });

    const manualTask = afterSuggestionWorkspace.currentRun.tasks.find((task) => task.status === "manual_needed" || task.status === "unplaceable");
    assert(manualTask, "manual task missing for override verification");
    const overrideDateResponse = await fetchWithRetry(`http://127.0.0.1:${apiPort}/runs/${afterSuggestionWorkspace.currentRun.id}/tasks/${manualTask.id}/override`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ field: "scheduledDate", value: "2026-09-07", reason: "发布前人工确认" })
    });
    const dateOverriddenRun = (await overrideDateResponse.json()) as typeof workspace.currentRun;
    const dateOverriddenTask = dateOverriddenRun.tasks.find((task) => task.id === manualTask.id);
    const assigneeId = afterSuggestionWorkspace.people[0] && typeof afterSuggestionWorkspace.people[0] === "object" && "id" in afterSuggestionWorkspace.people[0]
      ? String((afterSuggestionWorkspace.people[0] as { id: string }).id)
      : null;
    assert(assigneeId, "person missing for assignee override verification");
    const overrideAssigneeResponse = await fetchWithRetry(`http://127.0.0.1:${apiPort}/runs/${afterSuggestionWorkspace.currentRun.id}/tasks/${manualTask.id}/override`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ field: "assigneeId", value: assigneeId, reason: "发布前人工确认" })
    });
    const assigneeOverriddenRun = (await overrideAssigneeResponse.json()) as typeof workspace.currentRun;
    const assigneeOverriddenTask = assigneeOverriddenRun.tasks.find((task) => task.id === manualTask.id);
    checks.push({
      name: "api-manual-task-override",
      ok:
        overrideDateResponse.status === 200 &&
        overrideAssigneeResponse.status === 200 &&
        dateOverriddenTask?.scheduledDate === "2026-09-07" &&
        dateOverriddenTask.status === "pending" &&
        assigneeOverriddenTask?.assigneeId === assigneeId &&
        assigneeOverriddenRun.audit.manualOverrides >= afterSuggestionWorkspace.currentRun.audit.manualOverrides + 2 &&
        assigneeOverriddenRun.audit.pendingManual < afterSuggestionWorkspace.currentRun.audit.pendingManual,
      detail: `task=${manualTask.id}, pendingManual ${afterSuggestionWorkspace.currentRun.audit.pendingManual}->${assigneeOverriddenRun.audit.pendingManual}, overrides=${assigneeOverriddenRun.audit.manualOverrides}`
    });

    // Production deploys apps/web only, so the Next route handler — not the Nest
    // app — is the real API surface. Exercise it directly: task-count used to be
    // missing there and returned 404 while working fine on the Nest side.
    const webBackend = `http://127.0.0.1:${webPort}/api/backend`;
    const webWorkspace = (await (await fetchWithRetry(`${webBackend}/workspace`)).json()) as typeof workspace;
    const countableProjectId = webWorkspace.currentRun.tasks.find((task) => task.projectId)?.projectId;
    assert(countableProjectId, "project missing for web task-count verification");
    const onsiteBefore = webWorkspace.currentRun.tasks.filter(
      (task) => task.projectId === countableProjectId && task.checkType === "onsite" && task.status !== "exempted"
    ).length;
    const taskCountResponse = await fetchWithRetry(
      `${webBackend}/runs/${webWorkspace.currentRun.id}/projects/${countableProjectId}/task-count`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ checkType: "onsite", count: onsiteBefore + 1, reason: "运行验证：人工增加一次现场检查" })
      }
    );
    const taskCountRun = (await taskCountResponse.json()) as typeof workspace.currentRun;
    const onsiteAfter = Array.isArray(taskCountRun.tasks)
      ? taskCountRun.tasks.filter(
          (task) => task.projectId === countableProjectId && task.checkType === "onsite" && task.status !== "exempted"
        ).length
      : -1;
    checks.push({
      name: "web-backend-task-count",
      ok: taskCountResponse.status === 200 && onsiteAfter === onsiteBefore + 1,
      detail: `${taskCountResponse.status} ${countableProjectId} onsite ${onsiteBefore}->${onsiteAfter}`
    });

    // 批量确认走的是同一个 Next 宿主。这条路由排在 tasks/:taskId/disposition 之后，
    // 一旦被那条参数路由抢走就会把 "bulk-disposition" 当成 taskId，报「任务不存在」。
    // 同时验证逐条留痕：审计里的人工调整数要按条数增加，而不是只加一次。
    const bulkWorkspace = (await (await fetchWithRetry(`${webBackend}/workspace`)).json()) as typeof workspace;
    const bulkRun = bulkWorkspace.currentRun;
    const bulkTaskIds = bulkRun.tasks.filter((task) => task.status === "manual_needed").slice(0, 2).map((task) => task.id);
    assert(bulkTaskIds.length === 2, "manual tasks missing for bulk-disposition verification");
    const bulkResponse = await fetchWithRetry(`${webBackend}/runs/${bulkRun.id}/tasks/bulk-disposition`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taskIds: bulkTaskIds, value: "skip", reason: "运行验证：批量确认本年不安排" })
    });
    const bulkRunAfter = (await bulkResponse.json()) as typeof workspace.currentRun;
    const bulkExempted = Array.isArray(bulkRunAfter.tasks)
      ? bulkTaskIds.filter((id) => bulkRunAfter.tasks.find((task) => task.id === id)?.status === "exempted").length
      : -1;
    checks.push({
      name: "web-backend-bulk-disposition",
      ok:
        bulkResponse.status === 200 &&
        bulkExempted === bulkTaskIds.length &&
        bulkRunAfter.audit.manualOverrides === bulkRun.audit.manualOverrides + bulkTaskIds.length &&
        bulkRunAfter.audit.pendingManual === bulkRun.audit.pendingManual - bulkTaskIds.length,
      detail: `${bulkResponse.status} 批量 ${bulkTaskIds.length} 项, 已置为不安排 ${bulkExempted}, 待人工 ${bulkRun.audit.pendingManual}->${bulkRunAfter.audit.pendingManual}, 留痕 ${bulkRun.audit.manualOverrides}->${bulkRunAfter.audit.manualOverrides}`
    });

    const ruleGapProjectId =
      workspace.currentRun.decisionLogs.find((log) => log.step === "frequency" && log.result === "block" && log.ruleHit === gapRuleId)?.projectId ??
      workspace.currentRun.decisionLogs.find((log) => log.step === "frequency" && log.result === "block" && log.ruleHit?.startsWith("P"))?.projectId;
    assert(ruleGapProjectId, "rule-gap project missing for decision-chain verification");
    const afterRuleSubmitWorkspace = (await (await fetchWithRetry(`http://127.0.0.1:${apiPort}/workspace`)).json()) as typeof workspace & {
      publishCandidateRun?: typeof workspace.currentRun;
    };
    const decisionRun = afterRuleSubmitWorkspace.publishCandidateRun ?? afterRuleSubmitWorkspace.currentRun;
    const decisionChainResponse = await fetchWithRetry(`http://127.0.0.1:${apiPort}/runs/${decisionRun.id}/projects/${ruleGapProjectId}/decision-chain`);
    const decisionChainPayload = await decisionChainResponse.json();
    const decisionChain = (Array.isArray(decisionChainPayload) ? decisionChainPayload : []) as Array<{
      businessStepTitle: string;
      businessQuestion: string;
      businessAnswer: string;
      impact: string;
      trace: { technicalRuleId: string | null; rawLog: { id: string; tagSnapshot?: unknown } };
    }>;
    const frequencyExplanation = decisionChain.find(
      (item) => item.trace.technicalRuleId === gapRuleId || item.businessStepTitle === "现场检查频次"
    );
    // A rule-gap project never reaches time placement, so its chain legitimately
    // stops early. What must hold is that it explains where it was blocked, in
    // business language, without leaking the technical rule id.
    checks.push({
      name: "api-decision-chain-blocked",
      ok:
        decisionChainResponse.status === 200 &&
        decisionChain.length >= 3 &&
        decisionChain.some((item) => item.trace.rawLog.tagSnapshot) &&
        decisionChain.every((item) => item.businessQuestion && item.businessAnswer && item.trace.rawLog.id) &&
        Boolean(frequencyExplanation) &&
        frequencyExplanation!.impact === "blocks_publish" &&
        !frequencyExplanation!.businessStepTitle.includes(gapRuleId) &&
        !frequencyExplanation!.businessAnswer.includes(gapRuleId) &&
        !decisionChain.some((item) => item.businessStepTitle === "时间安排"),
      detail: `${ruleGapProjectId}: ${decisionChain.length} explanations, frequency=${frequencyExplanation?.businessAnswer.slice(0, 24) ?? "missing"}`
    });

    // A scheduled project must expose the full five-step chain including time placement.
    const scheduledProjectId = decisionRun.tasks.find((task) => task.scheduledDate && task.assigneeId)?.projectId;
    assert(scheduledProjectId, "scheduled project missing for decision-chain verification");
    const scheduledChainResponse = await fetchWithRetry(`http://127.0.0.1:${apiPort}/runs/${decisionRun.id}/projects/${scheduledProjectId}/decision-chain`);
    const scheduledChainPayload = await scheduledChainResponse.json();
    const scheduledChain = (Array.isArray(scheduledChainPayload) ? scheduledChainPayload : []) as typeof decisionChain;
    checks.push({
      name: "api-decision-chain-scheduled",
      ok:
        scheduledChainResponse.status === 200 &&
        scheduledChain.length >= 5 &&
        scheduledChain.every((item) => item.businessQuestion && item.businessAnswer && item.trace.rawLog.id) &&
        scheduledChain.some((item) => item.businessStepTitle === "是否纳入检查计划") &&
        scheduledChain.some((item) => item.businessStepTitle === "现场检查频次") &&
        scheduledChain.some((item) => item.businessStepTitle === "非现场检查频次") &&
        scheduledChain.some((item) => item.businessStepTitle === "人员安排") &&
        scheduledChain.some((item) => item.businessStepTitle === "时间安排"),
      detail: `${scheduledProjectId}: ${scheduledChain.length} explanations, steps=${[...new Set(scheduledChain.map((item) => item.businessStepTitle))].join("/")}`
    });

    // 开启鉴权后：业务接口无凭据必须 401，带令牌必须 200；/health 是唯一免鉴权路由。
    const gatedBase = `http://127.0.0.1:${gatedApiPort}`;
    const deniedWorkspace = await fetchWithRetry(`${gatedBase}/workspace`);
    const allowedWorkspace = await fetchWithRetry(`${gatedBase}/workspace`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    const publicHealth = await fetchWithRetry(`${gatedBase}/health`);
    checks.push({
      name: "api-access-token-gate",
      ok: deniedWorkspace.status === 401 && allowedWorkspace.status === 200 && publicHealth.status === 200,
      detail: `/workspace 无令牌=${deniedWorkspace.status}, Bearer=${allowedWorkspace.status}, /health 无令牌=${publicHealth.status}`
    });

    // ── 主链路 E2E ──────────────────────────────────────────────────────
    // 按操作手册主线跑完整用户故事，作为阶段二/三重构的安全网。
    // 复用本脚本已有的 api+web 进程，不额外引入浏览器依赖。
    const storyApi = (path: string, init?: RequestInit) =>
      fetchWithRetry(`http://127.0.0.1:${webPort}/api/backend${path}`, init);
    const storyJson = async <T>(path: string, init?: RequestInit) =>
      (await (await storyApi(path, init)).json()) as T;
    const post = (path: string, body?: unknown) =>
      storyApi(path, {
        method: "POST",
        ...(body === undefined
          ? {}
          : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      });

    const storySteps: string[] = [];

    // ① 闸门未通过时必须拒绝生成正式排期
    const blockedGenerate = await post("/planning-years/2026/runs/generate", { runType: "official" });
    storySteps.push(`gate-blocks=${blockedGenerate.status === 400}`);

    // ② 补齐阻断字段
    const storyWorkspace = await storyJson<typeof workspace>("/workspace");
    const gapProject = storyWorkspace.projects.find(
      (project: { partyType?: string; memberCount?: number | null }) =>
        project.partyType === "group" && project.memberCount === null
    ) as { id: string } | undefined;
    if (gapProject) {
      await storyApi(`/projects/${gapProject.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "x-operator": encodeURIComponent("运行验证员") },
        body: JSON.stringify({ memberCount: 4 })
      });
    }

    // ③④ 冻结项目池、确认人员版本
    await post("/planning-years/2026/projects/freeze");
    await post("/planning-years/2026/people/versions/confirm");

    // ⑤ 四道闸门应全部通过
    const gates = await storyJson<Array<{ key: string; passed: boolean }>>("/planning-years/2026/readiness");
    const allGatesPassed = gates.length >= 4 && gates.every((gate) => gate.passed);
    storySteps.push(`gates=${gates.map((gate) => gate.key).join("/")}`);

    // ⑥ 生成正式排期
    const officialRun = await storyJson<{ id: string; runType: string; audit: { publishable: boolean } }>(
      "/planning-years/2026/runs/generate",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-operator": encodeURIComponent("运行验证员") },
        body: JSON.stringify({ runType: "official" })
      }
    );

    // ⑦ 五步业务依据可读
    const chainProjectId = storyWorkspace.currentRun.decisionLogs.find(
      (log) => log.step === "time" && log.result !== "block"
    )?.projectId;
    const storyChain = chainProjectId
      ? await storyJson<Array<{ businessAnswer: string }>>(
          `/runs/${officialRun.id}/projects/${chainProjectId}/decision-chain`
        )
      : [];

    // ⑧ 处置一条待人工
    const fullRun = await storyJson<{ tasks: Array<{ id: string; status: string }> }>(`/runs/${officialRun.id}`);
    const storyManual = fullRun.tasks.find((task) => task.status === "manual_needed");
    if (storyManual) {
      await storyApi(`/runs/${officialRun.id}/tasks/${storyManual.id}/override`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-operator": encodeURIComponent("运行验证员") },
        body: JSON.stringify({ field: "manualDisposition", value: "skip", reason: "运行验证：本年不安排" })
      });
    }

    // ⑨ 生成正式排期即发布——这一步在 ⑥ 就完成了，这里只复核状态与审核人。
    //
    // 原先这里另调 /runs/:id/publish。那条路径界面从来没有调用过（顶栏「可正式发布」
    // 是个没有 onClick 的按钮），于是这道闸门一直在验一条用户做不到的流程，还一直绿着。
    // 现在按界面真实流程验：生成 → 处置待人工 → 归档。
    const publishedRun = await storyJson<{ status: string; reviewedBy: string; audit: { manualOverrides: number } }>(
      `/runs/${officialRun.id}`
    );

    // ⑩ A1 不变式：发布后编辑无关字段，不得替换已发布方案
    const otherProject = storyWorkspace.projects.find((project: { id: string }) => project.id !== gapProject?.id) as
      | { id: string }
      | undefined;
    if (otherProject) {
      await storyApi(`/projects/${otherProject.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dept: "资产管理部" })
      });
    }
    const afterEdit = await storyJson<{
      currentRun: { id: string; status: string; audit: { manualOverrides: number } };
      publishedDivergence: { publishedRunId: string } | null;
    }>("/workspace");

    // ⑪ 导出仍产出真实 xlsx
    const storyExport = await fetchWithRetry(`http://127.0.0.1:${webPort}/api/export?runId=${officialRun.id}`);
    const storyExportBytes = (await storyExport.arrayBuffer()).byteLength;

    // ⑫ 归档
    const archived = await storyJson<{ status: string }>(`/runs/${officialRun.id}/archive`, { method: "POST" });

    checks.push({
      name: "user-story-main-path",
      ok:
        blockedGenerate.status === 400 &&
        allGatesPassed &&
        officialRun.runType === "official" &&
        storyChain.length >= 5 &&
        storyChain.every((item) => Boolean(item.businessAnswer)) &&
        publishedRun.status === "published" &&
        publishedRun.reviewedBy === "运行验证员" &&
        afterEdit.currentRun.id === officialRun.id &&
        afterEdit.currentRun.status === "published" &&
        afterEdit.currentRun.audit.manualOverrides === publishedRun.audit.manualOverrides &&
        afterEdit.publishedDivergence?.publishedRunId === officialRun.id &&
        storyExport.status === 200 &&
        storyExportBytes > 10_000 &&
        archived.status === "archived",
      detail: `${storySteps.join(", ")}, chain=${storyChain.length}, reviewedBy=${publishedRun.reviewedBy}, publishedIntact=${afterEdit.currentRun.id === officialRun.id}, export=${storyExportBytes}B, archived=${archived.status}`
    });

    // The sample workbook is business data: it is gitignored and lives outside the
    // repo, so this check is opt-in via SAMPLE_XLSX_PATH rather than a hard failure.
    const samplePath = resolveSampleWorkbook();
    if (!samplePath) {
      checks.push({
        name: "sample-import",
        ok: true,
        skipped: true,
        detail: `样表不可用，设置 SAMPLE_XLSX_PATH 后可启用（已查找 ${sampleWorkbookCandidates().length} 个候选路径）`
      });
    } else {
      const sampleProjects = await importProjectsFromXlsx(samplePath, { desensitize: true, year: 2026 });
      const sampleRun = generateRun({ year: 2026, scope: "full_year" }, sampleProjects, {
        assigneePoolMode: "sampleMaintainers",
        now: "2026-05-29T08:00:00.000Z"
      });
      checks.push({
        name: "sample-import",
        ok: sampleProjects.length === 304 && sampleRun.audit.hardConflicts === 0 && sampleRun.audit.ruleGap >= 0,
        detail: `${sampleProjects.length} data rows, hardConflicts=${sampleRun.audit.hardConflicts}, ruleGap=${sampleRun.audit.ruleGap}`
      });
    }

    for (const check of checks) {
      if (check.skipped) continue;
      assert(check.ok, `${check.name} failed: ${check.detail}`);
    }

    console.log("\nRuntime verification passed:");
    for (const check of checks) {
      console.log(`- ${check.name}${check.skipped ? " (skipped)" : ""}: ${check.detail}`);
    }
  } finally {
    await Promise.all(children.map(stopProcess));
  }
};

run().catch((error) => {
  console.error("\nRuntime verification failed:");
  console.error(error);
  process.exitCode = 1;
});
