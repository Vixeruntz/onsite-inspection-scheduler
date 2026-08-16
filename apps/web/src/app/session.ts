import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * 共享口令的会话签发与校验。
 *
 * 这一层只回答两个问题：这个 cookie 是不是我们自己签发的、有没有过期。
 *
 * 它**不认人**——口令是全组共用的一个，所以系统拿不到操作人身份，排期的
 * createdBy 仍然是占位值、reviewedBy 仍然不写入。要有制定人/审批人留痕
 * 必须接企业 SSO，那是另一轮的事。
 *
 * Cookie 里只放「过期时间 + 签名」，不放访问令牌本身。这样即使页面被 XSS，
 * 攻击者也拿不到 WORKSPACE_ACCESS_TOKEN；配合 httpOnly，脚本连 cookie 都读不到。
 */

export const SESSION_COOKIE = "inspection_session";

/** 一个工作日。过期后重新输口令即可，不做滑动续期——续期会让「下班后自动失效」失效。 */
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

/** 界面口令。未配置时整个口令门不启用，语义与 WORKSPACE_ACCESS_TOKEN 一致。 */
export const uiPassword = () => process.env.WORKSPACE_UI_PASSWORD?.trim() ?? "";

export const uiPasswordEnabled = () => Boolean(uiPassword());

/**
 * 签名密钥。默认从口令派生，因此改口令会让已签发的会话立即全部失效——
 * 这正是改口令时想要的效果。需要口令轮换但保留会话时，单独配置该变量。
 */
const signingKey = () => process.env.WORKSPACE_SESSION_SECRET?.trim() || uiPassword();

const sign = (payload: string, key: string) => createHmac("sha256", key).update(payload).digest("hex");

/**
 * 定长比较。逐字符比较会在第一个不同的字节上提前返回，攻击者可以按响应时间
 * 逐位猜出口令。长度不同直接返回 false：HMAC 十六进制输出长度固定，这里不泄漏信息。
 */
export const safeEqual = (a: string, b: string) => {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
};

export const verifyPassword = (provided: string | null | undefined) => {
  const expected = uiPassword();
  if (!expected || !provided) return false;
  return safeEqual(provided, expected);
};

export const issueSession = (now = Date.now(), ttlMs = SESSION_TTL_MS) => {
  const key = signingKey();
  if (!key) throw new Error("未配置 WORKSPACE_UI_PASSWORD，无法签发界面会话");
  const expiresAt = now + ttlMs;
  return `${expiresAt}.${sign(String(expiresAt), key)}`;
};

export const verifySession = (value: string | null | undefined, now = Date.now()) => {
  if (!value) return false;
  const key = signingKey();
  if (!key) return false;
  const separator = value.indexOf(".");
  if (separator <= 0) return false;
  const expiresText = value.slice(0, separator);
  const signature = value.slice(separator + 1);
  // 先验签再看过期：签名不过关的值一律不解释，避免把攻击者构造的内容当数据处理。
  if (!safeEqual(signature, sign(expiresText, key))) return false;
  const expiresAt = Number(expiresText);
  return Number.isFinite(expiresAt) && expiresAt > now;
};

/**
 * Cookie 属性。
 * - httpOnly：页面脚本读不到，XSS 偷不走
 * - SameSite=Strict：跨站请求不携带，写操作天然免疫 CSRF
 * - Secure：仅生产启用，本地 http 开发不受影响
 */
export const sessionCookie = (value: string, maxAgeSeconds: number) => {
  const parts = [
    `${SESSION_COOKIE}=${value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${maxAgeSeconds}`
  ];
  if (process.env.NODE_ENV === "production") parts.push("Secure");
  return parts.join("; ");
};

export const clearedSessionCookie = () => sessionCookie("", 0);

/** 从 Cookie 请求头里取出会话值；解析失败一律当作没有会话。 */
export const sessionFromCookieHeader = (header: string | null | undefined) => {
  if (!header) return null;
  for (const chunk of header.split(";")) {
    const separator = chunk.indexOf("=");
    if (separator <= 0) continue;
    if (chunk.slice(0, separator).trim() !== SESSION_COOKIE) continue;
    return chunk.slice(separator + 1).trim() || null;
  }
  return null;
};

/** 请求是否持有有效的界面会话。口令门未启用时恒为 false，走原有的令牌路径。 */
export const hasValidSession = (cookieHeader: string | null | undefined, now = Date.now()) =>
  uiPasswordEnabled() && verifySession(sessionFromCookieHeader(cookieHeader), now);
