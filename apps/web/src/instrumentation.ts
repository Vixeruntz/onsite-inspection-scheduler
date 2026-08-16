import { enforceWorkspaceRuntimeGuards } from "../../api/src/routes.js";

/**
 * Next 15 在 Node 服务器启动时调用 register()，早于对外接流量。
 * 生产漏配 WORKSPACE_STATE_PATH 或多副本时必须在这里退出，
 * 否则 HEALTHCHECK 打 /api/health 会先拿到 200，编排器转发真实请求后再把进程打死。
 * edge runtime 也会进这个钩子，守卫里有 process.exit，只在 Node 上执行。
 */
export const register = () => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  enforceWorkspaceRuntimeGuards();
};
