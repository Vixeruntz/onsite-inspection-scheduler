import { labelMaps, type Project, type Task } from "@inspection/domain";
import type { RouteState, ScheduleFilterState } from "./routing.js";

/**
 * 排期页筛选状态与 URL 之间的转换。
 *
 * 筛选条件要能通过链接分享（「把这几个待人工项目发给同事」），所以状态存在 URL 里。
 * 这一层负责序列化、反序列化和比较，不含任何 React。
 */

/** 「待人工」在负责人筛选里的取值 —— 它不是一个真实的人。 */
export const manualAssigneeFilterValue = "__manual__";

export const emptyScheduleFilterState: ScheduleFilterState = {
  assignees: [],
  personTypes: [],
  customerTypes: [],
  bizTypes: [],
  checkTypes: []
};

export const parseRouteList = (value?: string) =>
  value?.split(",").map((item) => item.trim()).filter(Boolean) ?? [];

export const scheduleFilterStateFromRoute = (routeState: RouteState): ScheduleFilterState => {
  const customerTypeIds = new Set(Object.keys(labelMaps.customerType));
  const bizTypeIds = new Set(Object.keys(labelMaps.bizType));
  const checkTypeIds = new Set(Object.keys(labelMaps.checkType));
  return {
    assignees: parseRouteList(routeState.assignee),
    personTypes: parseRouteList(routeState.personType),
    customerTypes: parseRouteList(routeState.customerType).filter((item): item is Project["customerType"] =>
      customerTypeIds.has(item)
    ),
    bizTypes: parseRouteList(routeState.bizType).filter((item): item is Project["bizType"] => bizTypeIds.has(item)),
    checkTypes: parseRouteList(routeState.checkType).filter((item): item is Task["checkType"] => checkTypeIds.has(item))
  };
};

export const scheduleFilterRouteParams = (
  filters: ScheduleFilterState
): Pick<RouteState, "assignee" | "personType" | "customerType" | "bizType" | "checkType"> => ({
  assignee: filters.assignees.length ? filters.assignees.join(",") : undefined,
  personType: filters.personTypes.length ? filters.personTypes.join(",") : undefined,
  customerType: filters.customerTypes.length ? filters.customerTypes.join(",") : undefined,
  bizType: filters.bizTypes.length ? filters.bizTypes.join(",") : undefined,
  checkType: filters.checkTypes.length ? filters.checkTypes.join(",") : undefined
});

export const scheduleFilterHasValue = (filters: ScheduleFilterState) =>
  filters.assignees.length > 0 ||
  filters.personTypes.length > 0 ||
  filters.customerTypes.length > 0 ||
  filters.bizTypes.length > 0 ||
  filters.checkTypes.length > 0;

export const sameScheduleFilterState = (a: ScheduleFilterState, b: ScheduleFilterState) =>
  a.assignees.join(",") === b.assignees.join(",") &&
  a.personTypes.join(",") === b.personTypes.join(",") &&
  a.customerTypes.join(",") === b.customerTypes.join(",") &&
  a.bizTypes.join(",") === b.bizTypes.join(",") &&
  a.checkTypes.join(",") === b.checkTypes.join(",");

export const toggleStringValue = <T extends string>(items: T[], value: T) =>
  items.includes(value) ? items.filter((item) => item !== value) : [...items, value];
