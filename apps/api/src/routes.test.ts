import { afterEach, describe, expect, it } from "vitest";
import {
  authorizeRoute,
  matchRoute,
  workspaceAccessWarning,
  workspacePersistenceWarning,
  workspaceReplicaWarning,
  workspaceRoutes
} from "./routes.js";

const segmentsOf = (path: string) => path.split("/").filter(Boolean);

describe("workspace route table", () => {
  it("declares每条路由唯一，避免同一 method+path 出现两次", () => {
    const keys = workspaceRoutes.map((route) => `${route.method} ${route.path}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("exposes the task-count route that used to exist only on the Nest side", () => {
    const match = matchRoute("POST", segmentsOf("runs/run_1/projects/T14/task-count"));
    expect(match?.route.path).toBe("runs/:id/projects/:projectId/task-count");
    expect(match?.params).toEqual({ id: "run_1", projectId: "T14" });
  });

  it("prefers static segments over placeholders regardless of declaration order", () => {
    expect(matchRoute("GET", segmentsOf("runs/diff"))?.route.path).toBe("runs/diff");
    expect(matchRoute("GET", segmentsOf("runs/run_1"))?.route.path).toBe("runs/:id");
    expect(matchRoute("POST", segmentsOf("runs/generate"))?.route.path).toBe("runs/generate");
    expect(matchRoute("POST", segmentsOf("projects/bulk-tags"))?.route.path).toBe("projects/bulk-tags");
    // 规则集年度版本化尚未实现，对应路由已随门面实现一并移除。
    expect(matchRoute("POST", segmentsOf("planning-years/2026/rulesets/copy-from"))).toBeNull();
  });

  it("keeps method and arity separate so lookups do not bleed across verbs", () => {
    expect(matchRoute("GET", segmentsOf("tags"))?.route.method).toBe("GET");
    expect(matchRoute("POST", segmentsOf("tags"))?.route.method).toBe("POST");
    expect(matchRoute("PATCH", segmentsOf("tags/tag_1"))?.params).toEqual({ id: "tag_1" });
    expect(matchRoute("PATCH", segmentsOf("tags"))).toBeNull();
    expect(matchRoute("GET", segmentsOf("does/not/exist"))).toBeNull();
  });

  it("marks the snapshot routes as admin-only and the import route as multipart", () => {
    expect(matchRoute("GET", segmentsOf("admin/workspace-state"))?.route.adminOnly).toBe(true);
    expect(matchRoute("GET", segmentsOf("admin/workspace-snapshot"))?.route.adminOnly).toBe(true);
    expect(matchRoute("POST", segmentsOf("admin/workspace-snapshot/restore"))?.route.adminOnly).toBe(true);
    expect(matchRoute("POST", segmentsOf("planning-years/2026/projects/import"))?.route.multipart).toBe(true);
    // Everything else must not accidentally inherit the admin guard.
    expect(workspaceRoutes.filter((route) => route.adminOnly)).toHaveLength(3);
  });

  it("decodes percent-encoded path parameters", () => {
    const match = matchRoute("GET", segmentsOf(`runs/${encodeURIComponent("run/1")}/projects/T1/decision-chain`));
    expect(match?.params.id).toBe("run/1");
  });
});

describe("workspace access control", () => {
  const originalAccess = process.env.WORKSPACE_ACCESS_TOKEN;
  const originalAdmin = process.env.WORKSPACE_ADMIN_TOKEN;

  const restore = (key: string, value: string | undefined) => {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  };

  afterEach(() => {
    restore("WORKSPACE_ACCESS_TOKEN", originalAccess);
    restore("WORKSPACE_ADMIN_TOKEN", originalAdmin);
  });

  const routeFor = (method: "GET" | "POST", path: string) => matchRoute(method, path.split("/").filter(Boolean))!.route;

  it("stays open when no access token is configured, for local development", () => {
    delete process.env.WORKSPACE_ACCESS_TOKEN;
    expect(authorizeRoute(routeFor("GET", "workspace"), {}).allowed).toBe(true);
  });

  it("requires a token on every business route once one is configured", () => {
    process.env.WORKSPACE_ACCESS_TOKEN = "secret";
    // 项目名称、集团归属、敞口金额都是真实客户数据
    for (const [method, path] of [
      ["GET", "workspace"],
      ["GET", "runs"],
      ["POST", "runs/generate"],
      ["POST", "projects"]
    ] as const) {
      expect(authorizeRoute(routeFor(method, path), {}).allowed).toBe(false);
    }
    expect(authorizeRoute(routeFor("GET", "workspace"), { token: "secret" }).allowed).toBe(true);
    expect(authorizeRoute(routeFor("GET", "workspace"), { authorization: "Bearer secret" }).allowed).toBe(true);
    expect(authorizeRoute(routeFor("GET", "workspace"), { token: "wrong" }).allowed).toBe(false);
  });

  it("keeps the liveness probe reachable so container healthchecks survive", () => {
    process.env.WORKSPACE_ACCESS_TOKEN = "secret";
    const health = routeFor("GET", "health");
    expect(health.publicRead).toBe(true);
    expect(authorizeRoute(health, {}).allowed).toBe(true);
    // 探针不返回任何业务数据
    expect(Object.keys(health.handler({} as never) as object).sort()).toEqual(["checkedAt", "status"]);
  });

  it("guards the snapshot routes with the stronger admin token, not the access token", () => {
    process.env.WORKSPACE_ACCESS_TOKEN = "secret";
    process.env.WORKSPACE_ADMIN_TOKEN = "admin-secret";
    const snapshot = routeFor("GET", "admin/workspace-snapshot");
    expect(authorizeRoute(snapshot, { token: "secret" }).allowed).toBe(false);
    expect(authorizeRoute(snapshot, { token: "admin-secret" }).allowed).toBe(true);
  });

  it("accepts the admin token on ordinary routes so operators carry one credential", () => {
    process.env.WORKSPACE_ACCESS_TOKEN = "secret";
    process.env.WORKSPACE_ADMIN_TOKEN = "admin-secret";
    expect(authorizeRoute(routeFor("GET", "workspace"), { token: "admin-secret" }).allowed).toBe(true);
  });

  it("refuses the snapshot routes when no admin token is configured at all", () => {
    delete process.env.WORKSPACE_ADMIN_TOKEN;
    delete process.env.WORKSPACE_ACCESS_TOKEN;
    expect(authorizeRoute(routeFor("GET", "admin/workspace-snapshot"), { token: "" }).allowed).toBe(false);
  });

  it("warns at startup only when production is left unprotected", () => {
    const originalEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = "production";
      delete process.env.WORKSPACE_ACCESS_TOKEN;
      expect(workspaceAccessWarning()).toContain("WORKSPACE_ACCESS_TOKEN");
      process.env.WORKSPACE_ACCESS_TOKEN = "secret";
      expect(workspaceAccessWarning()).toBeNull();
    } finally {
      restore("NODE_ENV", originalEnv);
    }
  });
});

describe("production deployment guards", () => {
  const original = { ...process.env };
  afterEach(() => {
    process.env = { ...original };
  });

  it("warns when production would lose all state on restart", () => {
    process.env.NODE_ENV = "production";
    delete process.env.WORKSPACE_STATE_PATH;
    expect(workspacePersistenceWarning()).toContain("重启即丢失");
    process.env.WORKSPACE_STATE_PATH = "/data/workspace-state.json";
    expect(workspacePersistenceWarning()).toBeNull();
  });

  it("stays quiet outside production so local runs are not noisy", () => {
    process.env.NODE_ENV = "development";
    delete process.env.WORKSPACE_STATE_PATH;
    expect(workspacePersistenceWarning()).toBeNull();
  });

  it("catches a multi-replica deployment, which silently forks the workspace", () => {
    expect(workspaceReplicaWarning("1")).toBeNull();
    expect(workspaceReplicaWarning(undefined)).toBeNull();
    expect(workspaceReplicaWarning("3")).toContain("多副本");
  });
});

describe("批量确认路由", () => {
  it("bulk-disposition 不会被 :taskId 那条参数路由抢走", () => {
    const match = matchRoute("POST", segmentsOf("runs/run-1/tasks/bulk-disposition"));
    expect(match?.route.path).toBe("runs/:id/tasks/bulk-disposition");
    expect(match?.params.id).toBe("run-1");
  });

  it("单条 override 仍然走原路由", () => {
    const match = matchRoute("POST", segmentsOf("runs/run-1/tasks/task-9/override"));
    expect(match?.route.path).toBe("runs/:id/tasks/:taskId/override");
    expect(match?.params.taskId).toBe("task-9");
  });
});
