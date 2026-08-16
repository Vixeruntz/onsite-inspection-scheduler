import type { ConfirmOwner, ConfirmOwnerRole, Person } from "@inspection/domain";

/**
 * 制度未量化的口径由谁拍板。
 *
 * 细则第十三条对 ≤3000万 档写的是「以资产管理部要求为准」，第十四条写「资产管理部
 * 负责人有权根据项目风险情况、项目进度等情况酌情增减检查次数」—— 责任主体是**角色**，
 * 不是某个具体的人。因此规则上绑定角色，角色再映射到当前担任者；人事变动时只需改
 * 人员的 responsibilityRoles，不用改规则或代码。
 */

export const confirmOwnerRoleLabels: Record<ConfirmOwnerRole, string> = {
  asset_management_head: "资产管理部负责人",
  business_department: "业务部门",
  asset_manager: "资产经理"
};

/** 角色在人员档案 responsibilityRoles 中的标识。 */
export const confirmOwnerRoleTags: Record<ConfirmOwnerRole, string> = {
  asset_management_head: "asset_management_head",
  business_department: "business_owner",
  asset_manager: "asset_management_owner"
};

/**
 * 业务确认：资产管理部负责人当前是徐珺。人员档案里没有人挂 asset_management_head 时
 * 用这个兜底，避免待办出现「无确认人」。
 */
export const DEFAULT_ASSET_MANAGEMENT_HEAD = "徐珺";

export const resolveConfirmOwner = (role: ConfirmOwnerRole, people: Person[]): ConfirmOwner => {
  const roleTag = confirmOwnerRoleTags[role];
  const byRole = people.find((person) => person.isActive && (person.responsibilityRoles ?? []).includes(roleTag));
  const fallback =
    role === "asset_management_head"
      ? people.find((person) => person.name === DEFAULT_ASSET_MANAGEMENT_HEAD) ?? null
      : null;
  const owner = byRole ?? fallback;
  return {
    role,
    roleLabel: confirmOwnerRoleLabels[role],
    personId: owner?.id ?? null,
    personName: owner?.name ?? (role === "asset_management_head" ? DEFAULT_ASSET_MANAGEMENT_HEAD : null)
  };
};
