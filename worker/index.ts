import { Container } from "@cloudflare/containers";

/**
 * Cloudflare Containers 入口，并负责工作区数据的持久化。
 *
 * 为什么不用 Workers（OpenNext）跑这个应用：Workers 上 node:fs 是虚拟的，
 * mkdirSync / accessSync / writeFileSync 全都不报错但什么都没写。接口会全部返回
 * 200、启动守卫会认为持久化已配置、admin/workspace-state 还会报告一个路径——
 * 然后重启后数据全没。所以改用容器跑真正的 Node 运行时。
 *
 * 但容器磁盘同样是临时的（休眠、发布、重启都会重置），所以持久化由**宿主**负责：
 * 本 Container 类本身就是一个 Durable Object，用它的 SQLite 存储承载快照
 * （每对象 10 GB、强一致）。相比 R2 的好处是不需要账号开通任何附加服务，
 * 也不需要一对长期有效的 S3 密钥。
 *
 * 方向是宿主主导，不是容器回调宿主：容器回调会让同一个 DO 在等容器响应时又收到
 * 新请求，有重入风险且难以验证。这里改成宿主在两个时机自己动手，复用应用本来就有的
 * admin/workspace-snapshot 接口，容器侧代码一行不用改。
 */

/** 容器内 Next.js 监听的端口，与 Dockerfile 的 ENV PORT 一致。 */
const CONTAINER_PORT = 3000;

/**
 * 工作区是进程内单例，多实例会把数据劈成互不可见的多份（README「单副本约束」）。
 * 固定用同一个名字取容器：DO 的命名实例天然保证全局只有一个。
 */
const SINGLETON_ID = "workspace";

/** DO SQLite 单值不宜过大，快照分片存储。 */
const CHUNK_SIZE = 512 * 1024;

/** 保留的历史代数，语义与文件持久化的 .1/.2/.3 一致。 */
const GENERATIONS = 3;

const FORWARDED_ENV = [
  "NODE_ENV",
  "NEXT_TELEMETRY_DISABLED",
  "WORKSPACE_ACCESS_TOKEN",
  "WORKSPACE_ADMIN_TOKEN",
  "WORKSPACE_UI_PASSWORD",
  "WORKSPACE_SESSION_SECRET"
] as const;

type Env = {
  INSPECTION_SCHEDULER: DurableObjectNamespace<InspectionSchedulerContainer>;
} & Partial<Record<(typeof FORWARDED_ENV)[number], string>>;

export class InspectionSchedulerContainer extends Container<Env> {
  defaultPort = CONTAINER_PORT;
  requiredPorts = [CONTAINER_PORT];
  sleepAfter = "2h";
  enableInternet = true;
  pingEndpoint = "/api/health";

  private readonly adminToken: string;

  /**
   * 本 DO 实例当前管理的这个容器是否已灌入快照。
   *
   * 必须是内存标记，不能写进 DO 存储：容器重启而 DO 仍存活时，持久化的标记会让
   * 恢复被跳过，容器带着空工作区对外服务——而且看起来一切正常。
   * onStart 在容器每次启动时重置它。
   */
  private restored = false;

  /**
   * 恢复动作的记忆化 Promise，用来串行化并发的首批请求。
   *
   * 这里不能用 ctx.blockConcurrencyWhile：它会锁住整个 DO，而 Container SDK 的
   * 运行状态跟踪也依赖 DO 上的异步操作，一并被挡住之后 super.fetch 会报
   * "The container is not running"——实测就是这么失败的。
   */
  private restoring: Promise<void> | null = null;

  constructor(ctx: ConstructorParameters<typeof Container>[0], env: Env) {
    super(ctx, env);
    this.adminToken = env.WORKSPACE_ADMIN_TOKEN ?? "";
    const source = env as unknown as Record<string, unknown>;
    const forwarded: Record<string, string> = {
      // 容器自身的磁盘确实是临时的，持久化由宿主负责，所以这里如实声明。
      // 不这样声明的话，容器里的启动守卫会正确地拒绝启动。
      ALLOW_EPHEMERAL_WORKSPACE: "true"
    };
    for (const name of FORWARDED_ENV) {
      const value = source[name];
      if (typeof value === "string" && value.trim()) forwarded[name] = value;
    }
    this.envVars = forwarded;
  }

  // ── DO SQLite 存储上的分代快照 ──────────────────────────────────────

  private prefixOf(generation: number) {
    return generation === 0 ? "snapshot" : `snapshot.${generation}`;
  }

