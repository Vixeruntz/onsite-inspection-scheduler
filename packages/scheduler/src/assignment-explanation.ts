import type { AssignmentPriorityKey } from "@inspection/domain";

/**
 * 「为什么这个检查分给这个人」。
 *
 * pickAssignee 返回的 basis 形如「A-1 同集团原维护人」，但决策日志此前只保留了
 * 前缀 A-1，于是「长期负责项目」「长期负责集团」「同集团原维护人」三种完全不同的
 * 依据在业务界面上被压成同一句话。业务最想知道的恰恰是这里的区别 —— 是继承了
 * 集团关系，还是沿用了原维护人，还是纯粹按负荷摊的。
 */

export type AssignmentBasisExplanation = {
  /** pickAssignee 返回的完整 basis */
  basis: string;
  /** 业务语言的一句话结论 */
  title: string;
  /** 为什么这样分 */
  why: string;
  /** 对应匹配链上的哪一步；负荷均衡等兜底为 null */
  priorityKey: AssignmentPriorityKey | null;
  /** 是否属于「没匹配上、需要人工指定」 */
  requiresManual: boolean;
};

const explanations: AssignmentBasisExplanation[] = [
  {
    basis: "A-1 长期负责项目",
    title: "该项目由此人长期负责",
    why: "人员档案里把这个项目列为长期负责范围，优先保持负责人稳定。",
    priorityKey: "ownership_project",
    requiresManual: false
  },
  {
    basis: "A-1 长期负责集团",
    title: "该集团由此人长期负责",
    why: "人员档案里把这个项目所属集团列为长期负责范围，集团内项目集中由同一人跟进。",
    priorityKey: "ownership_group",
    requiresManual: false
  },
  {
    basis: "A-1 同集团原维护人",
    title: "沿用同集团其他项目的维护人",
    why: "没有人声明长期负责这个集团，但集团内其他项目此前由此人维护，继承过来可以保持上下文连续。",
    priorityKey: "ownership_group",
    requiresManual: false
  },
  {
    basis: "A-1 长期负责集团缺失，需人工确认",
    title: "集团归属未维护，需人工指定",
    why: "该项目属于某个集团，但既没有人长期负责这个集团，也找不到同集团的原维护人。",
    priorityKey: "ownership_group",
    requiresManual: true
  },
  {
    basis: "A-2 新增医疗健康默认严浩",
    title: "新增医疗健康项目的默认负责人",
    why: "业务约定新增的医疗健康项目默认由严浩承接，优先于其他匹配方式。",
    priorityKey: "healthcare_default",
    requiresManual: false
  },
  {
    basis: "A-2 新增直租默认姚浩",
    title: "新增直租项目的默认负责人",
    why: "业务约定新增的直租项目默认由姚浩承接。",
    priorityKey: "direct_default",
    requiresManual: false
  },
  {
    basis: "A-2 直租专员",
    title: "命中直租专项能力",
    why: "项目业务类型是直租，匹配到标记了「直租专员」的人员。",
    priorityKey: "capability",
    requiresManual: false
  },
  {
    basis: "A-2 问题项目专员",
    title: "命中问题项目专项能力",
    why: "项目风险分类为不良类，匹配到标记了「问题项目专员」的人员。",
    priorityKey: "capability",
    requiresManual: false
  },
  {
    basis: "A-3 Excel原维护人",
    title: "沿用导入表里的原维护人",
    why: "没有更强的归属关系，沿用项目导入时填写的现场/非现场维护人。",
    priorityKey: "maintainer",
    requiresManual: false
  },
  {
    basis: "A-4 负荷参考",
    title: "按负荷均衡分配",
    why: "该项目没有命中任何归属关系或专项能力，因此在可用人员里挑当前现场任务最少的一位。",
    priorityKey: "load_balance",
    requiresManual: false
  },
  {
    basis: "上海分公司自检",
    title: "由上海分公司自行检查",
    why: "上海分公司的项目由其自行开展授信后检查，不占用资产管理部人员。",
    priorityKey: null,
    requiresManual: false
  },
  {
    basis: "未找到可用资产经理",
    title: "人员池为空，需人工指定",
    why: "当前人员池里没有可分派的人员，需要先确认人员版本或切换人员池。",
    priorityKey: null,
    requiresManual: true
  }
];

const byBasis = new Map(explanations.map((item) => [item.basis, item]));

export const assignmentBasisExplanations = explanations;

export const explainAssignmentBasis = (basis: string | null | undefined): AssignmentBasisExplanation => {
  const known = basis ? byBasis.get(basis.trim()) : undefined;
  if (known) return known;
  return {
    basis: basis ?? "未知",
    title: "人工指定负责人",
    why: "系统未给出自动匹配依据，需要业务人员确认负责人。",
    priorityKey: null,
    requiresManual: true
  };
};

/**
 * 匹配链走到第几步命中。业务反复问的是「为什么不是原维护人」，
 * 把命中位置显式说出来比只给结论更有解释力。
 */
export const assignmentChainPosition = (
  basis: string | null | undefined,
  priority: AssignmentPriorityKey[] | undefined
) => {
  const explanation = explainAssignmentBasis(basis);
  if (!priority?.length || !explanation.priorityKey) return null;
  const index = priority.indexOf(explanation.priorityKey);
  if (index < 0) return null;
  return { step: index + 1, totalSteps: priority.length, skipped: priority.slice(0, index) };
};

/** 匹配链各步的业务名称。 */
export const assignmentPriorityLabels: Record<AssignmentPriorityKey, string> = {
  ownership_project: "长期负责项目",
  ownership_group: "长期负责集团/同集团原维护人",
  healthcare_default: "医疗健康默认负责人",
  direct_default: "直租默认负责人",
  capability: "专项能力",
  maintainer: "存量项目原维护人",
  load_balance: "负荷均衡"
};
