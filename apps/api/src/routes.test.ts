import { describe, expect, it } from "vitest";
import { matchRoute, workspaceRoutes } from "./routes.js";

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
    expect(matchRoute("POST", segmentsOf("planning-years/2026/rulesets/copy-from"))?.route.path).toBe(
      "planning-years/:year/rulesets/copy-from"
    );
  });

  it("keeps method and arity separate so lookups do not bleed across verbs", () => {
    expect(matchRoute("GET", segmentsOf("tags"))?.route.method).toBe("GET");
    expect(matchRoute("POST", segmentsOf("tags"))?.route.method).toBe("POST");
    expect(matchRoute("PATCH", segmentsOf("tags/tag_1"))?.params).toEqual({ id: "tag_1" });
    expect(matchRoute("PATCH", segmentsOf("tags"))).toBeNull();
    expect(matchRoute("GET", segmentsOf("does/not/exist"))).toBeNull();
  });

  it("marks the snapshot routes as admin-only and the import route as multipart", () => {
    expect(matchRoute("GET", segmentsOf("admin/workspace-snapshot"))?.route.adminOnly).toBe(true);
    expect(matchRoute("POST", segmentsOf("admin/workspace-snapshot/restore"))?.route.adminOnly).toBe(true);
    expect(matchRoute("POST", segmentsOf("planning-years/2026/projects/import"))?.route.multipart).toBe(true);
    // Everything else must not accidentally inherit the admin guard.
    expect(workspaceRoutes.filter((route) => route.adminOnly)).toHaveLength(2);
  });

  it("decodes percent-encoded path parameters", () => {
    const match = matchRoute("GET", segmentsOf(`runs/${encodeURIComponent("run/1")}/projects/T1/decision-chain`));
    expect(match?.params.id).toBe("run/1");
  });
});
