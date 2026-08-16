import { afterEach, describe, expect, it } from "vitest";
import {
  SESSION_COOKIE,
  clearedSessionCookie,
  hasValidSession,
  issueSession,
  sessionCookie,
  sessionFromCookieHeader,
  uiPasswordEnabled,
  verifyPassword,
  verifySession
} from "./session";

/**
 * 口令门是这套系统唯一挡在真实客户数据前面的东西，所以这里锁的是失败路径：
 * 没签名的、签名对不上的、过期的、别人用别的口令签的，都必须进不来。
 * 「输对口令能进」反而是最不容易写错的一条。
 */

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

afterEach(() => {
  delete process.env.WORKSPACE_UI_PASSWORD;
  delete process.env.WORKSPACE_SESSION_SECRET;
});

describe("口令门开关", () => {
  it("未配置口令时整个口令门不启用，本地开发不受影响", () => {
    withEnv({ WORKSPACE_UI_PASSWORD: undefined }, () => {
      expect(uiPasswordEnabled()).toBe(false);
      expect(verifyPassword("随便什么")).toBe(false);
      expect(hasValidSession(`${SESSION_COOKIE}=whatever`)).toBe(false);
    });
  });

  it("配置了口令才启用，且只认完全相同的口令", () => {
    withEnv({ WORKSPACE_UI_PASSWORD: "正确口令" }, () => {
      expect(uiPasswordEnabled()).toBe(true);
      expect(verifyPassword("正确口令")).toBe(true);
      expect(verifyPassword("正确口")).toBe(false);
      expect(verifyPassword("正确口令 ")).toBe(false);
      expect(verifyPassword("")).toBe(false);
      expect(verifyPassword(null)).toBe(false);
    });
  });
});

describe("会话签发与校验", () => {
  it("自己签发的会话能通过校验", () => {
    withEnv({ WORKSPACE_UI_PASSWORD: "口令" }, () => {
      expect(verifySession(issueSession())).toBe(true);
    });
  });

  it("过期的会话不通过", () => {
    withEnv({ WORKSPACE_UI_PASSWORD: "口令" }, () => {
      const now = Date.now();
      const token = issueSession(now, 1000);
      expect(verifySession(token, now + 500)).toBe(true);
      expect(verifySession(token, now + 1500)).toBe(false);
    });
  });

  it("改了签名、改了过期时间、少了任一段，都不通过", () => {
    withEnv({ WORKSPACE_UI_PASSWORD: "口令" }, () => {
      const token = issueSession();
      const [expiresAt, signature] = token.split(".");
      expect(verifySession(`${expiresAt}.${"0".repeat(signature!.length)}`)).toBe(false);
      // 把过期时间往后推，签名就对不上了——这是「只放过期时间不放令牌」的安全前提
      expect(verifySession(`${Number(expiresAt) + 86_400_000}.${signature}`)).toBe(false);
      expect(verifySession(expiresAt!)).toBe(false);
      expect(verifySession(`.${signature}`)).toBe(false);
      expect(verifySession("")).toBe(false);
      expect(verifySession(null)).toBe(false);
    });
  });

  it("换了口令，旧会话立即失效", () => {
    let token = "";
    withEnv({ WORKSPACE_UI_PASSWORD: "旧口令" }, () => {
      token = issueSession();
      expect(verifySession(token)).toBe(true);
    });
    withEnv({ WORKSPACE_UI_PASSWORD: "新口令" }, () => {
      expect(verifySession(token)).toBe(false);
    });
  });

  it("单独配置签名密钥后，改口令不影响已签发的会话", () => {
    let token = "";
    withEnv({ WORKSPACE_UI_PASSWORD: "旧口令", WORKSPACE_SESSION_SECRET: "固定密钥" }, () => {
      token = issueSession();
    });
    withEnv({ WORKSPACE_UI_PASSWORD: "新口令", WORKSPACE_SESSION_SECRET: "固定密钥" }, () => {
      expect(verifySession(token)).toBe(true);
    });
  });
});

describe("Cookie 处理", () => {
  it("生产下带 Secure，开发下不带；始终 httpOnly + SameSite=Strict", () => {
    // NODE_ENV 在类型上是只读的，但这里要测的正是「按环境切换 Secure」这个运行时行为。
    const env = process.env as Record<string, string | undefined>;
    const saved = env.NODE_ENV;
    try {
      env.NODE_ENV = "development";
      const dev = sessionCookie("v", 3600);
      expect(dev).toContain("HttpOnly");
      expect(dev).toContain("SameSite=Strict");
      expect(dev).not.toContain("Secure");

      env.NODE_ENV = "production";
      expect(sessionCookie("v", 3600)).toContain("Secure");
    } finally {
      env.NODE_ENV = saved;
    }
  });

  it("登出用 Max-Age=0 立即失效", () => {
    expect(clearedSessionCookie()).toContain("Max-Age=0");
  });

  it("能从混有其他 cookie 的请求头里取出会话，取不到时返回 null", () => {
    expect(sessionFromCookieHeader(`a=1; ${SESSION_COOKIE}=abc; b=2`)).toBe("abc");
    expect(sessionFromCookieHeader(`${SESSION_COOKIE}=abc`)).toBe("abc");
    expect(sessionFromCookieHeader("a=1; b=2")).toBeNull();
    expect(sessionFromCookieHeader(`${SESSION_COOKIE}=`)).toBeNull();
    expect(sessionFromCookieHeader("")).toBeNull();
    expect(sessionFromCookieHeader(null)).toBeNull();
  });

  it("cookie 名相近的不会被误认（inspection_session_x 不是 inspection_session）", () => {
    expect(sessionFromCookieHeader(`${SESSION_COOKIE}_x=abc`)).toBeNull();
  });
});
