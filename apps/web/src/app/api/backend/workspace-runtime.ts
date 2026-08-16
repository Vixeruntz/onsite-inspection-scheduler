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

