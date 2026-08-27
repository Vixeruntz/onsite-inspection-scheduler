import { describe, expect, it } from "vitest";
import { WorkspaceService } from "./workspace.service.js";

/**
 * 操作人标识 —— 归属，不是鉴权。
 * 不校验身份、不拦截任何操作，只让审计留痕能记录是谁做的。
 * 接入企业身份后替换来源即可，这条链路不用重做。
 */
const ready = () => {
  const service = new WorkspaceService();
  const gap = service.summary().projects.find((p) => p.partyType === "group" && p.memberCount === null);
  if (gap) service.updateProject(gap.id, { memberCount: 4 });
  service.freezeProjects(2026);
  service.confirmRosterVersion(2026);
  return service;
};

describe("操作人标识", () => {
  it("默认标记为未标识，而不是伪造的 dev-user", () => {
    expect(new WorkspaceService().currentOperator()).toBe("未标识操作人");
  });

  it("空值与超长输入回落到未标识", () => {
    const service = new WorkspaceService();
    service.setOperator("   ");
    expect(service.currentOperator()).toBe("未标识操作人");
    service.setOperator("x".repeat(65));
    expect(service.currentOperator()).toBe("未标识操作人");
  });

  it("写入 run.createdBy / reviewedBy 与 DecisionLog.override.operator", () => {
    const service = ready();
    service.setOperator("张审计");

    const run = service.generateForPlanningYear(2026, "sampleMaintainers", "official");
    expect(run.createdBy).toBe("张审计");

    const manual = run.tasks.find((task) => task.status === "manual_needed");
    expect(manual).toBeDefined();
    const after = service.overrideTask(run.id, manual!.id, {
      field: "manualDisposition",
      value: "skip",
      reason: "本年不安排"
    });
    const overrides = after.decisionLogs.filter((log) => log.override);
    expect(overrides.at(-1)!.override!.operator).toBe("张审计");

    // 生成正式排期就是发布动作本身，所以定为正式的人应当当场记下来。
    expect(run.status).toBe("published");
    expect(run.reviewedBy).toBe("张审计");
  });
});
