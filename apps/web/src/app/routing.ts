import type { Project, Task } from "@inspection/domain";

/**
 * 视图路由：URL 查询参数是这个单页应用唯一的导航状态。
 *
 * 抽成独立模块是为了让「链接怎么拼、参数怎么解析」有一份可测的真相；
 * 页面组件只负责调用 viewHref / routeStateFromLocation，不再自己拼字符串。
 */

export type View =
  | "readiness"
  | "projectInput"
  | "peopleInput"
  | "rulesInput"
  | "schedule"
  | "tasks"
  | "export"
  | "archive";

export type RuleUrlPanel = "draft" | "impact" | "evidence" | "simulation";
export type ScheduleFilter = "manual" | "issues" | null;

export type ProjectSchedulingStatus = "ready" | "missing_fields" | "excluded";
export type ProjectReadinessFilter = "all" | ProjectSchedulingStatus;
export type PersonSchedulingStatus = "ready" | "missing_fields" | "needs_capability" | "inactive";
export type PersonReadinessFilter = "all" | PersonSchedulingStatus;

export type ScheduleFilterState = {
  assignees: string[];
  personTypes: string[];
  customerTypes: Project["customerType"][];
  bizTypes: Project["bizType"][];
  checkTypes: Task["checkType"][];
};

export type RouteState = {
  rule?: string;
  panel?: RuleUrlPanel;
  filter?: ScheduleFilter;
  project?: string;
  task?: string;
  field?: string;
  section?: string;
  projectStatus?: ProjectReadinessFilter;
  personStatus?: PersonReadinessFilter;
  person?: string;
  run?: string;
  assignee?: string;
  personType?: string;
  customerType?: string;
  bizType?: string;
  checkType?: string;
};

export const viewOrder: View[] = [
  "readiness",
  "projectInput",
  "peopleInput",
  "rulesInput",
  "schedule",
  "tasks",
  "export",
  "archive"
];

export const viewLabels: Record<View, string> = {
  readiness: "首页",
  projectInput: "项目维护",
  peopleInput: "人员维护",
  rulesInput: "规则维护",
  schedule: "排期方案",
  tasks: "执行追踪",
  export: "导出中心",
  archive: "归档"
};

const viewIds = new Set<View>(viewOrder);
const rulePanelIds = new Set<RuleUrlPanel>(["draft", "impact", "evidence", "simulation"]);
const scheduleFilterIds = new Set<Exclude<ScheduleFilter, null>>(["manual", "issues"]);
const projectStatusIds = new Set<ProjectReadinessFilter>(["all", "ready", "excluded", "missing_fields"]);
const personStatusIds = new Set<PersonReadinessFilter>([
  "all",
  "ready",
  "needs_capability",
  "missing_fields",
  "inactive"
]);

/** RouteState 里除 view 之外、直接按同名查询参数透传的键。 */
const passthroughKeys = [
  "rule",
  "panel",
  "filter",
  "project",
  "task",
  "field",
  "section",
  "projectStatus",
  "personStatus",
  "person",
  "run",
  "assignee",
  "personType",
  "customerType",
  "bizType",
  "checkType"
] as const satisfies ReadonlyArray<keyof RouteState>;

export const viewHref = (view: View, params: RouteState = {}) => {
  const search = new URLSearchParams();
  if (view !== "readiness") search.set("view", view);
  for (const key of passthroughKeys) {
    const value = params[key];
    if (value) search.set(key, String(value));
  }
  const query = search.toString();
  return query ? `/?${query}` : "/";
};

export const viewFromLocation = (): View => {
  if (typeof window === "undefined") return "readiness";
  const url = new URL(window.location.href);
  const rawView = url.searchParams.get("view") ?? url.hash.replace(/^#/, "");
  return viewIds.has(rawView as View) ? (rawView as View) : "readiness";
};

export const routeStateFromLocation = (): RouteState => {
  if (typeof window === "undefined") return {};
  const url = new URL(window.location.href);
  const get = (key: string) => url.searchParams.get(key) ?? undefined;
  const rawPanel = get("panel");
  const rawFilter = get("filter");
  const rawProjectStatus = get("projectStatus");
  const rawPersonStatus = get("personStatus");
  return {
    rule: get("rule"),
    panel: rulePanelIds.has(rawPanel as RuleUrlPanel) ? (rawPanel as RuleUrlPanel) : undefined,
    filter: scheduleFilterIds.has(rawFilter as Exclude<ScheduleFilter, null>)
      ? (rawFilter as Exclude<ScheduleFilter, null>)
      : null,
    project: get("project"),
    task: get("task"),
    field: get("field"),
    section: get("section"),
    projectStatus: projectStatusIds.has(rawProjectStatus as ProjectReadinessFilter)
      ? (rawProjectStatus as ProjectReadinessFilter)
      : undefined,
    personStatus: personStatusIds.has(rawPersonStatus as PersonReadinessFilter)
      ? (rawPersonStatus as PersonReadinessFilter)
      : undefined,
    person: get("person"),
    run: get("run"),
    assignee: get("assignee"),
    personType: get("personType"),
    customerType: get("customerType"),
    bizType: get("bizType"),
    checkType: get("checkType")
  };
};
