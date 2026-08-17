import { Container } from "@cloudflare/containers";

/**
 * Cloudflare Containers 入口。
 *
 * 为什么不用 Workers（OpenNext）跑这个应用：Workers 上 node:fs 是虚拟的，
 * mkdirSync / accessSync / writeFileSync 全都不报错但什么都没写。接口会全部返回
 * 200、启动守卫会认为持久化已配置、admin/workspace-state 还会报告一个路径——
 * 然后重启后数据全没。这是最坏的失败模式，所以改用容器跑真正的 Node 运行时。
 *
 * 容器磁盘同样是临时的（休眠、发布、重启都会重置），因此真相在 R2：
 * 容器启动时从 R2 拉回快照，每次写操作在请求边界把快照推回 R2。
 * 见 apps/api/src/snapshot-store.ts。
 */

/** 容器内 Next.js 监听的端口，与 Dockerfile 的 ENV PORT 一致。 */
const CONTAINER_PORT = 3000;

/**
 * 工作区是进程内单例，多实例会把数据劈成互不可见的多份（README「单副本约束」）。
 * 所以这里固定用同一个名字取容器：DO 的命名实例天然保证全局只有一个。
 * 这也顺带把原先只能靠 WORKSPACE_REPLICAS 告警的约束变成了平台层面的保证。
 */
const SINGLETON_ID = "workspace";

/**
 * 要转发进容器的环境变量。
 *
 * `wrangler secret put` 下发的机密落在 Worker 的 env 上，容器是独立进程，
 * 不会自动继承——必须显式转发，否则容器里 R2 配置为空，启动守卫会拒绝启动
 * （这是对的：宁可起不来，也不要以为数据存住了）。
 */
const FORWARDED_ENV = [
  "NODE_ENV",
  "NEXT_TELEMETRY_DISABLED",
  "WORKSPACE_ACCESS_TOKEN",
  "WORKSPACE_ADMIN_TOKEN",
  "WORKSPACE_UI_PASSWORD",
  "WORKSPACE_SESSION_SECRET",
  "R2_ACCOUNT_ID",
  "R2_BUCKET",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_SNAPSHOT_KEY",
  "R2_RETRIES"
] as const;

export class InspectionSchedulerContainer extends Container<Env> {
  defaultPort = CONTAINER_PORT;
  requiredPorts = [CONTAINER_PORT];

  /**
   * 休眠前的空闲时长。休眠会重置磁盘，但数据已经在 R2 里，重新拉起会 hydrate 回来。
   * 设长一些是为了减少冷启动（2–3 秒）对使用体感的影响，不是为了保住数据。
   */
  sleepAfter = "2h";

  /** 容器要访问 R2 的 S3 端点，必须放行出网。 */
  enableInternet = true;

  /** 探针用免鉴权路由，见 routes.ts 里 publicRead 的那条。 */
  pingEndpoint = "/api/health";

  constructor(ctx: ConstructorParameters<typeof Container>[0], env: Env) {
    super(ctx, env);
    // envVars 在基类是属性而非访问器，只能在构造时赋值。
    // 只转发白名单里的变量，避免把 Worker 侧的绑定和内部字段一并塞进容器。
    const source = env as unknown as Record<string, unknown>;
    const forwarded: Record<string, string> = {};
    for (const name of FORWARDED_ENV) {
      const value = source[name];
      if (typeof value === "string" && value.trim()) forwarded[name] = value;
    }
    this.envVars = forwarded;
  }

  onError(error: unknown) {
    console.error("容器异常：", error instanceof Error ? error.message : String(error));
  }
}

type Env = {
  INSPECTION_SCHEDULER: DurableObjectNamespace<InspectionSchedulerContainer>;
} & Partial<Record<(typeof FORWARDED_ENV)[number], string>>;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const container = env.INSPECTION_SCHEDULER.getByName(SINGLETON_ID);
    // 用 startAndWaitForPorts 而不是 start：后者在进程起来时就返回，端口还没监听，
    // 紧跟着的请求会失败。
    await container.startAndWaitForPorts();
    return container.fetch(request);
  }
};
