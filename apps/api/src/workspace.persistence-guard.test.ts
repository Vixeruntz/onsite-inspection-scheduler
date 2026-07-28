import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WorkspaceService } from "./workspace.service.js";

/**
 * C3 启动守卫。
 *
 * 本期推迟 PostgreSQL，全部状态存于单进程内存 + 文件快照。
 * 未配置 WORKSPACE_STATE_PATH 时写入会被静默丢弃、重启即失去所有数据，
 * 而这正是 Vercel 等无状态环境上的默认行为。守卫必须让这种配置无法启动。
 */
describe("C3 · 持久化启动守卫", () => {
  const original = { ...process.env };

  beforeEach(() => {
    delete process.env.WORKSPACE_STATE_PATH;
    delete process.env.ALLOW_EPHEMERAL_WORKSPACE;
  });

  afterEach(() => {
    process.env = { ...original };
  });

  it("生产环境未配置持久化路径时拒绝启动", () => {
    process.env.NODE_ENV = "production";
    expect(() => new WorkspaceService()).toThrowError(/WORKSPACE_STATE_PATH/);
  });

  it("显式声明可接受易失存储时放行", () => {
    process.env.NODE_ENV = "production";
    process.env.ALLOW_EPHEMERAL_WORKSPACE = "true";
    expect(() => new WorkspaceService()).not.toThrow();
  });

  it("开发环境不受影响", () => {
    process.env.NODE_ENV = "development";
    expect(() => new WorkspaceService()).not.toThrow();
  });

  it("配置了可写路径时正常启动", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ws-guard-"));
    process.env.NODE_ENV = "production";
    process.env.WORKSPACE_STATE_PATH = path.join(dir, "nested", "workspace.json");
    expect(() => new WorkspaceService()).not.toThrow();
    expect(fs.existsSync(path.join(dir, "nested"))).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
