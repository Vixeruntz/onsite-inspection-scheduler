import type { Person, Project } from "@inspection/domain";
import { halfOf, monthOf, sortWeeksNearMonth } from "./calendar.js";

/**
 * 现场任务的时间放置。
 *
 * 抽成接口有两个目的：
 *  1. 把「选人」和「选时间」解耦——排期主流程只负责问「这个人这一周能不能接」，
 *     具体怎么挑周次是放置器的事；
 *  2. 为将来接约束求解器（Timefold / OR-Tools CP-SAT，员工排班的开源标杆）留替换点。
 *     现在的实现是贪心，把它换成求解器时主流程一行不用改。
 *
 * 注意：换求解器之前必须先有正确的时间占用模型。此前的模型假设「一次检查独占一个
 * 完整工作周」，而全年只有 44 个可用整周、真实计划要求主力资产经理 46 次——无解。
 * 求解器只会更快地告诉你无解。业务确认的作业强度是每人每周 2 个。
 */

export const DEFAULT_ONSITE_PER_WEEK = 2;

export type PlacementCapacity = {
  /** 同一周最多几个现场检查 */
  weeklyLimit: number;
  /** 同一自然月最多几个；null 表示业务未给出数值，不参与判断 */
  monthlyLimit: number | null;
  /** 全年最多占用几个不同的工作周；null 表示不限制 */
  annualWeekCapacity: number | null;
  /** 不可安排的月份（1-12） */
  unavailableMonths: number[];
};

export type OnsitePlacementRequest = {
  project: Project;
  assignee: Person | null;
  /** 期望锚定的月份 */
  targetMonth: number;
  /** 现场 2 次必须上下半年各一次（H-1） */
  halfRequirement: "H1" | "H2" | null;
  /** 每两年一次的项目，距上次现场满 24 个月之前不能排 */
  notBefore: string | null;
};

export type TaskPlacer = {
  /** 找一个可用的完整工作周；找不到返回 null（任务落为 unplaceable）。 */
  place: (request: OnsitePlacementRequest) => string | null;
  /** 确认占用。place 只查询不落位，避免「查到了但最终没用」污染容量。 */
  commit: (assigneeId: string | null, week: string) => void;
  /** 供冲突校验复用：该人的每周上限。 */
  weeklyLimitFor: (assigneeId: string | null) => number;
};

export const capacityOf = (person: Person | null): PlacementCapacity => ({
  weeklyLimit: person?.onsiteWeeklyLimit ?? DEFAULT_ONSITE_PER_WEEK,
  // 人员档案里的月度上限沿用旧模型（一次检查独占整周）时的数值，与「每周 2 个」
  // 的口径不一致。业务尚未给出新的月度数值，因此默认不参与判断。
  monthlyLimit: person?.monthlyOnsiteLimit ?? null,
  annualWeekCapacity: person?.annualOnsiteWeekCapacity ?? null,
  unavailableMonths: person?.unavailableMonths ?? []
});

const slotKey = (assigneeId: string | null, part: string) => `${assigneeId ?? "self"}:${part}`;

/**
 * 贪心放置：从锚定月份向两侧找最近的可用整周。
 * 确定性——同样的输入永远得到同样的排期，否则审计追溯没有意义。
 */
export const createGreedyTaskPlacer = (
  weeks: string[],
  options: { capacityFor?: (person: Person | null) => PlacementCapacity } = {}
): TaskPlacer => {
  const capacityFor = options.capacityFor ?? capacityOf;
  const perWeek = new Map<string, number>();
  const perMonth = new Map<string, number>();
  const occupiedWeeks = new Map<string, Set<string>>();

  const weeksUsedBy = (assigneeId: string | null) => {
    const key = slotKey(assigneeId, "weeks");
    const existing = occupiedWeeks.get(key);
    if (existing) return existing;
    const created = new Set<string>();
    occupiedWeeks.set(key, created);
    return created;
  };

  return {
    weeklyLimitFor: (assigneeId) => {
      // 冲突校验只有 assigneeId，拿不到 Person，用默认上限。
      void assigneeId;
      return DEFAULT_ONSITE_PER_WEEK;
    },
    place: ({ project, assignee, targetMonth, halfRequirement, notBefore }) => {
      void project;
      const capacity = capacityFor(assignee);
      const assigneeId = assignee?.id ?? null;
      const used = weeksUsedBy(assigneeId);

      for (const week of sortWeeksNearMonth(weeks, targetMonth)) {
        if (halfRequirement && halfOf(week) !== halfRequirement) continue;
        if (notBefore && week < notBefore) continue;

        const month = monthOf(week);
        if (capacity.unavailableMonths.includes(month)) continue;

        if ((perWeek.get(slotKey(assigneeId, week)) ?? 0) >= capacity.weeklyLimit) continue;

        if (capacity.monthlyLimit !== null && (perMonth.get(slotKey(assigneeId, `m${month}`)) ?? 0) >= capacity.monthlyLimit) {
          continue;
        }

        // 年度容量按「占用了多少个不同的工作周」计，与字段名一致。
        // 复用一个已占用的周不消耗新的容量。
        if (
          capacity.annualWeekCapacity !== null &&
          !used.has(week) &&
          used.size >= capacity.annualWeekCapacity
        ) {
          continue;
        }

        return week;
      }
      return null;
    },
    commit: (assigneeId, week) => {
      const weekSlot = slotKey(assigneeId, week);
      perWeek.set(weekSlot, (perWeek.get(weekSlot) ?? 0) + 1);
      const monthSlot = slotKey(assigneeId, `m${monthOf(week)}`);
      perMonth.set(monthSlot, (perMonth.get(monthSlot) ?? 0) + 1);
      weeksUsedBy(assigneeId).add(week);
    }
  };
};
