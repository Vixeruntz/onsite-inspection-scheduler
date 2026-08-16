/** 取数失败时区分「要口令」和「后台挂了」，两件事不能当成一种错误。 */
export const workspaceLoadFailure = (status: number): "needsPassword" | "unavailable" =>
  status === 401 ? "needsPassword" : "unavailable";
