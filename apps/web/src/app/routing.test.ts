import { afterEach, describe, expect, it, vi } from "vitest";
import {
  routeStateFromLocation,
  viewFromLocation,
  viewHref,
  viewLabels,
  viewOrder,
  type RouteState
} from "./routing.js";

/** 模拟浏览器地址栏。routing 之外的模块不依赖 window。 */
const atUrl = (href: string) => {
  vi.stubGlobal("window", { location: { href } } as unknown as Window & typeof globalThis);
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("view routing", () => {
  it("keeps the home view out of the query string", () => {
    expect(viewHref("readiness")).toBe("/");
    expect(viewHref("schedule")).toBe("/?view=schedule");
  });

  it("gives every navigable view a business label", () => {
    expect(viewOrder).toHaveLength(8);
    for (const view of viewOrder) expect(viewLabels[view]).toBeTruthy();
  });

  it("round-trips every route parameter through the URL", () => {
    const state: RouteState = {
      rule: "R15",
      panel: "impact",
      filter: "manual",
      project: "T07",
      task: "task_1",
      field: "memberCount",
      section: "issues",
      projectStatus: "missing_fields",
      personStatus: "needs_capability",
      person: "asset-001",
      run: "run_1",
      assignee: "asset-002",
      personType: "直租专员",
      customerType: "external",
      bizType: "leaseback",
      checkType: "onsite"
    };

    atUrl(`http://localhost${viewHref("rulesInput", state)}`);
    expect(viewFromLocation()).toBe("rulesInput");
    expect(routeStateFromLocation()).toEqual(state);
  });

  it("omits empty parameters rather than writing blank values", () => {
    expect(viewHref("schedule", { project: undefined, rule: "" })).toBe("/?view=schedule");
  });

  it("falls back to the home view for an unknown or missing view", () => {
    atUrl("http://localhost/?view=nope");
    expect(viewFromLocation()).toBe("readiness");
    atUrl("http://localhost/");
    expect(viewFromLocation()).toBe("readiness");
  });

  it("still accepts the legacy hash form of the view", () => {
    atUrl("http://localhost/#schedule");
    expect(viewFromLocation()).toBe("schedule");
  });

  it("drops enum parameters that are not valid values", () => {
    atUrl("http://localhost/?panel=bogus&filter=bogus&projectStatus=bogus&personStatus=bogus");
    const state = routeStateFromLocation();
    expect(state.panel).toBeUndefined();
    expect(state.projectStatus).toBeUndefined();
    expect(state.personStatus).toBeUndefined();
    // filter 用 null 表示「显式无筛选」，与 undefined 区分
    expect(state.filter).toBeNull();
  });

  it("returns an empty state during server rendering", () => {
    vi.stubGlobal("window", undefined);
    expect(viewFromLocation()).toBe("readiness");
    expect(routeStateFromLocation()).toEqual({});
  });
});