  private readGeneration(generation: number): string | null {
    const prefix = this.prefixOf(generation);
    const count = Number(this.ctx.storage.kv.get(`${prefix}:count`) ?? 0);
    if (!count) return null;
    let text = "";
    for (let i = 0; i < count; i += 1) {
      const chunk = this.ctx.storage.kv.get(`${prefix}:${i}`);
      if (typeof chunk !== "string") return null;
      text += chunk;
    }
    try {
      JSON.parse(text);
    } catch {
      return null; // 这一代损坏，交给调用方退到更早的
    }
    return text;
  }

  private writeGeneration(generation: number, content: string) {
    const prefix = this.prefixOf(generation);
    const previous = Number(this.ctx.storage.kv.get(`${prefix}:count`) ?? 0);
    for (let i = 0; i < previous; i += 1) this.ctx.storage.kv.delete(`${prefix}:${i}`);
    let index = 0;
    for (let offset = 0; offset < content.length; offset += CHUNK_SIZE) {
      this.ctx.storage.kv.put(`${prefix}:${index}`, content.slice(offset, offset + CHUNK_SIZE));
      index += 1;
    }
    this.ctx.storage.kv.put(`${prefix}:count`, index);
  }

  /** 主代损坏时依次退到更早的代；全都读不出返回 null。 */
  private loadSnapshot(): string | null {
    for (let generation = 0; generation <= GENERATIONS; generation += 1) {
      const text = this.readGeneration(generation);
      if (text !== null) return text;
    }
    return null;
  }

  /** 先轮转再覆盖主代，保留三代，与文件持久化一致。 */
  private saveSnapshot(content: string) {
    for (let generation = GENERATIONS; generation > 1; generation -= 1) {
      const older = this.readGeneration(generation - 1);
      if (older !== null) this.writeGeneration(generation, older);
    }
    const current = this.readGeneration(0);
    if (current !== null) this.writeGeneration(1, current);
    this.writeGeneration(0, content);
    this.ctx.storage.kv.put("snapshot:updatedAt", new Date().toISOString());
  }

  // ── 容器与存储之间的搬运 ────────────────────────────────────────────

  private adminHeaders(): Record<string, string> {
    return this.adminToken ? { "x-workspace-admin-token": this.adminToken } : {};
  }

  /** 容器起来后把存储里的快照灌回去。没有快照（首次部署）时什么都不做。 */
  private async restoreIntoContainer() {
    const text = this.loadSnapshot();
    if (!text) return;
    const response = await super.fetch(
      new Request("http://container/api/backend/admin/workspace-snapshot/restore", {
        method: "POST",
        body: text,
        headers: { ...this.adminHeaders(), "Content-Type": "application/json" }
      })
    );
    if (!response.ok) {
      // 恢复失败必须响亮：继续服务等于用空工作区覆盖掉真实数据。
      throw new Error(`工作区快照恢复失败：${response.status} ${await response.text()}`);
    }
  }

  /** 写操作之后把容器里的最新状态取出来存进 DO 存储。 */
  private async captureFromContainer() {
    const response = await super.fetch(
      new Request("http://container/api/backend/admin/workspace-snapshot", { headers: this.adminHeaders() })
    );
    if (!response.ok) throw new Error(`工作区快照读取失败：${response.status}`);
    this.saveSnapshot(await response.text());
  }

  override async fetch(request: Request): Promise<Response> {
    // 先确保容器真的在跑：本方法也会被容器启动前到达的请求触发，
    // 而下面的恢复动作本身就要往容器里发请求。
    await this.startAndWaitForPorts();

    // 容器每次启动后灌一次。并发的首批请求共享同一个 Promise，
    // 否则它们会读到空工作区。
    if (!this.restored) {
      this.restoring ??= this.restoreIntoContainer()
        .then(() => {
          this.restored = true;
        })
        .finally(() => {
          // 失败时清掉，让下一次请求可以重试，而不是永久卡在失败状态。
          if (!this.restored) this.restoring = null;
        });
      await this.restoring;
    }

    const response = await super.fetch(request);

    // 只有成功的写操作才需要落盘。失败的请求没有改动任何东西。
    const mutating = request.method !== "GET" && request.method !== "HEAD";
    if (mutating && response.ok) {
      await this.captureFromContainer();
    }
    return response;
  }

  onStart() {
    // 新容器起来了，磁盘是空的，下一次请求必须重新灌入。
    this.restored = false;
    this.restoring = null;
  }

  onStop() {
    this.restored = false;
    this.restoring = null;
  }

  onError(error: unknown) {
    console.error("容器异常：", error instanceof Error ? error.message : String(error));
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const container = env.INSPECTION_SCHEDULER.getByName(SINGLETON_ID);
    // 用 startAndWaitForPorts 而不是 start：后者在进程起来时就返回，端口还没监听，
    // 紧跟着的请求会失败。
    await container.startAndWaitForPorts();
    return container.fetch(request);
  }
};
