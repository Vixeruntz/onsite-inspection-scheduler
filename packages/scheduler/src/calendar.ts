const iso = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

export type HolidayCalendar = {
  year: number;
  holidays: Set<string>;
  makeUpWorkdays: Set<string>;
};

export const createHolidayCalendar = (
  year: number,
  holidays: string[],
  makeUpWorkdays: string[] = []
): HolidayCalendar => ({
  year,
  holidays: new Set(holidays),
  makeUpWorkdays: new Set(makeUpWorkdays)
});

export const china2026HolidayCalendar = createHolidayCalendar(
  2026,
  [
    "2026-01-01",
    "2026-01-02",
    "2026-01-03",
    "2026-02-16",
    "2026-02-17",
    "2026-02-18",
    "2026-02-19",
    "2026-02-20",
    "2026-02-21",
    "2026-02-22",
    "2026-04-04",
    "2026-04-05",
    "2026-04-06",
    "2026-05-01",
    "2026-05-02",
    "2026-05-03",
    "2026-05-04",
    "2026-05-05",
    "2026-06-19",
    "2026-06-20",
    "2026-06-21",
    "2026-09-25",
    "2026-09-26",
    "2026-09-27",
    "2026-10-01",
    "2026-10-02",
    "2026-10-03",
    "2026-10-04",
    "2026-10-05",
    "2026-10-06",
    "2026-10-07"
  ],
  [
    "2026-02-14",
    "2026-02-28",
    "2026-05-09",
    "2026-09-20",
    "2026-10-10"
  ]
);

/**
 * 节假日日历是按年发布的数据（国务院每年公布），不是可以推导的规则。
 *
 * 排一个没有登记日历的年度是数据缺口，不能兜底：静默沿用别的年度会把现场检查
 * 排进真实的法定节假日，且不产生任何告警。因此这里只抛错，不回退。
 */
const holidayCalendarsByYear = new Map<number, HolidayCalendar>([
  [china2026HolidayCalendar.year, china2026HolidayCalendar]
]);

/** 缺少某年日历时抛出。带上 year，调用方可以据此提示「去补哪一年」而不是笼统报错。 */
export class MissingHolidayCalendarError extends Error {
  readonly year: number;

  constructor(year: number) {
    super(
      `缺少 ${year} 年法定节假日日历，无法排期。已登记年份：${supportedHolidayCalendarYears().join("、") || "无"}。` +
        "请先在年度准备中补充该年度的法定节假日与调休补班。"
    );
    this.name = "MissingHolidayCalendarError";
    this.year = year;
  }
}

export const registerHolidayCalendar = (calendar: HolidayCalendar) => {
  holidayCalendarsByYear.set(calendar.year, calendar);
  return calendar;
};

export const unregisterHolidayCalendar = (year: number) => holidayCalendarsByYear.delete(year);

export const supportedHolidayCalendarYears = () => [...holidayCalendarsByYear.keys()].sort((a, b) => a - b);

/** supportedHolidayCalendarYears 的别名，两条工作线各自用了一个名字，都保留以免调用方大面积改名。 */
export const listHolidayCalendarYears = supportedHolidayCalendarYears;

export const hasHolidayCalendar = (year: number) => holidayCalendarsByYear.has(year);

/**
 * 可 JSON 序列化的日历形态。
 *
 * HolidayCalendar 里是 Set，JSON.stringify 会把 Set 变成 {}——日历会静默变空，
 * 而排期照跑，只是把检查排进了法定节假日。所以进出快照一律走这两个函数，
 * 不要直接序列化 HolidayCalendar。
 */
