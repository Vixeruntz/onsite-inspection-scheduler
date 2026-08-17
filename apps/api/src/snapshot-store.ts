import { AwsClient } from "aws4fetch";

/**
 * 工作区快照的远端存储。
 *
 * 本地和 Docker 部署时，快照写在 WORKSPACE_STATE_PATH 指向的文件上就够了。
 * 但 Cloudflare 的两种运行形态都**没有持久磁盘**：
 *
 *  - Workers：node:fs 是虚拟的。mkdirSync / accessSync / writeFileSync 全都不报错，
 *    但什么都没写。这是最坏的失败模式——接口 200、守卫满足、状态自省还会报告一个
 *    路径，重启后数据全没。
 *  - Containers：运行期间 fs 是真的能写，但文档明确「Disk persistence: None」，
 *    sleepAfter 超时、发布新版本、容器重启，三者任一发生即磁盘重置。
 *
 * 因此容器上的本地文件只当缓存，真相放在 R2。写入在**请求边界**同步等待完成：
 * 快照没有落到 R2 之前不返回响应，宁可让这次修改失败，也不要给出「已保存」的
 * 假象。代价是每次写操作多一次上传，这也正是应当尽快接数据库的理由。
 */

export type SnapshotStatus = {
  location: string;
  lastPersistedAt: string | null;
  bytes: number;
  backupCount: number;
};

export type RemoteSnapshotStore = {
  location: string;
  /** 读主快照；读不到或损坏时依次退到 .1/.2/.3。全都没有返回 null。 */
  load: () => Promise<string | null>;
  /** 写入前轮转，保留最近 3 份。 */
  save: (content: string) => Promise<void>;
  status: () => Promise<SnapshotStatus>;
};

const BACKUP_GENERATIONS = [1, 2, 3] as const;

type R2Config = {
  accountId: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  key: string;
  /**
   * 失败重试次数。aws4fetch 默认 10 次并指数退避——放在请求边界上会让界面卡很久，
   * 而我们宁可快速失败让用户知道这次没保住。默认 2 次兜住瞬时抖动。
   */
  retries?: number;
};

/**
 * R2 走 S3 兼容端点。用 aws4fetch 而不是 @aws-sdk/client-s3：
 * 前者几 KB、只做 SigV4 签名，Node 和 Workers 里都能跑，不拖进一整套 AWS SDK。
 */
export const createR2SnapshotStore = (config: R2Config): RemoteSnapshotStore => {
  const endpoint = `https://${config.accountId}.r2.cloudflarestorage.com/${config.bucket}`;
  const client = new AwsClient({
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    service: "s3",
    region: "auto",
    retries: config.retries ?? 2
  });

  const objectUrl = (key: string) => `${endpoint}/${encodeURIComponent(key).replace(/%2F/g, "/")}`;
  const backupKey = (generation: number) => `${config.key}.${generation}`;

  const getText = async (key: string) => {
    const response = await client.fetch(objectUrl(key), { method: "GET" });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`R2 读取失败 ${key}: ${response.status} ${await response.text()}`);
    return response.text();
  };

  const putText = async (key: string, body: string) => {
    const response = await client.fetch(objectUrl(key), {
      method: "PUT",
      body,
      headers: { "Content-Type": "application/json" }
    });
    if (!response.ok) throw new Error(`R2 写入失败 ${key}: ${response.status} ${await response.text()}`);
  };

  const head = async (key: string) => {
    const response = await client.fetch(objectUrl(key), { method: "HEAD" });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`R2 探测失败 ${key}: ${response.status}`);
    return {
      bytes: Number(response.headers.get("content-length") ?? 0),
      lastModified: response.headers.get("last-modified")
    };
  };

  return {
    location: `r2://${config.bucket}/${config.key}`,

    load: async () => {
      for (const key of [config.key, ...BACKUP_GENERATIONS.map(backupKey)]) {
        let text: string | null;
        try {
          text = await getText(key);
        } catch {
          continue; // 这一份读不了，试下一份
        }
        if (text === null) continue;
        try {
          JSON.parse(text); // 只验证可解析，交给调用方去套 schema
          return text;
        } catch {
          continue; // 内容损坏，退到更早的备份
        }
      }
      return null;
    },

    save: async (content: string) => {
      // 轮转：.3 丢弃，.2→.3，.1→.2，主→.1。R2 没有 rename，只能读写搬运。
      // 顺序从旧到新，中断时最多丢一代备份，主快照始终最后被覆盖。
      const existing = await Promise.all(
        BACKUP_GENERATIONS.map(async (generation) => {
          try {
            return await getText(backupKey(generation));
          } catch {
            return null;
          }
        })
      );
      const gen1 = existing[0] ?? null;
      const gen2 = existing[1] ?? null;
      if (gen2 !== null) await putText(backupKey(3), gen2);
      if (gen1 !== null) await putText(backupKey(2), gen1);
      let current: string | null = null;
      try {
        current = await getText(config.key);
      } catch {
        current = null;
      }
      if (current !== null) await putText(backupKey(1), current);
      await putText(config.key, content);
    },

    status: async () => {
      const main = await head(config.key).catch(() => null);
      const backups = await Promise.all(BACKUP_GENERATIONS.map((g) => head(backupKey(g)).catch(() => null)));
      return {
        location: `r2://${config.bucket}/${config.key}`,
        lastPersistedAt: main?.lastModified ? new Date(main.lastModified).toISOString() : null,
        bytes: main?.bytes ?? 0,
        backupCount: backups.filter(Boolean).length
      };
    }
  };
};

const trimmed = (name: string) => process.env[name]?.trim() ?? "";

/** 四个变量齐全才启用远端存储；缺任一个视为未配置。 */
export const remoteSnapshotConfigured = () =>
  Boolean(trimmed("R2_ACCOUNT_ID") && trimmed("R2_BUCKET") && trimmed("R2_ACCESS_KEY_ID") && trimmed("R2_SECRET_ACCESS_KEY"));

export const resolveRemoteSnapshotStore = (): RemoteSnapshotStore | null => {
  if (!remoteSnapshotConfigured()) return null;
  return createR2SnapshotStore({
    accountId: trimmed("R2_ACCOUNT_ID"),
    bucket: trimmed("R2_BUCKET"),
    accessKeyId: trimmed("R2_ACCESS_KEY_ID"),
    secretAccessKey: trimmed("R2_SECRET_ACCESS_KEY"),
    key: trimmed("R2_SNAPSHOT_KEY") || "workspace-state.json",
    retries: Number(trimmed("R2_RETRIES")) || 2
  });
};

/**
 * 在没有持久磁盘的平台上跑，但既没配 R2 也没显式声明「接受丢数据」时的报错。
 * 和 WORKSPACE_STATE_PATH 那道守卫同一个用意：让误配立刻失败，而不是等到
 * 用户录了一天数据、容器休眠一次之后才发现。
 */
export const ephemeralDiskGuardMessage = () =>
  [
    "拒绝启动：当前平台没有持久磁盘，但未配置远端快照存储。",
    "Cloudflare Workers 的 node:fs 是虚拟的（写入不报错也不落盘）；",
    "Cloudflare Containers 的磁盘在休眠、发布、重启时都会重置。",
    "请配置 R2_ACCOUNT_ID / R2_BUCKET / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY，",
    "或在确认只做演示、可接受丢数据时设置 ALLOW_EPHEMERAL_WORKSPACE=true。"
  ].join("\n");
