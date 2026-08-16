import { enforceWorkspaceRuntimeGuards } from "../../../../../api/src/routes.js";
import type { WorkspaceService as WorkspaceServiceType } from "../../../../../api/src/workspace.service.js";
import { WorkspaceService } from "../../../../../api/src/workspace.service.js";

const globalWorkspace = globalThis as typeof globalThis & {
  __inspectionWorkspaceService?: WorkspaceServiceType;
};

export const workspaceService = () => {
  if (!globalWorkspace.__inspectionWorkspaceService) {
    // 生产实际部署的是 Web 宿主。只拦 apps/api 的 main.ts 挡不住 NODE_ENV=production 的 next start。
    enforceWorkspaceRuntimeGuards();
    globalWorkspace.__inspectionWorkspaceService = new WorkspaceService();
  }
  return globalWorkspace.__inspectionWorkspaceService;
};