export type HolidayCalendarInput = {
  year: number;
  holidays: string[];
  makeUpWorkdays: string[];
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** 逐条校验并归一：去空白、去重、排序，越界或格式不对的原样报出来。 */
export const normalizeHolidayCalendarInput = (input: HolidayCalendarInput) => {
  const invalid: string[] = [];
  const clean = (values: string[]) => {
    const kept = new Set<string>();
    for (const raw of values) {
      const value = raw.trim();
      if (!value) continue;
      // 既要格式对，也要真是个存在的日期（2026-02-30 格式对但不存在），
      // 还要落在本年度内——录错年份是手工录入最常见的错。
      const parsed = ISO_DATE.test(value) ? new Date(`${value}T00:00:00Z`) : null;
      const wellFormed = parsed && !Number.isNaN(parsed.getTime()) && iso(new Date(`${value}T00:00:00`)) === value;
      if (!wellFormed || Number(value.slice(0, 4)) !== input.year) {
        invalid.push(value);
        continue;
      }
      kept.add(value);
    }
    return [...kept].sort();
  };
  const holidays = clean(input.holidays);
  const makeUpWorkdays = clean(input.makeUpWorkdays);
  // 同一天既是节假日又是补班日，必然是录错了；放过去会让排期行为取决于判定顺序。
  const overlap = holidays.filter((date) => makeUpWorkdays.includes(date));
  return { year: input.year, holidays, makeUpWorkdays, invalid, overlap };
};

export const holidayCalendarToInput = (calendar: HolidayCalendar): HolidayCalendarInput => ({
  year: calendar.year,
  holidays: [...calendar.holidays].sort(),
  makeUpWorkdays: [...calendar.makeUpWorkdays].sort()
});

export const listHolidayCalendars = (): HolidayCalendarInput[] =>
  supportedHolidayCalendarYears().map((year) => holidayCalendarToInput(holidayCalendarsByYear.get(year)!));

export const resolveHolidayCalendar = (year: number): HolidayCalendar => {
  const calendar = holidayCalendarsByYear.get(year);
  if (!calendar) throw new MissingHolidayCalendarError(year);
  return calendar;
};

/** resolveHolidayCalendar 的别名，理由同 listHolidayCalendarYears。 */
export const holidayCalendarFor = resolveHolidayCalendar;

export const addDays = (date: Date, days: number) => {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
};

export const parseIsoDate = (value: string) => {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1);
};

export const formatIsoDate = (date: Date) => iso(date);

export const endOfFiveWorkdayWindow = (mondayIso: string) => formatIsoDate(addDays(parseIsoDate(mondayIso), 4));

export const eachMonday = (year: number) => {
  const result: string[] = [];
  let date = new Date(year, 0, 1);
  while (date.getDay() !== 1) {
    date = addDays(date, 1);
  }
  while (date.getFullYear() === year) {
    result.push(formatIsoDate(date));
    date = addDays(date, 7);
  }
  return result;
};

export const isWorkday = (date: Date, calendar: HolidayCalendar) => {
  const key = formatIsoDate(date);
  if (calendar.holidays.has(key)) return false;
  if (calendar.makeUpWorkdays.has(key)) return true;
  const day = date.getDay();
  return day >= 1 && day <= 5;
};

export const isCompleteWorkWeek = (mondayIso: string, calendar: HolidayCalendar) => {
  const monday = parseIsoDate(mondayIso);
  if (monday.getDay() !== 1) return false;
  for (let offset = 0; offset < 5; offset += 1) {
    if (!isWorkday(addDays(monday, offset), calendar)) return false;
  }
  return true;
};

export const availableWeeks = (year: number, calendar: HolidayCalendar = resolveHolidayCalendar(year)) =>
  eachMonday(year).filter((monday) => isCompleteWorkWeek(monday, calendar));

export const monthOf = (isoDate: string) => parseIsoDate(isoDate).getMonth() + 1;

export const halfOf = (isoDate: string) => (monthOf(isoDate) <= 6 ? "H1" : "H2");

export const monthsApart = (a: string, b: string) => {
  const da = parseIsoDate(a);
  const db = parseIsoDate(b);
  return Math.abs((da.getFullYear() - db.getFullYear()) * 12 + da.getMonth() - db.getMonth());
};

export const daysApart = (a: string, b: string) => {
  const diff = Math.abs(parseIsoDate(a).getTime() - parseIsoDate(b).getTime());
  return Math.floor(diff / 86_400_000);
};

export const yearsMonthsApart = (a: string, b: string) => {
  const da = parseIsoDate(a);
  const db = parseIsoDate(b);
  return (da.getFullYear() - db.getFullYear()) * 12 + da.getMonth() - db.getMonth();
};

export const sortWeeksNearMonth = (weeks: string[], targetMonth: number) =>
  [...weeks].sort((a, b) => {
    const da = Math.abs(monthOf(a) - targetMonth);
    const db = Math.abs(monthOf(b) - targetMonth);
    if (da !== db) return da - db;
    return a.localeCompare(b);
  });
