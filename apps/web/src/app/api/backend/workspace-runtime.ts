import { enforceWorkspaceRuntimeGuards } from "../../../../../api/src/routes.js";
import type { WorkspaceService as WorkspaceServiceType } from "../../../../../api/src/workspace.service.js";
import { WorkspaceService } from "../../../../../api/src/workspace.service.js";

const globalWorkspace = globalThis as typeof globalThis & {
  __inspectionWorkspaceService?: WorkspaceServiceType;
};

export const workspaceService = () => {
  if (!globalWorkspace.__inspectionWorkspaceService) {
    // 启动时 instrumentation.register() 会先拦一道，避免 HEALTHCHECK 先报绿再被真实请求打死。
    // 这里故意再拦一道：自定义 server、部分 serverless / OpenNext 形态可能不跑 instrumentation。
    // 两道都调用同一段 enforceWorkspaceRuntimeGuards()，不另写判定。
    enforceWorkspaceRuntimeGuards();
    globalWorkspace.__inspectionWorkspaceService = new WorkspaceService();
  }
  return globalWorkspace.__inspectionWorkspaceService;
};

/**
 * 取工作区，并确保已从远端快照拉齐。
 *
 * Cloudflare 上容器磁盘是临时的，新实例起来时本地没有快照，真相在 R2。
 * 必须在响应任何请求之前 await 完成，否则会先用空工作区答一次，再被远端数据覆盖。
 * hydrateFromRemote 自身幂等，未配 R2 时是空操作。
 */
export const readyWorkspaceService = async () => {
  const service = workspaceService();
  await service.hydrateFromRemote();
  return service;
};
