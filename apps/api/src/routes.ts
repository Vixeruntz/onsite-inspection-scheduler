import type {
  AssigneePoolMode,
  Person,
  PlanCycle,
  Project,
  RuleDecisionDraft,
  TagDefinition,
  TagScope,
  Task
} from "@inspection/domain";
import type { WorkspaceService } from "./workspace.service.js";

/**
 * Single source of truth for the workspace HTTP surface.
 *
 * The API is served by two hosts: the standalone NestJS app (`apps/api`, used in
 * development and by the runtime verifier) and a Next.js route handler
 * (`apps/web/src/app/api/backend/[...path]`, which is what production actually
 * deploys). Both used to maintain their own hand-written route list, which drifted:
 * `runs/:id/projects/:projectId/task-count` existed only on the Nest side, so the
 * "adjust inspection count" action in the schedule drawer returned 404 in production.
 *
 * Both hosts now dispatch through this table, so a route cannot exist on one and
 * not the other.
 */

export type RouteMethod = "GET" | "POST" | "PATCH";

export type UploadedFile = {
  originalname: string;
  buffer: Uint8Array;
  mimetype?: string;
  size?: number;
};

export type RouteRequest = {
  service: WorkspaceService;
  params: Record<string, string>;
  query: URLSearchParams;
  body: unknown;
  file?: UploadedFile;
};

export type RouteDefinition = {
  method: RouteMethod;
  /** Path pattern with `:name` placeholders, no leading slash. */
  path: string;
  /** Requires the WORKSPACE_ADMIN_TOKEN header. */
  adminOnly?: boolean;
  /** Consumes multipart/form-data with a `file` field. */
  multipart?: boolean;
  /**
   * Readable without an access token even when WORKSPACE_ACCESS_TOKEN is set.
   * Only the liveness probe qualifies — everything else is customer data.
   */
  publicRead?: boolean;
  handler: (request: RouteRequest) => unknown;
};

const body = <T>(request: RouteRequest) => (request.body ?? {}) as T;
const year = (request: RouteRequest) => Number(request.params.year);
const param = (request: RouteRequest, name: string) => request.params[name] ?? "";

type GenerateRunBody = {
  assigneePoolMode?: AssigneePoolMode;
  runType?: "official" | "what_if";
  planCycle?: PlanCycle;
};

type ProjectBody = Partial<Project> & { member_count?: unknown; related_party_stock_count?: unknown };

