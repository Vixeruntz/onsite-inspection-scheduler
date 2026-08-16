import { describe, expect, it } from "vitest";
import type { Project } from "@inspection/domain";
import {
  coreProjectFieldSections,
  getProjectFieldRequirements,
  projectIsExempted,
  projectSavePayload,
  projectSchedulingReadiness,
  stockCountAffectsFrequency,
  validateProjectDraft
} from "./readiness.js";

/**
 * 项目字段判定层的行为契约（实现在 readiness.ts）。
 *
 * 这些函数此前埋在 8,000+ 行的 page.tsx 里、无法被测试触及。
 * 迁出后补上契约测试——补录队列与项目维护抽屉都依赖它们，
 * 一处改动会同时影响两条路径。
 */
const project = (patch: Partial<Project> = {}): Project =>
  ({
    id: "T99",
    name: "测试项目",
    dept: "资产管理部",
    customerType: "external",
    partyType: "single",
    industry: "manufacturing",
    exposureBalance: 160_000_000,
    creditStart: "2026-01-01",
    creditEnd: "2027-01-01",
    primaryResponsibleDept: "asset_management",
    isWarning: false,
    isNpl: false,
    isOverdue: false,
    isSettledThisYear: false,
    isNewWithin1y: false,
    companySpecialRequirement: false,
    memberCount: null,
    gridConnected: null,
    accountMonitored: null,
    repayClean3y: null,
    tagIds: ["tag-1"],
    ...patch
  }) as Project;

describe("project-fields 共享层", () => {
  it("字段齐备的项目没有待补要求", () => {
    expect(getProjectFieldRequirements(project())).toHaveLength(0);
    expect(projectSchedulingReadiness(project()).status).toBe("ready");
  });

  it("集团客户缺存量客户数时产生阻断级待补项", () => {
    const group = project({ partyType: "group", memberCount: null });
    expect(stockCountAffectsFrequency(group)).toBe(true);
    const requirements = getProjectFieldRequirements(group);
    const memberCount = requirements.find((item) => item.key === "memberCount");
    expect(memberCount).toBeDefined();
    expect(memberCount!.severity).toBe("block");
    expect(projectSchedulingReadiness(group).status).toBe("missing_fields");
  });

  it("能源豁免条件缺失是 warn，不阻断发布", () => {
    const energy = project({ industry: "energy", exposureBalance: 200_000_000 });
    const requirement = getProjectFieldRequirements(energy).find((item) => item.key === "energyExemption");
    expect(requirement).toBeDefined();
    expect(requirement!.severity).toBe("warn");
  });

  it("免检项目不参与字段就绪判断", () => {
    const exempted = project({ exposureBalance: 0 });
    expect(projectIsExempted(exempted)).toBe(true);
    expect(projectSchedulingReadiness(exempted).status).toBe("excluded");
  });

  it("每个待补项的 section 都在已知分区内", () => {
    const group = project({ partyType: "group", memberCount: null, primaryResponsibleDept: undefined });
    for (const item of getProjectFieldRequirements(group)) {
      expect([...coreProjectFieldSections, "schedule"]).toContain(item.section);
    }
  });

  it("保存载荷剔除 tagIds（标签由服务端按规则同步）", () => {
    expect(projectSavePayload(project()).tagIds).toBeUndefined();
    expect(projectSavePayload(project()).name).toBe("测试项目");
  });

  it("校验只覆盖计数字段：拒绝负数与小数，放行空值", () => {
    // 注意：本函数不校验必填项——必填由 getProjectFieldRequirements 负责，
    // 两者职责不同，抽取时保持原样未做合并。
    expect(validateProjectDraft(project({ memberCount: -1 }))).toContain("非负整数");
    expect(validateProjectDraft(project({ memberCount: 1.5 }))).toContain("非负整数");
    expect(validateProjectDraft(project({ memberCount: null }))).toBeNull();
    expect(validateProjectDraft(project({ memberCount: 4 }))).toBeNull();
  });
});
