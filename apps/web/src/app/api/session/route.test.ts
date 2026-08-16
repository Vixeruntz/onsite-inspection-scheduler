import { afterEach, describe, expect, it, vi } from "vitest";
import { SESSION_COOKIE } from "../../session";
import { resetRevokedUiSessions } from "../../request-access";
import { DELETE, POST } from "./route";

const LOGIN_FAIL_DELAY_MS = 500;

const withEnv = async (vars: Record<string, string | undefined>, run: () => Promise<void>) => {
  const saved: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(vars)) {
    saved[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    await run();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
};

const postPassword = (password: unknown) =>
  POST(
    new Request("http://local/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password })
    })
  );

afterEach(() => {
  delete process.env.WORKSPACE_UI_PASSWORD;
  delete process.env.WORKSPACE_ACCESS_TOKEN;
  delete process.env.WORKSPACE_SESSION_SECRET;
  resetRevokedUiSessions();
  vi.useRealTimers();
});

describe("POST /api/session", () => {
  it("口令门未启用时返回 404，不假装登录成功", async () => {
    await withEnv({ WORKSPACE_UI_PASSWORD: undefined }, async () => {
      const response = await postPassword("随便");
      expect(response.status).toBe(404);
      expect(response.headers.get("set-cookie")).toBeNull();
      const body = (await response.json()) as { error: string };
      expect(body.error).toContain("未启用");
    });
  });

  it("口令错误返回 401，且不下发 Set-Cookie", async () => {
    await withEnv({ WORKSPACE_UI_PASSWORD: "pw" }, async () => {
      const response = await postPassword("wrong");
      expect(response.status).toBe(401);
      expect(response.headers.get("set-cookie")).toBeNull();
    });
  });

  it("登录失败固定等待，钝化暴力破解", async () => {
    vi.useFakeTimers();
    await withEnv({ WORKSPACE_UI_PASSWORD: "pw" }, async () => {
      const pending = postPassword("wrong");
      const seen: Array<"pending" | "done"> = [];
      void pending.then(() => seen.push("done"));
      await Promise.resolve();
      expect(seen).toEqual([]);
      await vi.advanceTimersByTimeAsync(LOGIN_FAIL_DELAY_MS - 1);
      expect(seen).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      const response = await pending;
      expect(response.status).toBe(401);
      expect(seen).toEqual(["done"]);
    });
  });

  it("口令正确返回 200，cookie 为 httpOnly + SameSite=Strict，且不含访问令牌", async () => {
    await withEnv({ WORKSPACE_UI_PASSWORD: "pw", WORKSPACE_ACCESS_TOKEN: "tok" }, async () => {
      const response = await postPassword("pw");
      expect(response.status).toBe(200);
      const cookie = response.headers.get("set-cookie") ?? "";
      expect(cookie).toContain(`${SESSION_COOKIE}=`);
      expect(cookie).toContain("HttpOnly");
      expect(cookie).toContain("SameSite=Strict");
      expect(cookie).not.toMatch(/tok/);
    });
  });
});

describe("DELETE /api/session", () => {
  it("清掉 cookie 并让旧会话失效", async () => {
    await withEnv({ WORKSPACE_UI_PASSWORD: "pw" }, async () => {
      const login = await postPassword("pw");
      const setCookie = login.headers.get("set-cookie") ?? "";
      const value = setCookie.split(";")[0]?.slice(`${SESSION_COOKIE}=`.length) ?? "";
      const response = await DELETE(
        new Request("http://local/api/session", {
          method: "DELETE",
          headers: { cookie: `${SESSION_COOKIE}=${value}` }
        })
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("set-cookie") ?? "").toContain("Max-Age=0");
    });
  });
});