export const workspaceRoutes: RouteDefinition[] = [
  // ---- workspace ----
  // 存活探针：容器 HEALTHCHECK 会打这个地址，开启鉴权后仍需可达。
  // 它不返回任何业务数据。
  {
    method: "GET",
    path: "health",
    publicRead: true,
    handler: () => ({ status: "ok", checkedAt: new Date().toISOString() })
  },
  { method: "GET", path: "workspace", handler: (r) => r.service.summary() },
  {
    method: "GET",
    path: "admin/workspace-state",
    adminOnly: true,
    handler: (r) => r.service.workspaceStateStatus()
  },
  {
    method: "GET",
    path: "admin/workspace-snapshot",
    adminOnly: true,
    handler: (r) => r.service.workspaceSnapshot()
  },
  {
    method: "POST",
    path: "admin/workspace-snapshot/restore",
    adminOnly: true,
    handler: (r) => r.service.restoreWorkspaceSnapshot(body<ReturnType<WorkspaceService["workspaceSnapshot"]>>(r))
  },

  // ---- tags ----
  { method: "GET", path: "tags", handler: (r) => r.service.tags(r.query.get("scope") as TagScope | undefined) },
  {
    method: "GET",
    path: "tags/taxonomy",
    handler: (r) => r.service.tagTaxonomy(r.query.get("scope") as TagScope | undefined)
  },
  { method: "POST", path: "tags", handler: (r) => r.service.createTag(body<Partial<TagDefinition>>(r)) },
  {
    method: "PATCH",
    path: "tags/:id",
    handler: (r) => r.service.updateTag(param(r, "id"), body<Partial<TagDefinition>>(r))
  },

  // ---- rules ----
  { method: "GET", path: "rules/business-ordering", handler: (r) => r.service.businessOrdering() },
  { method: "GET", path: "rules/system-map", handler: (r) => r.service.ruleSystemMap() },
  { method: "GET", path: "rules/pending-decisions", handler: (r) => r.service.pendingRuleDecisions() },
  { method: "GET", path: "rules/evidence-library", handler: (r) => r.service.evidenceLibrary() },
  { method: "GET", path: "rules/availability", handler: (r) => r.service.ruleAvailability() },
  { method: "GET", path: "rules/policy-tree", handler: (r) => r.service.policyClauseTree() },
  { method: "GET", path: "rules/:id/impact", handler: (r) => r.service.ruleImpact(param(r, "id")) },
  { method: "GET", path: "rules/:id/evidence", handler: (r) => r.service.ruleEvidence(param(r, "id")) },
  {
    method: "PATCH",
    path: "rules/pending-decisions/:id/draft",
    handler: (r) => r.service.saveRuleDecisionDraft(param(r, "id"), body<Partial<RuleDecisionDraft>>(r))
  },
  {
    method: "POST",
    path: "rules/pending-decisions/:id/what-if",
    handler: (r) => r.service.simulateRuleDecision(param(r, "id"))
  },
  {
    method: "POST",
    path: "rules/pending-decisions/:id/submit",
    handler: (r) => r.service.submitRuleDecision(param(r, "id"))
  },
  {
    method: "POST",
    path: "rules/suggestions/generate",
    handler: (r) => r.service.generateRuleSuggestions(body<{ scope: "current_run"; apply: true }>(r))
  },

  // ---- 法定节假日 ----
  // 挂在 planning-years 之外：日历是跨年度的登记表，不属于某一个计划年度。
  { method: "GET", path: "holiday-calendars", handler: (r) => r.service.holidayCalendars() },
  {
    method: "POST",
    path: "holiday-calendars/:year",
    handler: (r) => r.service.saveHolidayCalendar(Number(param(r, "year")), (r.body ?? {}) as { holidays?: unknown; makeUpWorkdays?: unknown })
  },
  {
    method: "POST",
    path: "holiday-calendars/:year/remove",
    handler: (r) => r.service.deleteHolidayCalendar(Number(param(r, "year")))
  },

  // ---- planning years ----
  { method: "GET", path: "planning-years/:year/readiness", handler: (r) => r.service.readiness(year(r)) },
  { method: "GET", path: "planning-years/:year/projects/diff", handler: (r) => r.service.projectDiff(year(r)) },
  {
    method: "POST",
    path: "planning-years/:year/projects/import",
    multipart: true,
    handler: (r) => r.service.importProjects(year(r), r.file)
  },
  { method: "POST", path: "planning-years/:year/projects/freeze", handler: (r) => r.service.freezeProjects(year(r)) },
  {
    method: "POST",
    path: "planning-years/:year/people/versions",
    handler: (r) => r.service.createRosterVersion(year(r))
  },
  {
    method: "POST",
    path: "planning-years/:year/people/versions/confirm",
    handler: (r) => r.service.confirmRosterVersion(year(r))
  },
  // 规则集年度版本化尚未实现：原先这里有 rulesets/copy-from 与 rulesets/:id/publish 两条路由，
  // 但它们背后的 copyRuleset 返回凭空拼出的草稿对象、publishRuleset 只是回读报告，都不落地任何东西。
  // 门面接口比没有接口更糟——调用方会以为版本化已经生效。要做时连同持久化一起补。
  {
    method: "POST",
    path: "planning-years/:year/runs/generate",
    handler: (r) => {
      const input = body<GenerateRunBody>(r);
      return r.service.generateForPlanningYear(year(r), input.assigneePoolMode, input.runType, input.planCycle);
    }
  },

  // ---- projects ----
  { method: "POST", path: "projects", handler: (r) => r.service.createProject(body<ProjectBody>(r)) },
  {
    method: "PATCH",
    path: "projects/:id",
    handler: (r) => r.service.updateProject(param(r, "id"), body<ProjectBody>(r))
  },
  {
    method: "POST",
    path: "projects/bulk-tags",
    handler: (r) => r.service.bulkProjectTags(body<{ projectIds: string[]; tagIds: string[]; mode: "add" | "remove" }>(r))
  },
  {
    method: "POST",
    path: "projects/bulk-delete",
    handler: (r) => r.service.bulkDeleteProjects(body<{ projectIds: string[] }>(r))
  },
  {
    method: "POST",
    path: "projects/bulk-update-energy-fields",
    handler: (r) =>
      r.service.bulkUpdateEnergyFields(body<{ projectIds: string[]; updates: Record<string, unknown>; reason?: string }>(r))
  },

  // ---- people ----
  { method: "POST", path: "people", handler: (r) => r.service.createPerson(body<Partial<Person>>(r)) },
  {
    method: "PATCH",
    path: "people/:id",
    handler: (r) => r.service.updatePerson(param(r, "id"), body<Partial<Person>>(r))
  },
  {
    method: "POST",
    path: "people/bulk-tags",
    handler: (r) => r.service.bulkPersonTags(body<{ personIds: string[]; tagIds: string[]; mode: "add" | "remove" }>(r))
  },

  // ---- runs ----
  {
    method: "GET",
    path: "runs",
    handler: (r) => r.service.listRuns(r.query.get("runType") as "official" | "manual_recompute" | "what_if" | undefined)
  },
  {
    method: "GET",
    path: "runs/diff",
    handler: (r) => r.service.diff(r.query.get("from") ?? "", r.query.get("to") ?? "")
  },
  { method: "GET", path: "runs/:id", handler: (r) => r.service.getRun(param(r, "id")) },
  {
    method: "GET",
    path: "runs/:id/projects/:projectId/decision-chain",
    handler: (r) => r.service.decisionChain(param(r, "id"), param(r, "projectId"))
  },
  {
    method: "POST",
    path: "runs/generate",
    handler: (r) => {
      const input = body<GenerateRunBody>(r);
      return r.service.generate(input.assigneePoolMode, input.runType, input.planCycle);
    }
  },
  { method: "POST", path: "runs/:id/publish", handler: (r) => r.service.publishRun(param(r, "id")) },
  { method: "POST", path: "runs/:id/archive", handler: (r) => r.service.archiveRun(param(r, "id")) },
  {
    method: "POST",
    path: "runs/:id/tasks/:taskId/override",
    handler: (r) =>
      r.service.overrideTask(
        param(r, "id"),
        param(r, "taskId"),
        body<{
          field: "assigneeId" | "scheduledDate" | "manualDisposition" | "checkType";
          value: string | null;
          reason: string;
        }>(r)
      )
  },
  // 时间冲突：先试重排，改不掉再走例外放行（硬冲突）或确认接受（软冲突）。
  {
    method: "POST",
    path: "runs/:id/tasks/:taskId/reschedule",
    handler: (r) => r.service.rescheduleConflictTask(param(r, "id"), param(r, "taskId"), (r.body ?? {}) as { reason?: string })
  },
  {
    method: "POST",
    path: "runs/:id/conflicts/decide",
    handler: (r) => r.service.decideRunConflict(param(r, "id"), (r.body ?? {}) as { conflictKey?: string; status?: string; reason?: string })
  },
  {
    method: "POST",
    path: "runs/:id/tasks/bulk-disposition",
    handler: (r) =>
      r.service.bulkTaskDisposition(
        param(r, "id"),
        body<{ taskIds: string[]; value: "skip" | "reopen"; reason: string }>(r)
      )
  },
  {
    method: "POST",
    path: "runs/:id/projects/:projectId/task-count",
    handler: (r) =>
      r.service.adjustProjectTaskCount(
        param(r, "id"),
        param(r, "projectId"),
        body<{ checkType: Task["checkType"]; count: number; reason: string }>(r)
      )
  },
  {
    method: "PATCH",
    path: "runs/:id/tasks/:taskId/status",
    handler: (r) =>
      r.service.updateTaskStatus(
        param(r, "id"),
        param(r, "taskId"),
        body<{ status?: Task["status"]; actualCompletedAt?: string | null; reportRef?: string | null }>(r)
      )
  }
];

