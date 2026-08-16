import type { Project } from "@inspection/domain";

/**
 * 以客户为检查单位。
 *
 * 实施细则第八条：「检查计划以客户（联合承租人中为主债务人）为检查单位制定」。
 * 一个客户可能有多笔融资（多个项目），但检查频次是按客户算的 —— 外部客户 1–3 亿
 * 每年 1 次现场、其他类型客户每年 1 次非现场，说的都是「客户」而不是「每笔融资」。
 *
 * 因此频次在**客户**层面判定，任务落到该客户的代表项目上；同客户的其余项目不再
 * 重复生成任务，只留一条说明。这样一个客户有两笔融资时不会被排成双份检查。
 *
 * 注：2026 样表 304 行的商业伙伴名称 100% 唯一，即当前数据下客户与项目一一对应，
 * 启用聚合后输出与聚合前完全一致 —— 见 customers.test.ts 的逐字段一致断言。
 */

export type CustomerAggregate = {
  customerKey: string;
  customerName: string;
  projectIds: string[];
  /** 承载该客户全部检查任务的项目。 */
  representativeProjectId: string;
  /**
   * 用于频次判断的客户级项目视图：敞口取各笔融资之和，风险分类取最差，
   * 其余业务属性取代表项目。
   */
  aggregatedProject: Project;
};

export const customerKeyOf = (project: Project) => {
  const name = project.customerName?.trim() || project.name?.trim();
  return name || project.id;
};

const worseRiskGrade = (a: Project["riskGrade"], b: Project["riskGrade"]) => {
  const order: Project["riskGrade"][] = ["normal", "watch", "substandard", "doubtful", "loss"];
  return order.indexOf(a) >= order.indexOf(b) ? a : b;
};

/**
 * 代表项目：同客户中 id 最小的那个。必须是确定性的，否则同一份输入两次运行
 * 会把任务挂到不同项目上。
 */
const pickRepresentative = (projects: Project[]) =>
  [...projects].sort((a, b) => a.id.localeCompare(b.id))[0]!;

export const buildCustomerAggregates = (projects: Project[]): CustomerAggregate[] => {
  const byCustomer = new Map<string, Project[]>();
  for (const project of projects) {
    const key = customerKeyOf(project);
    byCustomer.set(key, [...(byCustomer.get(key) ?? []), project]);
  }

  return [...byCustomer.entries()].map(([customerKey, group]) => {
    const representative = pickRepresentative(group);
    const aggregatedProject: Project =
      group.length === 1
        ? representative
        : {
            ...representative,
            exposureBalance: group.reduce((sum, project) => sum + project.exposureBalance, 0),
            exposureInit: group.reduce((sum, project) => sum + project.exposureInit, 0),
            riskGrade: group.reduce<Project["riskGrade"]>(
              (worst, project) => worseRiskGrade(worst, project.riskGrade),
              "normal"
            ),
            isNpl: group.some((project) => project.isNpl),
            isWarning: group.some((project) => project.isWarning),
            isOverdue: group.some((project) => project.isOverdue),
            // 只要有一笔融资仍有敞口，客户就还需要检查
            isSettledThisYear: group.every((project) => project.isSettledThisYear),
            isNewWithin1y: group.every((project) => project.isNewWithin1y),
            manualFrequencyRequested: group.some((project) => project.manualFrequencyRequested)
          };

    return {
      customerKey,
      customerName: representative.customerName?.trim() || representative.name,
      projectIds: group.map((project) => project.id),
      representativeProjectId: representative.id,
      aggregatedProject
    };
  });
};

export type CustomerIndex = {
  aggregates: CustomerAggregate[];
  /** projectId -> 该项目所属客户 */
  byProjectId: Map<string, CustomerAggregate>;
  /** 该项目是否是本客户的任务承载者 */
  isRepresentative: (projectId: string) => boolean;
};

export const buildCustomerIndex = (projects: Project[]): CustomerIndex => {
  const aggregates = buildCustomerAggregates(projects);
  const byProjectId = new Map<string, CustomerAggregate>();
  for (const aggregate of aggregates) {
    for (const projectId of aggregate.projectIds) byProjectId.set(projectId, aggregate);
  }
  return {
    aggregates,
    byProjectId,
    isRepresentative: (projectId: string) => byProjectId.get(projectId)?.representativeProjectId === projectId
  };
};
