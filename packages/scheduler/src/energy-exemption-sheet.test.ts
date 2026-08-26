import type { Project } from "@inspection/domain";
import { describe, expect, it } from "vitest";
import { energyExemptionWorkbook } from "./energy-exemption-sheet.js";
import { satisfiesEnergyExemption } from "./rulesets.js";
import { demoProjects } from "./sample-data.js";

/**
 * 补录表要回答业务的一个问题：这个能源项目还差什么才能免现场？
 *
 * 最要紧的一条约束是「还差什么」不能自成一套判定。这段 R5 逻辑曾经在三个地方
 * 各写一份并且漂移过，所以这里专门有一条测试盯着：表上的结论必须和
 * satisfiesEnergyExemption 逐个项目一致。
 */

const energy = (overrides: Partial<Project>): Project => ({
  ...demoProjects.find((item) => item.id === "P001")!,
  id: "EN-1",
  name: "能源项目",
  groupId: null,
  groupName: null,
  partyType: "lessee",
  customerType: "external",
  industry: "energy",
  hospitalType: null,
  isNpl: false,
  isWarning: false,
  isSettledThisYear: false,
  isNewWithin1y: false,
  exposureBalance: 100_000_000,
  exposureInit: 100_000_000,
  creditStart: "2025-01-01",
  firstDrawdownDate: null,
  gridConnected: null,
  repayClean3y: null,
  accountMonitored: null,
  realtimeMonitored: null,
  powerBillEvidence6m: null,
  ...overrides
});

const sheetRows = (projects: Project[], options?: { includeSettled?: boolean }) =>
  energyExemptionWorkbook(projects, { referenceYear: 2026, ...options })[0]!.rows;

describe("能源豁免补录表", () => {
  it("只收能源环保且敞口不超过 3 亿的项目", () => {
    const rows = sheetRows([
      energy({ id: "EN-IN", exposureBalance: 300_000_000 }),
      energy({ id: "EN-OUT", exposureBalance: 300_000_001 }),
      energy({ id: "NOT-ENERGY", industry: "other" })
    ]);
    expect(rows.map((row) => row.项目编号)).toEqual(["EN-IN"]);
  });

  it("已经确认满足豁免的项目不必再收集，默认不出现在表上", () => {
    const settled = energy({ id: "EN-OK", gridConnected: true, repayClean3y: true, firstDrawdownDate: "2021-06-01" });
    expect(satisfiesEnergyExemption(settled, 2026)).toBe(true);
    expect(sheetRows([settled])).toHaveLength(0);
    // 复核整批时可以要求把已确认的也列出来
    const all = sheetRows([settled], { includeSettled: true });
    expect(all).toHaveLength(1);
    expect(all[0]!.当前判定).toBe("免现场检查");
    expect(all[0]!.还差什么).toBe("已满足豁免条件，本年免现场检查");
  });

  it("点名还要问哪几项，用业务说法而不是字段名", () => {
    // 实时监控已确认为「是」，只差账户监管这一项就能凑齐第 ② 组
    const row = sheetRows([energy({ gridConnected: true, repayClean3y: true, realtimeMonitored: true, powerBillEvidence6m: false })])[0]!;
    expect(row.还差什么).toBe("待确认：账户监管");
  });

  it("补齐也免不了的项目要明说，省得业务白跑一趟", () => {
    // 未并网是公共前提，不满足则三组条件都无从谈起
    const row = sheetRows([energy({ gridConnected: false })])[0]!;
    expect(row.还差什么).toBe("即使待确认项全部为「是」仍不满足豁免，按敞口分档安排现场检查");
  });

  it("五项都确认过、结论为不满足的，不再列为待确认", () => {
    const decided = energy({
      gridConnected: true,
      repayClean3y: true,
      accountMonitored: false,
      realtimeMonitored: false,
      powerBillEvidence6m: false
    });
    expect(sheetRows([decided])).toHaveLength(0);
    expect(sheetRows([decided], { includeSettled: true })[0]!.还差什么).toBe("已确认不满足豁免条件，按敞口分档安排现场检查");
  });

  it("表上的判定与 satisfiesEnergyExemption 逐条一致，不另起一套口径", () => {
    const projects = [
      energy({ id: "A", gridConnected: true, repayClean3y: true, firstDrawdownDate: "2021-06-01" }),
      energy({ id: "B", gridConnected: true, repayClean3y: true, realtimeMonitored: true, accountMonitored: true }),
      energy({ id: "C", gridConnected: true, repayClean3y: true, powerBillEvidence6m: true, accountMonitored: true }),
      energy({ id: "D", gridConnected: false, repayClean3y: true }),
      energy({ id: "E" })
    ];
    for (const row of sheetRows(projects, { includeSettled: true })) {
      const project = projects.find((item) => item.id === row.项目编号)!;
      expect(row.当前判定).toBe(satisfiesEnergyExemption(project, 2026) ? "免现场检查" : "不免");
    }
  });

  it("空白格子留空而不是写「待确认」，因为这张表是拿去填的", () => {
    const row = sheetRows([energy({ gridConnected: true })])[0]!;
    expect(row.并网情况).toBe("是");
    expect(row.账户监管).toBe("");
  });

  it("敞口大的排前面，先处理影响大的", () => {
    const rows = sheetRows([
      energy({ id: "SMALL", exposureBalance: 50_000_000 }),
      energy({ id: "BIG", exposureBalance: 280_000_000 })
    ]);
    expect(rows.map((row) => row.项目编号)).toEqual(["BIG", "SMALL"]);
  });

  it("附一张填表说明，业务拿到表能自己填完", () => {
    const [, instructions] = energyExemptionWorkbook([energy({})], { referenceYear: 2026 });
    expect(instructions!.name).toBe("填表说明");
    expect(instructions!.rows.some((row) => String(row.说明).includes("非现场检查不在豁免范围内"))).toBe(true);
  });
});
