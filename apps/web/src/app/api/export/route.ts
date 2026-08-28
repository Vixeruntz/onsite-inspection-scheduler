import { energyExemptionWorkbook, runToWorkbook, scheduleToWorkbook, workbookToBuffer } from "@inspection/scheduler";
import type { Project, SchedulingRun } from "@inspection/domain";
import { type RouteDefinition } from "../../../../../api/src/routes.js";
import { authorizeRequest } from "../../request-access.js";
import { readyWorkspaceService } from "../backend/workspace-runtime.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * 导出不在 workspaceRoutes 表里。构造最小定义，交给 authorizeRequest 按普通业务接口判定。
 * 不设 publicRead：工作簿含客户名称、集团归属、风险分类、敞口金额。
 * 浏览器会话或请求头令牌二选一，避免只有 /api/backend 受保护。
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

// filename* 才是真正的中文名；filename 是给不认 RFC 5987 的老客户端看的 ASCII 兜底，
// 所以两份内容不同的工作簿必须给不同的兜底名，否则下载下来分不清哪个是哪个。
const dispositionFor = (filename: string, asciiFallback: string) =>
  `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`;

const pickRun = (workspace: WorkspaceExportSummary, requestedRunId: string | null) => {
  const candidates = [workspace.publishCandidateRun, workspace.currentRun, workspace.asset7Run, ...(workspace.officialRuns ?? [])].filter(Boolean) as SchedulingRun[];
  if (!requestedRunId) return workspace.publishCandidateRun ?? workspace.currentRun;
  return candidates.find((run) => run.id === requestedRunId) ?? null;
};

export const GET = async (request: Request) => {
  const access = authorizeRequest(request, exportRoute);
  if (!access.allowed) return jsonError(access.reason, access.status);

  let workspace: WorkspaceExportSummary;
  try {
    // 与 /api/backend 共用进程内单例。原先 HTTP 回环不带令牌，开鉴权后会被挡成 401，导出再误报 503。
    workspace = (await readyWorkspaceService()).summary();
  } catch {
    return jsonError("后台数据不可用，无法导出当前方案", 503);
  }

  const params = new URL(request.url).searchParams;

  // 能源豁免补录表走同一条路由：都是「把工作簿发给浏览器」，鉴权、错误口径、
  // 文件名编码全都一样，另开一条路由只是多一份要同步维护的东西。
  if (params.get("kind") === "energy-exemption") {
    try {
      const sheets = energyExemptionWorkbook(workspace.projects, {
        referenceYear: workspace.currentRun.planPeriod.year,
        includeSettled: params.get("scope") === "all"
      });
      const buffer = await workbookToBuffer(sheets);
      const filename = `能源豁免条件补录表-${workspace.currentRun.planPeriod.year}-${formatTimestamp()}.xlsx`;
      return new Response(new Uint8Array(buffer), {
        headers: {
          "Cache-Control": "no-store",
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": dispositionFor(filename, "energy-exemption-form.xlsx")
        }
      });
    } catch {
      return jsonError("补录表生成失败，请稍后重试", 500);
    }
  }

  const requestedRunId = params.get("runId");
  const run = pickRun(workspace, requestedRunId);
  if (!run) return jsonError("当前页面方案已变化，请刷新后重新导出", 409);

  // 排期专用导出：只有排期本身，用业务语言，不带引擎内部概念。
  // 完整报告（默认 kind）仍保留发布摘要、审计留痕等页，两者共用同一份排期列定义。
  if (params.get("kind") === "schedule") {
    try {
      const buffer = await workbookToBuffer(scheduleToWorkbook(run, workspace.projects));
      const filename = `现场检查排期表-${run.planPeriod.year}-${formatTimestamp()}.xlsx`;
      return new Response(new Uint8Array(buffer), {
        headers: {
          "Cache-Control": "no-store",
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": dispositionFor(filename, "inspection-schedule.xlsx")
        }
      });
    } catch {
      return jsonError("排期表生成失败，请稍后重试", 500);
    }
  }

  try {
    const buffer = await workbookToBuffer(runToWorkbook(run, { projects: workspace.projects }));
    const filename = `现场检查排期报告-${run.planPeriod.year}-${formatTimestamp()}.xlsx`;
    return new Response(new Uint8Array(buffer), {
      headers: {
        "Cache-Control": "no-store",
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": dispositionFor(filename, "inspection-schedule-report.xlsx")
      }
    });
  } catch {
    return jsonError("报告生成失败，请稍后重试", 500);
  }
};
