import { afterEach, describe, expect, it } from "vitest";
import type { RouteDefinition } from "../../../api/src/routes.js";
import {
  authorizeRequest,
  resetRevokedUiSessions,
  revokeUiSession,
  sessionAllowsRequest
} from "./request-access";
import { SESSION_COOKIE, issueSession } from "./session";
import { workspaceLoadFailure } from "./workspace-load";

const businessRoute: RouteDefinition = { method: "GET", path: "workspace", handler: () => undefined };
const publicRoute: RouteDefinition = { method: "GET", path: "health", publicRead: true, handler: () => undefined };

const withEnv = (vars: Record<string, string | undefined>, run: () => void) => {
  const saved: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(vars)) {
    saved[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    run();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
};

const request = (headers: Record<string, string> = {}) => new Request("http://local/workspace", { headers });

afterEach(() => {
  delete process.env.WORKSPACE_ACCESS_TOKEN;
  delete process.env.WORKSPACE_ADMIN_TOKEN;
  delete process.env.WORKSPACE_UI_PASSWORD;
  delete process.env.WORKSPACE_SESSION_SECRET;
  resetRevokedUiSessions();
});

describe("会话或令牌", () => {
  it("未配置令牌时保持开放，本地开发不受影响", () => {
    withEnv({ WORKSPACE_ACCESS_TOKEN: undefined, WORKSPACE_UI_PASSWORD: undefined }, () => {
      expect(authorizeRequest(request(), businessRoute).allowed).toBe(true);
    });
  });

  it("开了令牌但没有会话也没有请求头，拒掉", () => {
    withEnv({ WORKSPACE_ACCESS_TOKEN: "tok", WORKSPACE_UI_PASSWORD: "pw" }, () => {
      expect(authorizeRequest(request(), businessRoute).allowed).toBe(false);
    });
  });

  it("有效会话即可放行，不必再带访问令牌", () => {
    withEnv({ WORKSPACE_ACCESS_TOKEN: "tok", WORKSPACE_UI_PASSWORD: "pw" }, () => {
      const cookie = `${SESSION_COOKIE}=${issueSession()}`;
      expect(authorizeRequest(request({ cookie }), businessRoute).allowed).toBe(true);
    });
  });

  it("请求头令牌路径完全不变", () => {
    withEnv({ WORKSPACE_ACCESS_TOKEN: "tok", WORKSPACE_UI_PASSWORD: "pw" }, () => {
      expect(authorizeRequest(request({ authorization: "Bearer tok" }), businessRoute).allowed).toBe(true);
      expect(authorizeRequest(request({ "x-workspace-token": "tok" }), businessRoute).allowed).toBe(true);
      expect(authorizeRequest(request({ authorization: "Bearer wrong" }), businessRoute).allowed).toBe(false);
    });
  });

  it("publicRead 仍然免鉴权", () => {
    withEnv({ WORKSPACE_ACCESS_TOKEN: "tok", WORKSPACE_UI_PASSWORD: "pw" }, () => {
      expect(authorizeRequest(request(), publicRoute).allowed).toBe(true);
    });
  });

  it("登出后旧 cookie 不能再进", () => {
    withEnv({ WORKSPACE_ACCESS_TOKEN: "tok", WORKSPACE_UI_PASSWORD: "pw" }, () => {
      const cookie = `${SESSION_COOKIE}=${issueSession()}`;
      expect(sessionAllowsRequest(cookie)).toBe(true);
      revokeUiSession(cookie);
      expect(sessionAllowsRequest(cookie)).toBe(false);
      expect(authorizeRequest(request({ cookie }), businessRoute).allowed).toBe(false);
    });
  });

  it("口令门未启用时，会话路径不生效，只走令牌", () => {
    withEnv({ WORKSPACE_ACCESS_TOKEN: "tok", WORKSPACE_UI_PASSWORD: undefined }, () => {
      const cookie = `${SESSION_COOKIE}=whatever`;
      expect(sessionAllowsRequest(cookie)).toBe(false);
      expect(authorizeRequest(request({ cookie }), businessRoute).allowed).toBe(false);
      expect(authorizeRequest(request({ authorization: "Bearer tok" }), businessRoute).allowed).toBe(true);
    });
  });
});

describe("取数失败分类", () => {
  it("401 是口令门，不是后台挂了", () => {
    expect(workspaceLoadFailure(401)).toBe("needsPassword");
    expect(workspaceLoadFailure(500)).toBe("unavailable");
    expect(workspaceLoadFailure(503)).toBe("unavailable");
    expect(workspaceLoadFailure(404)).toBe("unavailable");
  });
});
