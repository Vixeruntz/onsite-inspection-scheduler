import { describe, expect, it } from "vitest";
import type { ScheduleFilterState } from "./routing.js";
import {
  emptyScheduleFilterState,
  manualAssigneeFilterValue,
  parseRouteList,
  sameScheduleFilterState,
  scheduleFilterHasValue,
  scheduleFilterRouteParams,
  scheduleFilterStateFromRoute,
  toggleStringValue
} from "./schedule-filters.js";

describe("schedule filters", () => {
  it("round-trips a full filter state through route parameters", () => {
    const filters: ScheduleFilterState = {
      assignees: ["徐珺", manualAssigneeFilterValue],
      personTypes: ["直租专员"],
      customerTypes: ["external", "collab_b"],
      bizTypes: ["leaseback"],
      checkTypes: ["onsite", "offsite"]
    };
    expect(scheduleFilterStateFromRoute(scheduleFilterRouteParams(filters))).toEqual(filters);
  });

  it("emits no parameters for an empty filter state", () => {
    expect(scheduleFilterRouteParams(emptyScheduleFilterState)).toEqual({
      assignee: undefined,
      personType: undefined,
      customerType: undefined,
      bizType: undefined,
      checkType: undefined
    });
    expect(scheduleFilterHasValue(emptyScheduleFilterState)).toBe(false);
  });

  it("drops enum values the domain does not know, but keeps free-text ones", () => {
    const state = scheduleFilterStateFromRoute({
      customerType: "external,bogus",
      bizType: "bogus",
      checkType: "onsite,bogus",
      // 负责人和人员类型是自由文本，不做白名单校验
      assignee: "徐珺,查无此人",
      personType: "直租专员"
    });
    expect(state.customerTypes).toEqual(["external"]);
    expect(state.bizTypes).toEqual([]);
    expect(state.checkTypes).toEqual(["onsite"]);
    expect(state.assignees).toEqual(["徐珺", "查无此人"]);
    expect(state.personTypes).toEqual(["直租专员"]);
  });

  it("tolerates stray whitespace and empty segments in the URL", () => {
    expect(parseRouteList(" a , ,b ,")).toEqual(["a", "b"]);
    expect(parseRouteList(undefined)).toEqual([]);
    expect(parseRouteList("")).toEqual([]);
  });

  it("compares filter states by content, not identity", () => {
    const a: ScheduleFilterState = { ...emptyScheduleFilterState, assignees: ["徐珺"] };
    const b: ScheduleFilterState = { ...emptyScheduleFilterState, assignees: ["徐珺"] };
    const c: ScheduleFilterState = { ...emptyScheduleFilterState, assignees: ["姚浩"] };
    expect(sameScheduleFilterState(a, b)).toBe(true);
    expect(sameScheduleFilterState(a, c)).toBe(false);
  });

  it("toggles a value on and off", () => {
    expect(toggleStringValue(["a"], "b")).toEqual(["a", "b"]);
    expect(toggleStringValue(["a", "b"], "a")).toEqual(["b"]);
  });

  it("treats 待人工 as a selectable assignee even though nobody is named that", () => {
    const state = scheduleFilterStateFromRoute({ assignee: manualAssigneeFilterValue });
    expect(state.assignees).toEqual([manualAssigneeFilterValue]);
    expect(scheduleFilterHasValue(state)).toBe(true);
  });
});
