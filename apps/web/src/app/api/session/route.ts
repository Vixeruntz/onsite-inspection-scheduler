import { revokeUiSession } from "../../request-access.js";
import {
  SESSION_TTL_MS,
  clearedSessionCookie,
  issueSession,
  sessionCookie,
  uiPasswordEnabled,
  verifyPassword
} from "../../session.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** 登录失败固定等待，让靠响应时间逐次试口令变得不划算。 */
const LOGIN_FAIL_DELAY_MS = 500;

const noStore = { "Cache-Control": "no-store" };

const json = (payload: unknown, status = 200, extra?: HeadersInit) => {
  const headers = new Headers(noStore);
  if (extra) new Headers(extra).forEach((value, key) => headers.set(key, value));
  return Response.json(payload, { status, headers });
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const readPassword = async (request: Request) => {
  try {
    const body = (await request.json()) as { password?: unknown };
    return typeof body.password === "string" ? body.password : "";
  } catch {
    return "";
  }
};

export const POST = async (request: Request) => {
  if (!uiPasswordEnabled()) {
    return json({ error: "界面口令门未启用：未配置 WORKSPACE_UI_PASSWORD" }, 404);
  }

  const password = await readPassword(request);
  if (!verifyPassword(password)) {
    await wait(LOGIN_FAIL_DELAY_MS);
    return json({ error: "口令不正确" }, 401);
  }

  const value = issueSession();
  const headers = new Headers(noStore);
  headers.set("Set-Cookie", sessionCookie(value, Math.floor(SESSION_TTL_MS / 1000)));
  return Response.json({ ok: true }, { status: 200, headers });
};

export const DELETE = async (request: Request) => {
  revokeUiSession(request.headers.get("cookie"));
  const headers = new Headers(noStore);
  headers.set("Set-Cookie", clearedSessionCookie());
  return Response.json({ ok: true }, { status: 200, headers });
};
