/**
 * 制度第十三条「全面检查」的条文层级树。
 *
 * 频次规则的优先级不是产品设计出来的，而是条文本身的层级结构决定的：
 *   - （一）不良类 与（二）非不良类 是显式二分，所以不良类根本进不到（二），
 *     也就永远碰不到医院分档；
 *   - 医院、能源、集团三项行业专项挂在「1、外部客户及协同B类客户」之下，
 *     所以内部客户（2）和协同A（3）同样碰不到医院分档。
 *
 * 业务多次误读为「系统漏了医疗的非现场」，因此把这棵树原样呈现出来，
 * 让优先级的来源可见，而不是让人去猜。
 */

export type PolicyClauseNode = {
  id: string;
  /** 条文里的编号，如「（二）」「1、」「（2）」 */
  marker: string;
  title: string;
  /** 该节点直接对应的规则 */
  ruleIds: string[];
  /** 一句话说明这个层级意味着什么 */
  note?: string;
  children?: PolicyClauseNode[];
};

export type PolicyClauseTree = {
  sourceDocument: string;
  articleNo: string;
  articleTitle: string;
  axes: Array<{
    checkType: "onsite" | "offsite";
    title: string;
    summary: string;
    nodes: PolicyClauseNode[];
  }>;
};

export const policyClauseTree: PolicyClauseTree = {
  sourceDocument: "检查计划管理实施细则 CRL/ZC-2024-001-07",
  articleNo: "第十三条",
  articleTitle: "全面检查",
  axes: [
    {
      checkType: "offsite",
      title: "非现场检查",
      summary: "只按检查对象类型、风险分类和客户类型判断，不看行业，也不看敞口分档。",
      nodes: [
        {
          id: "off-npl",
          marker: "第2段",
          title: "不良类客户仅做现场检查要求",
          ruleIds: ["OFF-2"],
          note: "不良类不生成非现场任务，优先于「其他类型客户每年一次」。"
        },
        {
          id: "off-internal",
          marker: "第1段",
          title: "内部客户不做非现场检查强制要求",
          ruleIds: ["OFF-3"],
          note: "由部门确认本年是否安排。"
        },
        {
          id: "off-others",
          marker: "第1段",
          title: "其他类型客户每年进行一次非现场检查",
          ruleIds: ["OFF-4", "OFF-5"],
          note: "协同A 按业务反馈改为人工确认，属已确认的偏离。"
        },
        {
          id: "off-party",
          marker: "实操口径",
          title: "集团/担保人检查对象不做非现场",
          ruleIds: ["OFF-1"],
          note: "制度未明文，依据 2026 样表 42/42 零例外，已业务追认。"
        }
      ]
    },
    {
      checkType: "onsite",
      title: "现场检查",
      summary: "先按不良/非不良二分，非不良类再按客户类型分支，行业专项只挂在外部及协同B之下。",
      nodes: [
        {
          id: "on-npl",
          marker: "（一）",
          title: "风险分类为不良类客户",
          ruleIds: ["R2"],
          note: "年度不少于 2 次。不良类在此终止，不再进入（二）的任何分档。"
        },
        {
          id: "on-normal",
          marker: "（二）",
          title: "非不良类客户",
          ruleIds: [],
          note: "按客户类型分成三支；行业专项只在第 1 支之下。",
          children: [
            {
              id: "on-external",
              marker: "1、",
              title: "外部客户及协同B类客户",
              ruleIds: ["R10", "R11", "R12", "R15"],
              note: "按风险敞口余额分档。",
              children: [
                {
                  id: "on-energy",
                  marker: "（1）",
                  title: "能源环保项目",
                  ruleIds: ["R5"],
                  note: "三组并列条件满足其一即免现场；敞口>3亿则每年 1 次。"
                },
                {
                  id: "on-hospital",
                  marker: "（2）",
                  title: "公立医院类项目",
                  ruleIds: ["R6", "R7"],
                  note: "业务已把口径改为医疗健康、按剩余敞口 5000 万分档。"
                },
                {
                  id: "on-group",
                  marker: "（3）",
                  title: "集团客户",
                  ruleIds: ["R8", "R9", "R13", "P5"],
                  note: "按旗下存量客户数判断；R13 为制度无依据的业务口径。"
                }
              ]
            },
            {
              id: "on-internal",
              marker: "2、",
              title: "集团内部客户",
              ruleIds: ["R3"],
              note: "原则上不强制。内部客户走这一支，因此不适用上面的行业专项。"
            },
            {
              id: "on-collab-a",
              marker: "3、",
              title: "协同A类客户",
              ruleIds: ["R4"],
              note: "现场检查不做要求。同样不适用行业专项。"
            }
          ]
        },
        {
          id: "on-overdue",
          marker: "业务反馈",
          title: "逾期项目",
          ruleIds: ["R0"],
          note: "制度没有「逾期」这一维度，此条来自 2026-06-29 业务反馈：逾期项目每年 2 次现场。"
        },
        {
          id: "on-warning",
          marker: "（三）",
          title: "出现预警信号的客户",
          ruleIds: ["R1"],
          note: "按预警信号处理方案及时安排现场或非现场检查。"
        },
        {
          id: "on-discretion",
          marker: "第十四条",
          title: "资产管理部负责人酌情增减",
          ruleIds: ["P7"],
          note: "属人工决策，通过覆写和审批留痕完成。"
        }
      ]
    }
  ]
};

/** 铺平成「规则 -> 它在条文树里的路径」，供规则详情展示归属。 */
export const policyClausePathByRule = (() => {
  const paths = new Map<string, string[]>();
  const walk = (nodes: PolicyClauseNode[], trail: string[]) => {
    for (const node of nodes) {
      const next = [...trail, `${node.marker} ${node.title}`];
      for (const ruleId of node.ruleIds) paths.set(ruleId, next);
      if (node.children) walk(node.children, next);
    }
  };
  for (const axis of policyClauseTree.axes) walk(axis.nodes, [axis.title]);
  return paths;
})();
