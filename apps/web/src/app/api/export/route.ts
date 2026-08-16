import { runToWorkbook, workbookToBuffer } from "@inspection/scheduler";
import type { Project, SchedulingRun } from "@inspection/domain";
import { authorizeRoute, type RouteDefinition } from "../../../../../api/src/routes.js";
import { workspaceService } from "../backend/workspace-runtime.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * 导出不在 workspaceRoutes 表里。构造最小定义，交给 authorizeRoute 按普通业务接口判定。
 * 不设 publicRead：工作簿含客户名称、集团归属、风险分类、敞口金额。
 */
const exportRoute: RouteDefinition = {
  method: "GET",
  path: "export",
  handler: () => undefined
};

type WorkspaceExportSummary = {
  projects: Project[];
  currentRun: SchedulingRun;
  publishCandidateRun?: SchedulingRun | null;
  asset7Run?: SchedulingRun | null;
  officialRuns?: SchedulingRun[];
};

const jsonError = (message: string, status: number) =>
  Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });

const formatTimestamp = (date = new Date()) => {
  const pad = (value: number) => String(value).padStart(2, "0");
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    pad(date.getHours()),
    pad(date.getMinutes())
  ].join("");
};

const dispositionFor = (filename: string) => {
  const fallback = "inspection-schedule-report.xlsx";
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
};

const pickRun = (workspace: WorkspaceExportSummary, requestedRunId: string | null) => {
  const candidates = [workspace.publishCandidateRun, workspace.currentRun, workspace.asset7Run, ...(workspace.officialRuns ?? [])].filter(Boolean) as SchedulingRun[];
  if (!requestedRunId) return workspace.publishCandidateRun ?? workspace.currentRun;
  return candidates.find((run) => run.id === requestedRunId) ?? null;
};

export const GET = async (request: Request) => {
  const access = authorizeRoute(exportRoute, {
    authorization: request.headers.get("authorization"),
    token: request.headers.get("x-workspace-token") ?? request.headers.get("x-workspace-admin-token")
  });
  if (!access.allowed) return jsonError(access.reason, access.status);

  let workspace: WorkspaceExportSummary;
  try {
    // 与 /api/backend 共用进程内单例。原先 HTTP 回环不带令牌，开鉴权后会被挡成 401，导出再误报 503。
    workspace = workspaceService().summary();
  } catch {
    return jsonError("后台数据不可用，无法导出当前方案", 503);
  }

  const requestedRunId = new URL(request.url).searchParams.get("runId");
  const run = pickRun(workspace, requestedRunId);
  if (!run) return jsonError("当前页面方案已变化，请刷新后重新导出", 409);

  try {
    const buffer = await workbookToBuffer(runToWorkbook(run, { projects: workspace.projects }));
    const filename = `现场检查排期报告-${run.planPeriod.year}-${formatTimestamp()}.xlsx`;
    return new Response(new Uint8Array(buffer), {
      headers: {
        "Cache-Control": "no-store",
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": dispositionFor(filename)
      }
    });
  } catch {
    return jsonError("报告生成失败，请稍后重试", 500);
  }
};
