import { enforceWorkspaceRuntimeGuards } from "../../api/src/routes.js";

/**
 * Next 15 在 Node 服务器启动时调用 register()，早于对外接流量。
 * 生产漏配持久化或多副本时必须在这里拦住。
 */
export const register = () => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    enforceWorkspaceRuntimeGuards();
  } catch (error) {
    // Next 只把 instrumentation 抛出的错误记进日志然后继续服务：端口照样监听、
    // 每个请求返回 500（含 /api/health），进程一直活着。实测在容器里就是这样，
    // 于是「拒绝启动」变成了「安静地坏掉」——而 Cloudflare 的 startAndWaitForPorts
    // 会认为容器已就绪并把流量转进来。
    //
    // 所以这里必须自己退出。process.exit 在 Node 宿主上是正确做法；此前它出问题
    // 是在 Workers 上（那条路已因 node:fs 虚拟写入的问题整体移除）。
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
};
