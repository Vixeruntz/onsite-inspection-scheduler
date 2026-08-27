import { describe, expect, it } from "vitest";
import { createHolidayCalendar, holidayCalendarToInput, normalizeHolidayCalendarInput } from "./calendar.js";

/**
 * 手工录入的校验。
 *
 * 节假日录错的代价不是报错，而是把现场检查排进真实的假期而且毫无提示，
 * 所以宁可保存时严格拦下，也不要放进去之后再靠人发现。
 */

describe("法定节假日录入校验", () => {
  const input = (holidays: string[], makeUpWorkdays: string[] = [], year = 2027) =>
    normalizeHolidayCalendarInput({ year, holidays, makeUpWorkdays });

  it("去空白、去重、排序", () => {
    const result = input([" 2027-01-02 ", "2027-01-01", "2027-01-02", ""]);
    expect(result.holidays).toEqual(["2027-01-01", "2027-01-02"]);
    expect(result.invalid).toEqual([]);
  });

  it("格式不对的原样报出来，而不是悄悄丢掉", () => {
    const result = input(["2027-01-01", "2027/01/02", "元旦"]);
    expect(result.holidays).toEqual(["2027-01-01"]);
    expect(result.invalid).toEqual(["2027/01/02", "元旦"]);
  });

  it("格式对但日期不存在的也要拦下", () => {
    expect(input(["2027-02-30"]).invalid).toEqual(["2027-02-30"]);
  });

  it("录成别的年份要拦下——这是手工录入最常见的错", () => {
    const result = input(["2027-01-01", "2026-01-01"]);
    expect(result.holidays).toEqual(["2027-01-01"]);
    expect(result.invalid).toEqual(["2026-01-01"]);
  });

  it("同一天既是节假日又是补班要报出来，否则行为取决于判定顺序", () => {
    expect(input(["2027-02-14"], ["2027-02-14"]).overlap).toEqual(["2027-02-14"]);
  });

  it("补班日单独校验，不与节假日混在一起", () => {
    const result = input(["2027-02-15"], ["2027-02-13", "坏数据"]);
    expect(result.makeUpWorkdays).toEqual(["2027-02-13"]);
    expect(result.invalid).toEqual(["坏数据"]);
  });

  it("Set 与数组之间来回转换不丢数据", () => {
    const calendar = createHolidayCalendar(2027, ["2027-01-02", "2027-01-01"], ["2027-01-04"]);
    expect(holidayCalendarToInput(calendar)).toEqual({
      year: 2027,
      holidays: ["2027-01-01", "2027-01-02"],
      makeUpWorkdays: ["2027-01-04"]
    });
  });
});
