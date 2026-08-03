import { describe, expect, it } from "vitest";
import type { Project } from "@inspection/domain";
import { nextPostSaveState } from "./use-project-draft.js";

/**
 * 保存后前进逻辑的契约。
 *
 * 这是补录队列的核心机制：填完一个字段保存后，要么继续前进到下一个待补项，
 * 要么提示去冻结项目池。抽屉与队列共用同一份判定，任何一方改动都会影响另一方。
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
    tagIds: [],
    ...patch
  }) as Project;

describe("nextPostSaveState · 保存后前进", () => {
  it("仍有待补字段时继续前进，并指出还缺什么", () => {
    const result = nextPostSaveState(project({ partyType: "group", memberCount: null }));
    expect(result.nextAction).toBe("continue_fields");
    expect(result.nextRequirement).not.toBeNull();
    expect(result.message).toContain("仍需补充");
    expect(result.message).toContain(result.nextRequirement!.label);
  });

  it("字段补齐后转为提示冻结项目池", () => {
    const result = nextPostSaveState(project());
    expect(result.nextAction).toBe("freeze_projects");
    expect(result.nextRequirement).toBeNull();
    expect(result.message).toContain("重新冻结项目池");
  });

  it("前进目标始终是当前第一个待补项，队列可据此连续推进", () => {
    const group = project({ partyType: "group", memberCount: null, isWarning: true, warningPlan: undefined });
    const first = nextPostSaveState(group);
    expect(first.nextRequirement).not.toBeNull();
    // 补掉第一个之后，应指向下一个而不是停在原地
    const patched = { ...group, [first.nextRequirement!.fieldNames[0]!]: 4 } as Project;
    const second = nextPostSaveState(patched);
    if (second.nextRequirement) {
      expect(second.nextRequirement.key).not.toBe(first.nextRequirement!.key);
    } else {
      expect(second.nextAction).toBe("freeze_projects");
    }
  });

  it("免检项目没有待补项，直接进入冻结提示", () => {
    const result = nextPostSaveState(project({ exposureBalance: 0 }));
    expect(result.nextAction).toBe("freeze_projects");
  });
});
