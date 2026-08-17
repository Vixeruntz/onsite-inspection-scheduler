import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createR2SnapshotStore, remoteSnapshotConfigured, resolveRemoteSnapshotStore } from "./snapshot-store.js";

/**
 * R2 快照存储的行为契约。
 *
 * 这一层是 Cloudflare 上唯一保住数据的地方——容器磁盘在休眠、发布、重启时都会
 * 重置。因此这里锁的是失败路径：主快照损坏能否退到备份、轮转是否真的保留三代、
 * 上传失败是否抛错（而不是静默成功让用户以为存住了）。
 */

type Store = Map<string, string>;

const KEY = "workspace-state.json";

const fakeR2 = (store: Store, failOn?: (method: string, key: string) => boolean) => {
  // aws4fetch 签名后构造 Request 再调 fetch(request)，method 和 body 都在 Request 上，
  // 不在 init 里——早先照 init 读会把 PUT 误判成 GET。
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(String(input), init);
    const key = decodeURIComponent(new URL(request.url).pathname.replace("/test-bucket/", ""));
    const method = request.method.toUpperCase();

    if (failOn?.(method, key)) return new Response("boom", { status: 500 });

    if (method === "PUT") {
      store.set(key, await request.text());
      return new Response(null, { status: 200 });
    }
    if (method === "GET") {
      const value = store.get(key);
      return value === undefined ? new Response(null, { status: 404 }) : new Response(value, { status: 200 });
    }
    if (method === "HEAD") {
      const value = store.get(key);
      if (value === undefined) return new Response(null, { status: 404 });
      return new Response(null, {
        status: 200,
        headers: { "content-length": String(value.length), "last-modified": "Sun, 17 Aug 2026 00:00:00 GMT" }
      });
    }
    return new Response(null, { status: 405 });
  });
};

const makeStore = (store: Store, failOn?: (method: string, key: string) => boolean) => {
  vi.stubGlobal("fetch", fakeR2(store, failOn));
  return createR2SnapshotStore({
    accountId: "acct",
    bucket: "test-bucket",
    accessKeyId: "ak",
    secretAccessKey: "sk",
    key: KEY,
    retries: 0
  });
};

const snapshot = (marker: string) => JSON.stringify({ schemaVersion: 1, marker });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("R2 快照存储", () => {
  it("没有任何对象时 load 返回 null，而不是抛错", async () => {
    const remote = makeStore(new Map());
    expect(await remote.load()).toBeNull();
  });

  it("写入后能读回同一份内容", async () => {
    const backing: Store = new Map();
    const remote = makeStore(backing);
    await remote.save(snapshot("v1"));
    expect(await remote.load()).toBe(snapshot("v1"));
  });

  it("连续写入保留最近三代备份，更早的丢弃", async () => {
    const backing: Store = new Map();
    const remote = makeStore(backing);
    for (const marker of ["v1", "v2", "v3", "v4", "v5"]) {
      await remote.save(snapshot(marker));
    }
    expect(backing.get(KEY)).toBe(snapshot("v5"));
    expect(backing.get(`${KEY}.1`)).toBe(snapshot("v4"));
    expect(backing.get(`${KEY}.2`)).toBe(snapshot("v3"));
    expect(backing.get(`${KEY}.3`)).toBe(snapshot("v2"));
    // v1 已被挤出，只保留三代
    expect([...backing.values()]).not.toContain(snapshot("v1"));
  });

  it("主快照内容损坏时退到 .1", async () => {
    const backing: Store = new Map();
    const remote = makeStore(backing);
    await remote.save(snapshot("good"));
    await remote.save(snapshot("newer"));
    backing.set(KEY, "{ 这不是合法 JSON");
    expect(await remote.load()).toBe(snapshot("good"));
  });

  it("主快照读取失败（非 404）时也退到备份", async () => {
    const backing: Store = new Map();
    // 先正常写两代
    const seed = makeStore(backing);
    await seed.save(snapshot("older"));
    await seed.save(snapshot("newest"));
    // 再让主键读取报 500
    const remote = makeStore(backing, (method, key) => method === "GET" && key === KEY);
    expect(await remote.load()).toBe(snapshot("older"));
  });

  it("上传失败必须抛错，不能静默成功", async () => {
    const remote = makeStore(new Map(), (method) => method === "PUT");
    await expect(remote.save(snapshot("v1"))).rejects.toThrow(/R2 写入失败/);
  });

  it("status 报告主快照大小与备份份数", async () => {
    const backing: Store = new Map();
    const remote = makeStore(backing);
    await remote.save(snapshot("v1"));
    await remote.save(snapshot("v2"));
    const status = await remote.status();
    expect(status.location).toBe(`r2://test-bucket/${KEY}`);
    expect(status.bytes).toBe(snapshot("v2").length);
    expect(status.backupCount).toBe(1);
    expect(status.lastPersistedAt).toBe("2026-08-17T00:00:00.000Z");
  });
});

describe("远端存储的启用条件", () => {
  const saved: Record<string, string | undefined> = {};
  const vars = ["R2_ACCOUNT_ID", "R2_BUCKET", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"];

  beforeEach(() => {
    for (const name of vars) {
      saved[name] = process.env[name];
      delete process.env[name];
    }
  });

  afterEach(() => {
    for (const name of vars) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  });

  it("四个变量齐全才算配置好", () => {
    expect(remoteSnapshotConfigured()).toBe(false);
    expect(resolveRemoteSnapshotStore()).toBeNull();

    process.env.R2_ACCOUNT_ID = "acct";
    process.env.R2_BUCKET = "bucket";
    process.env.R2_ACCESS_KEY_ID = "ak";
    // 少最后一个：仍算未配置，避免半配状态下以为数据存住了
    expect(remoteSnapshotConfigured()).toBe(false);

    process.env.R2_SECRET_ACCESS_KEY = "sk";
    expect(remoteSnapshotConfigured()).toBe(true);
    expect(resolveRemoteSnapshotStore()?.location).toBe("r2://bucket/workspace-state.json");
  });

  it("空字符串等于没配", () => {
    process.env.R2_ACCOUNT_ID = "acct";
    process.env.R2_BUCKET = "   ";
    process.env.R2_ACCESS_KEY_ID = "ak";
    process.env.R2_SECRET_ACCESS_KEY = "sk";
    expect(remoteSnapshotConfigured()).toBe(false);
  });
});