export type RouteMatch = {
  route: RouteDefinition;
  params: Record<string, string>;
};

const matchPattern = (pattern: string, segments: string[]) => {
  const parts = pattern.split("/");
  if (parts.length !== segments.length) return null;
  const params: Record<string, string> = {};
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index]!;
    if (part.startsWith(":")) {
      params[part.slice(1)] = decodeURIComponent(segments[index]!);
      continue;
    }
    if (part !== segments[index]) return null;
  }
  return params;
};

/**
 * Matches the most specific route (fewest path parameters) so that static
 * segments always win over placeholders regardless of declaration order —
 * `runs/diff` must not be swallowed by `runs/:id`.
 */
export const matchRoute = (method: string, segments: string[]): RouteMatch | null => {
  let best: RouteMatch | null = null;
  let bestParamCount = Number.POSITIVE_INFINITY;
  for (const route of workspaceRoutes) {
    if (route.method !== method) continue;
    const params = matchPattern(route.path, segments);
    if (!params) continue;
    const paramCount = Object.keys(params).length;
    if (paramCount < bestParamCount) {
      best = { route, params };
      bestParamCount = paramCount;
    }
  }
  return best;
};

const normalizeToken = (provided: string | null | undefined) => provided?.replace(/^Bearer\s+/i, "").trim();

export const isAdminTokenValid = (provided: string | null | undefined) => {
  const expected = process.env.WORKSPACE_ADMIN_TOKEN?.trim();
  return Boolean(expected) && normalizeToken(provided) === expected;
};

export type AccessDecision = { allowed: true } | { allowed: false; status: 401; reason: string };

/**
 * 工作区访问鉴权。
 *
 * 项目名称、集团归属、风险分类、敞口金额都是真实客户数据（客户名称从阶段 3 起也进了
 * 系统），因此除存活探针外的所有接口都需要令牌。
 *
 * 设置 `WORKSPACE_ACCESS_TOKEN` 后鉴权生效；不设置时保持开放，用于本地开发和
 * 演示数据集。生产部署必须设置——`workspaceAccessWarning()` 会在启动时提醒。
 * 管理员快照接口另有更高一级的 `WORKSPACE_ADMIN_TOKEN`。
 */
