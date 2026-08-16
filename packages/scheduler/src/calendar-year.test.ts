import { describe, expect, it } from "vitest";
import {
  MissingHolidayCalendarError,
  availableWeeks,
  hasHolidayCalendar,
  listHolidayCalendarYears,
  registerHolidayCalendar,
  createHolidayCalendar,
  resolveHolidayCalendar
} from "./calendar.js";
import { generateRun } from "./scheduler.js";

/**
 * A2 · 跨年度节假日安排
 *
 * 此前 availableWeeks() 与 validateTasks() 都把 2026 日历作为默认参数，
 * 于是 2027 年排期会静默沿用 2026 的节假日，把检查排进春节、国庆，
 * 且不产生任何冲突告警。这类错误在业务上极难被发现。
 */
describe("A2 · 节假日日历按年度维护", () => {
  it("已维护 2026", () => {
    expect(hasHolidayCalendar(2026)).toBe(true);
    expect(listHolidayCalendarYears()).toContain(2026);
  });

  it("未维护的年度必须拒绝排期，而不是沿用上一年", () => {
    expect(hasHolidayCalendar(2031)).toBe(false);
    expect(() => resolveHolidayCalendar(2031)).toThrow(MissingHolidayCalendarError);
    // 合并两条工作线的实现后，报错文案统一为「缺少 X 年…已登记年份：…」，
    // 既说清缺哪一年，也告诉运维现在有哪些年份可用。
    expect(() => generateRun({ year: 2031, scope: "full_year" }, [])).toThrow(/缺少 2031 年法定节假日日历/);
    expect(() => generateRun({ year: 2031, scope: "full_year" }, [])).toThrow(/已登记年份：2026/);
  });

  it("登记后即可正常排期，且可用周按该年度日历计算", () => {
    const year = 2032;
    expect(hasHolidayCalendar(year)).toBe(false);
    registerHolidayCalendar(
      createHolidayCalendar(year, [`${year}-01-01`, `${year}-02-16`, `${year}-02-17`, `${year}-02-18`], [])
    );
    expect(hasHolidayCalendar(year)).toBe(true);
    expect(() => generateRun({ year, scope: "full_year" }, [])).not.toThrow();
    expect(availableWeeks(year).length).toBeGreaterThan(0);
  });

  it("不同年度的可用周不会互相串用", () => {
    const weeks2026 = availableWeeks(2026);
    expect(weeks2026.every((monday) => monday.startsWith("2026-"))).toBe(true);
  });
});
