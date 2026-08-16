import { authorizeRoute, type AccessDecision, type RouteDefinition } from "../../../api/src/routes.js";
import { hasValidSession, sessionFromCookieHeader } from "./session.js";

/**
 * 已登出的会话值。签名还在有效期内，但持有人点了登出，就不能再拿旧 cookie 进来。
 * 单副本进程内记一份即可；重启后旧 cookie 仍受过期时间约束。
 */
const revokedSessions = new Set<string>();

export const revokeUiSession = (cookieHeader: string | null | undefined) => {
  const value = sessionFromCookieHeader(cookieHeader);
  if (value) revokedSessions.add(value);
};

export const resetRevokedUiSessions = () => {
  revokedSessions.clear();
};

/** 有效且未被登出的界面会话。口令门未启用时恒为 false，走原有令牌路径。 */
export const sessionAllowsRequest = (cookieHeader: string | null | undefined) => {
  if (!hasValidSession(cookieHeader)) return false;
  const value = sessionFromCookieHeader(cookieHeader);
  if (!value) return false;
  return !revokedSessions.has(value);
};

const tokenHeaders = (request: Request) => ({
  authorization: request.headers.get("authorization"),
  token: request.headers.get("x-workspace-token") ?? request.headers.get("x-workspace-admin-token")
});

/**
 * 浏览器会话或请求头令牌，二选一。
 * 先看会话：界面只持有 httpOnly cookie，不会也不该把访问令牌塞进前端。
 * 会话无效时原样走 authorizeRoute，脚本和外部系统的令牌路径完全不变。
 */
export const authorizeRequest = (request: Request, route: RouteDefinition): AccessDecision => {
  if (sessionAllowsRequest(request.headers.get("cookie"))) return { allowed: true };
  return authorizeRoute(route, tokenHeaders(request));
};