export const authorizeRoute = (route: RouteDefinition, headers: { authorization?: string | null; token?: string | null }): AccessDecision => {
  const provided = normalizeToken(headers.token) || normalizeToken(headers.authorization);

  if (route.adminOnly) {
    return isAdminTokenValid(provided) ? { allowed: true } : { allowed: false, status: 401, reason: "工作区快照接口未授权" };
  }

  const expected = process.env.WORKSPACE_ACCESS_TOKEN?.trim();
  if (!expected) return { allowed: true };
  if (route.publicRead) return { allowed: true };
  // 管理员令牌同时可用于普通接口，免得运维要带两个令牌。
  if (provided === expected || isAdminTokenValid(provided)) return { allowed: true };
  return { allowed: false, status: 401, reason: "未授权：请在 Authorization 或 x-workspace-token 头中提供访问令牌" };
};

/** 生产环境未设置访问令牌时的启动告警文案；已设置时返回 null。 */
export const workspaceAccessWarning = () => {
  if (process.env.WORKSPACE_ACCESS_TOKEN?.trim()) return null;
  if (process.env.NODE_ENV !== "production") return null;
  return "警告：未设置 WORKSPACE_ACCESS_TOKEN，工作区接口对所有能访问该地址的人开放。生产部署请设置该变量。";
};

/**
 * 工作区状态是进程内单例，靠 WORKSPACE_STATE_PATH 落成文件才能跨重启保留。
 * 未配置时，一次重启就会丢掉全部项目维护、人工调整和已生成的排期。
 * 非生产返回 null，避免本地开发被噪音打扰。
 */
export const workspacePersistenceWarning = () => {
  if (process.env.WORKSPACE_STATE_PATH?.trim()) return null;
  if (process.env.NODE_ENV !== "production") return null;
  // 与 WorkspaceService.assertPersistenceConfigured 保持同一套逃生门。
  // 此前只有那一处认这个变量，本处不认：Cloudflare Containers 里持久化由宿主
  // 用 DO 存储承载、容器如实声明磁盘是临时的，结果被这里判成误配，
  // instrumentation 抛错后 process.exit，容器一起来就死，
  // 外层只看到 "The container is not running"。
  if (process.env.ALLOW_EPHEMERAL_WORKSPACE === "true") return null;
  return "未设置 WORKSPACE_STATE_PATH。工作区状态只存在于内存中，重启即丢失全部项目维护、人工调整和已生成排期。请将 WORKSPACE_STATE_PATH 设为可持久化路径（例如 /data/workspace-state.json）后再启动。";
};

/**
 * 单副本约束：状态是进程内单例 + 文件持久化，没有跨实例协调。
 * 副本数大于 1 会把工作区悄悄劈成互不可见的多份，且很难排查。
 * 部署平台把副本数写进环境变量时（如 SAE 的 ALIYUN_SAE_REPLICAS），这里会拦一下。
 */
export const workspaceReplicaWarning = (replicas = process.env.WORKSPACE_REPLICAS) => {
  const count = Number(replicas);
  if (!Number.isFinite(count) || count <= 1) return null;
  return `检测到 WORKSPACE_REPLICAS=${count}。工作区状态是进程内单例，多副本会各自持有一份互不可见的数据，极难排查。请将 WORKSPACE_REPLICAS 设为 1 并保持单副本部署，或先接入数据库。`;
};

/**
 * 生产环境缺持久化路径或多副本时拒绝启动；非生产只告警。
 * 判定集中在这里，三个入口共用：Nest `main.ts`、Next 启动钩子 `instrumentation.ts`、
 * 以及 Next 懒加载兜底 `workspace-runtime.ts`。避免只改 API 进程、生产实际跑的 Web 宿主仍悄悄丢数据。
 */
export const enforceWorkspaceRuntimeGuards = () => {
  const persistence = workspacePersistenceWarning();
  const replica = workspaceReplicaWarning();
  const access = workspaceAccessWarning();

  if (process.env.NODE_ENV === "production") {
    const fatal = [persistence, replica].filter((item): item is string => Boolean(item));
    if (fatal.length > 0) {
      const reason = fatal.map((message) => `拒绝启动：${message}`).join("\n");
      console.error(reason);
      // 抛错而不是 process.exit：后者在 Cloudflare Workers 上会变成
      // "The Node.js process.exit(1) API was called" 并让每个请求 500——包括
      // /api/health，于是容器探针报健康、实际不可用。抛错则由宿主决定怎么失败。
      throw new Error(reason);
    }
  }

  for (const warning of [access, persistence, replica]) {
    if (warning) console.warn(warning);
  }
};
