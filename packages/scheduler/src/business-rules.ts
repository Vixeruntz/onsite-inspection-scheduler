import type { AssignmentPriorityKey, BusinessRuleItem, BusinessRuleOrder, DecisionLog, EnrichedDecisionLog, PolicyCitation, RuleEvidence, RuleImpactType } from "@inspection/domain";
import { ruleTagRefs } from "./tags.js";

const implementationDoc = "产品架构与工程实现说明书";
const policyDoc = "检查计划管理实施细则 CRL/ZC-2024-001-07";

const citation = (
  chapterTitle: string,
  articleNo: string,
  articleTitle: string,
  clauseLabel: string | null,
  excerpt: string,
  sourceDocument = policyDoc
): PolicyCitation => ({
  sourceDocument,
  chapterTitle,
  articleNo,
  articleTitle,
  clauseLabel,
  citationLabel: [chapterTitle, articleNo, articleTitle, clauseLabel].filter(Boolean).join(" · "),
  excerpt
});

const evidence = (
  id: string,
  policyCitation: PolicyCitation,
  interpretation: string
): RuleEvidence => ({
  id,
  sourceDocument: policyCitation.sourceDocument,
  sourceParagraph: policyCitation.citationLabel,
  policyCitation,
  sourceExcerpt: policyCitation.excerpt,
  interpretation
});

export const evidenceLibrary: RuleEvidence[] = [
  evidence(
    "EV-PLAN-CYCLE",
    citation("第三章 授信后检查操作细则", "第八条", "检查计划制定", null, "资产管理部于每年1月31日之前制定当年度授信后检查计划；于每年7月31日前制定新增项目的下半年检查计划。"),
    "系统按自然年度/半年度生成检查计划，半年度计划按检查要求减半。"
  ),
  evidence(
    "EV-IN-SCOPE",
    citation("第三章 授信后检查操作细则", "第九条、第十条", "一般风险业务与免检条件", null, "授信后检查只针对一般风险业务；当年度结清、当年新增且项目期限不超过1年的非不良类客户或项目可免除。"),
    "先判断项目是否纳入检查池，免检项目不继续计算频次。"
  ),
  evidence(
    "EV-CHECK-METHOD",
    citation("第三章 授信后检查操作细则", "第十一条", "授信后检查工作方式", null, "授信后检查可采取现场和非现场检查相结合的方式；非现场检查需要与现场检查时间错开。"),
    "现场和非现场是两条并行的检查方式，各自有独立的频次口径；系统按两条独立规则轴分别计算，并保证同项目两者时间错开。"
  ),
  evidence(
    "EV-OFFSITE-GENERAL",
    citation("第三章 授信后检查操作细则", "第十三条", "全面检查", "非现场检查", "内部客户不做非现场检查强制要求，其他类型客户每年进行一次非现场检查；不良类仅做现场检查要求。"),
    "非现场频次只看客户类型和风险分类，不看行业和敞口分档：内部客户不强制，不良类不做，其余客户每年一次。"
  ),
  evidence(
    "EV-OFFSITE-NPL",
    citation("第三章 授信后检查操作细则", "第十三条", "全面检查", "非现场检查", "对于风险分类为不良类客户，鉴于非现场检查已无法实质把握项目风险，仅做现场检查要求。"),
    "不良类客户优先于「其他类型客户每年一次」，不生成非现场任务；其现场频次另按第十三条（一）年度不少于 2 次执行。"
  ),
  evidence(
    "EV-OFFSITE-PARTY",
    citation("实操口径", "2026 年度检查计划", "集团/担保人检查对象的非现场归属", null, "2026 样表中 40 个集团检查对象和 2 个担保人检查对象的非现场检查次数均为 0，无一例外。"),
    "制度未明文。非现场核查手段（征信、中登网、被执行人、财报）针对具体法人主体，集团与担保人作为检查对象时由成员企业层面覆盖，避免重复计数。该口径待业务正式追认。"
  ),
  evidence(
    "EV-NPL",
    citation("第三章 授信后检查操作细则", "第十三条", "全面检查", "现场检查（一）不良类客户", "对于风险分类为不良类客户，现场检查按需进行，年度不少于2次。"),
    "不良类客户优先于普通客户分档判断，直接生成年度不少于两次现场检查。"
  ),
  evidence(
    "EV-EXTERNAL-TIERS",
    citation("第三章 授信后检查操作细则", "第十三条", "全面检查", "现场检查（二）1 外部客户及协同B类客户", "外部客户及协同B类客户依据风险敞口余额，分为大于3亿元、1至3亿元、3000万至1亿元、3000万元以下。"),
    "外部/协同B客户按风险敞口余额分档计算现场频次。"
  ),
  evidence(
    "EV-ENERGY",
    citation(
      "第三章 授信后检查操作细则",
      "第十三条",
      "全面检查",
      "现场检查（二）1 能源环保项目",
      "能源环保项目符合以下要求，风险敞口余额不超过3亿元，可免除现场检查：1）已并网、项目存续期超过3年且近3年还款正常；2）已并网、能够进行实时监控、进行账户监管且近3年还款正常；3）已并网、近6个月能提供电费结算单和发票等佐证发电量无重大下降情况、进行账户监管且近3年还款正常。如项目风险敞口余额大于3亿元，则需每年进行1次现场检查。"
    ),
    "三组条件并列，满足任意一组即免现场。制度只写「免除现场检查」，非现场不在豁免范围内。字段缺失不阻断导入、冻结和发布，但会在规则可用性看板中提示无法判断。"
  ),
  evidence(
    "EV-HOSPITAL",
    citation("业务反馈", "2026-06-29", "医疗健康项目", null, "医疗健康项目按风险敞口余额5000万元分档：大于5000万元安排1次现场，小于等于5000万元不生成现场任务。"),
    "医疗健康覆盖公立医院和民营医院，不再沿用公立医院6000万元旧口径。"
  ),
  evidence(
    "EV-GROUP",
    citation("第三章 授信后检查操作细则", "第十三条", "全面检查", "集团客户", "符合集团客户合并管理的集团需至少有两个以上存量客户；旗下存量客户数大于3时每年2次，否则每年1次。"),
    "集团客户按合并管理口径和旗下存量客户数确定现场频次。"
  ),
  evidence(
    "EV-INTERNAL-COLLABA-WARNING",
    citation("第三章 授信后检查操作细则", "第十三条", "全面检查", "集团内部、协同A与预警客户", "集团内部客户原则上不进行强制要求；协同A类客户现场检查不做要求；出现预警信号按方案及时安排检查。"),
    "内部、协同A和预警客户按制度单独处理，不进入普通外部客户分档。"
  ),
  evidence(
    "EV-MANUAL-INCREASE",
    citation("第三章 授信后检查操作细则", "第十四条", "酌情增减检查次数", null, "资产管理部负责人有权根据项目风险情况、项目进度等情况酌情增减项目现场、非现场检查次数。"),
    "酌情增减属于人工决策，应通过覆写和审批留痕完成。"
  ),
  evidence(
    "EV-FACTORING-SCOPE",
    citation("第一章 总则", "第三条", "业务适用范围", null, "本细则所规范的业务范围包括融资租赁、商业保理及其他可能给公司带来信用风险敞口暴露、实质为授信的债权类业务。"),
    "保理业务继续作为业务类型标签展示，当前频次不再作为独立规则阻断，按客户类型和敞口分档判断。"
  ),
  evidence(
    "EV-CONFIRMED-DEVIATION",
    citation(
      "业务确认",
      "2026-08-16",
      "偏离制度条文的口径追认",
      null,
      "以下三条以现行口径为准：① 集团存量≤3 且敞口>10亿元每年 2 次现场（制度无对应条文）；② 检查计划以项目为单位制定（制度第八条写「以客户为检查单位」）；③ 集团与担保人检查对象不做非现场（制度未明文，依据 2026 样表 42/42 实操惯例）。"
    ),
    "这三条不是缺陷，是业务已正式确认的偏离。系统按现行口径执行，并在制度依据中如实标注其权威来源为业务确认而非制度条文。"
  ),
  evidence(
    "EV-RULE-GAP",
    citation("产品架构与工程实现说明书", "红线要求", "待补口径发布前处理", null, "命不中频次规则标记待规则补全，发布前必须处理；待人工事项单独留痕。", implementationDoc),
    "当前制度替换后，仅集团存量等必要字段缺失阻断发布；用户自行配置事项作为待办留痕。"
  )
];

/**
 * 制度写明「以资产管理部要求为准」或「资产管理部负责人酌情增减」的口径，其待办
 * 统一由资产管理部负责人确认；内部客户与协同A的「部门确认」归业务部门。
 */
const confirmOwnerRoles: Record<string, BusinessRuleItem["confirmOwnerRole"]> = {
  R15: "asset_management_head",
  P7: "asset_management_head",
  R1: "asset_management_head",
  R3: "business_department",
  R4: "business_department",
  N3: "business_department",
  "OFF-3": "business_department",
  "OFF-4": "business_department"
};

const rule = (
  order: number,
  businessOrderGroup: string,
  technicalRuleId: string,
  businessTitle: string,
  businessCondition: string,
  businessOutcome: string,
  evidenceRefs: string[],
  systemAction: BusinessRuleItem["systemAction"],
  publishImpact: BusinessRuleItem["publishImpact"],
  impactType: RuleImpactType,
  assignmentPriority?: AssignmentPriorityKey[]
): BusinessRuleItem => ({
  id: `BR-${technicalRuleId}`,
  order,
  businessOrderGroup,
  technicalRuleId,
  businessTitle,
  businessCondition,
  businessOutcome,
  evidenceRefs,
  tagRefs: ruleTagRefs[technicalRuleId] ?? [],
  impactType,
  assignmentPriority,
  confirmOwnerRole: confirmOwnerRoles[technicalRuleId],
  systemAction,
  publishImpact
});

const groups: Array<Omit<BusinessRuleOrder, "items"> & { itemIds: string[] }> = [
  {
    id: "G1",
    title: "先判断是否纳入检查计划",
    description: "低风险、已结清、当年新增短期限等项目先排除，只有入池项目才继续计算频次。",
    order: 1,
    itemIds: ["IN-1", "IN-2", "IN-3", "IN-5"]
  },
  {
    id: "G2",
    title: "特殊要求优先处理",
    description: "逾期、不良、预警、资产部负责人酌情增减等事项优先进入专项或人工处理。",
    order: 2,
    itemIds: ["R1", "R0", "P7"]
  },
  {
    id: "G3",
    title: "风险优先",
    description: "不良类客户风险最高，优先于普通客户类型和敞口分档。",
    order: 3,
    itemIds: ["R2"]
  },
  {
    id: "G4",
    title: "客户类型明确口径",
    description: "内部客户和协同A客户按制度直接处理，不进入外部/协同B分档。",
    order: 4,
    itemIds: ["R3", "R4"]
  },
  {
    id: "G5",
    title: "行业与集团专项",
    description: "能源环保、医疗健康、集团客户等专项口径优先于通用敞口分档。",
    order: 5,
    itemIds: ["R5", "R6", "R7", "P5", "R13", "R8", "R9"]
  },
  {
    id: "G6",
    title: "外部及协同B敞口分档",
    description: "普通外部客户和协同B客户按计划时剩余风险敞口余额分档。",
    order: 6,
    itemIds: ["R10", "R11", "R12", "R15"]
  },
  {
    id: "G7",
    title: "制度未量化口径",
    description: "制度写明由用户自行配置或部门确认的事项，进入待人工处理，不阻断规则发布。",
    order: 7,
    itemIds: ["R1", "R3", "R4", "R15", "P7"]
  },
  {
    id: "G8",
    title: "当年新增项目计划",
    description: "4月和7月生成新增项目检查计划，按授信开始日窗口和计划时剩余风险敞口判断。",
    order: 8,
    itemIds: ["N1", "N2", "N3"]
  },
  {
    id: "G9",
    title: "非现场检查口径（独立于现场）",
    description:
      "制度第十三条把非现场单列一节，只按检查对象类型、风险分类和客户类型判断，不看行业和敞口分档。因此非现场频次与现场频次各自独立命中规则。",
    order: 9,
    itemIds: ["OFF-1", "OFF-2", "OFF-3", "OFF-4", "OFF-5"]
  }
];

const items = [
  rule(10, "G1", "IN-1", "低风险无敞口不纳入", "项目无风险敞口或剩余敞口为0。", "不纳入本期授信后检查计划。", ["EV-IN-SCOPE"], "exclude", "can_publish", "exclude"),
  rule(20, "G1", "IN-2", "当年度结清项目免检", "项目当年度已经结清。", "免除后续检查要求。", ["EV-IN-SCOPE"], "exclude", "can_publish", "exclude"),
  rule(30, "G1", "IN-3", "当年新增短期限项目免检", "当年新增且项目期限不超过1年，且无公司特殊要求。", "免除本期授信后检查。", ["EV-IN-SCOPE"], "exclude", "can_publish", "exclude"),
  rule(40, "G1", "IN-5", "一般风险业务进入检查池", "风险授信敞口大于0，且未命中免检情形。", "继续进入频次判断。", ["EV-IN-SCOPE", "EV-PLAN-CYCLE"], "covered", "can_publish", "frequency"),
  rule(50, "G2", "R1", "预警客户按处理方案安排", "客户出现预警信号。", "不默认生成固定检查任务，由部门确认是否安排检查。", ["EV-INTERNAL-COLLABA-WARNING"], "manual", "manual_needed", "method_manual"),
  rule(55, "G2", "R0", "逾期项目现场优先", "是否逾期字段为是。", "年度安排2次现场检查，不安排非现场检查。", ["EV-NPL"], "covered", "can_publish", "frequency", ["maintainer", "ownership_group", "healthcare_default", "direct_default", "capability", "load_balance"]),
  rule(60, "G2", "P7", "资产部负责人酌情增减", "资产部负责人要求按项目风险或进度增减检查次数。", "走人工配置并保留操作依据，不阻断发布。", ["EV-MANUAL-INCREASE"], "manual", "manual_needed", "method_manual"),
  rule(70, "G3", "R2", "不良类客户现场优先", "五级分类为次级、可疑、损失。", "年度不少于2次现场检查，不安排非现场检查。", ["EV-NPL"], "covered", "can_publish", "frequency", ["maintainer", "ownership_group", "capability", "load_balance"]),
  rule(80, "G4", "R3", "内部客户部门确认", "客户类型为集团内部客户。", "不默认生成检查任务，进入部门确认是否检查的待办。", ["EV-INTERNAL-COLLABA-WARNING"], "manual", "manual_needed", "method_manual"),
  rule(90, "G4", "R4", "协同A客户部门确认", "客户类型为协同A。", "不默认生成检查任务，进入部门确认是否检查的待办。", ["EV-INTERNAL-COLLABA-WARNING"], "manual", "manual_needed", "method_manual"),
  rule(100, "G5", "R5", "能源环保满足条件免现场", "能源环保项目，敞口不超过3亿元，已并网且近三年还款正常，并满足以下任意一组：① 项目存续期超过3年；② 实时监控且账户监管；③ 近6个月能提供电费结算单发票且账户监管。", "免除现场检查；非现场不在豁免范围内，仍按每年一次执行。能源字段缺失只提示，不阻断发布。", ["EV-ENERGY"], "covered", "can_publish", "frequency"),
  rule(110, "G5", "R6", "医疗健康小额项目", "医疗健康项目，风险敞口余额小于等于5000万元。", "不生成现场检查任务。", ["EV-HOSPITAL"], "covered", "can_publish", "frequency", ["maintainer", "ownership_group", "healthcare_default", "direct_default", "load_balance"]),
  rule(120, "G5", "R7", "医疗健康大额项目", "医疗健康项目，风险敞口余额大于5000万元。", "年度安排1次现场检查，不安排非现场检查。", ["EV-HOSPITAL"], "covered", "can_publish", "frequency", ["maintainer", "ownership_group", "healthcare_default", "direct_default", "load_balance"]),
  rule(150, "G5", "R8", "集团客户存量大于3每年两次", "客户类型为集团，且旗下存量客户数大于3。", "每年2次现场检查，不安排非现场检查。", ["EV-GROUP"], "covered", "can_publish", "frequency", ["maintainer", "ownership_group", "capability", "load_balance"]),
  rule(160, "G5", "R9", "集团客户存量不超过3每年一次", "客户类型为集团，且旗下存量客户数不超过3。", "每年1次现场检查，不安排非现场检查。", ["EV-GROUP"], "covered", "can_publish", "frequency", ["maintainer", "ownership_group", "capability", "load_balance"]),
  rule(170, "G5", "P5", "集团存量数据待补齐", "检查对象为集团客户，但 member_count（旗下我司存量客户数）字段缺失。", "制度已有频次口径；需补齐集团旗下存量客户数后自动计算。", ["EV-GROUP", "EV-RULE-GAP"], "rule_gap", "blocks_publish", "publish_block", ["ownership_group", "load_balance"]),
  rule(180, "G5", "R13", "集团客户小存量大敞口每年两次", "客户类型为集团，旗下存量客户数不超过3，但风险敞口余额大于10亿元。", "每年2次现场检查，不安排非现场检查。", ["EV-GROUP", "EV-CONFIRMED-DEVIATION"], "covered", "can_publish", "frequency", ["maintainer", "ownership_group", "capability", "load_balance"]),
  rule(200, "G6", "R10", "外部/协同B大额敞口检查", "外部或协同B客户，风险敞口余额大于3亿元。", "全年2次现场检查，并原则上安排1次非现场检查。", ["EV-EXTERNAL-TIERS"], "covered", "can_publish", "frequency", ["maintainer", "ownership_group", "healthcare_default", "direct_default", "capability", "load_balance"]),
  rule(210, "G6", "R11", "外部/协同B中额敞口检查", "外部或协同B客户，风险敞口余额大于1亿元且不超过3亿元。", "每年1次现场检查，并原则上安排1次非现场检查。", ["EV-EXTERNAL-TIERS"], "covered", "can_publish", "frequency", ["maintainer", "ownership_group", "healthcare_default", "direct_default", "capability", "load_balance"]),
  rule(220, "G6", "R12", "外部/协同B较小敞口检查", "外部或协同B客户，风险敞口余额大于3000万元且不超过1亿元。", "每年1次现场检查，并原则上安排1次非现场检查。", ["EV-EXTERNAL-TIERS"], "covered", "can_publish", "frequency", ["maintainer", "ownership_group", "healthcare_default", "direct_default", "capability", "load_balance"]),
  rule(230, "G6", "R15", "外部/协同B小额人工配置", "外部或协同B客户，风险敞口余额小于等于3000万元。", "由用户自行配置本年是否检查、检查类型、次数和负责人。", ["EV-EXTERNAL-TIERS", "EV-MANUAL-INCREASE"], "manual", "manual_needed", "method_manual", ["maintainer", "ownership_group", "healthcare_default", "direct_default", "capability", "load_balance"]),
  rule(300, "G8", "N1", "新增大额项目当年现场检查", "一季度或上半年新增项目，非集团，计划时剩余风险敞口大于3亿元。", "当年安排1次现场检查，不默认安排非现场检查。", ["EV-PLAN-CYCLE", "EV-EXTERNAL-TIERS"], "covered", "can_publish", "frequency", ["healthcare_default", "maintainer", "ownership_group", "direct_default", "capability", "load_balance"]),
  rule(310, "G8", "N2", "新增小额项目本年不安排", "一季度或上半年新增项目，非集团，计划时剩余风险敞口小于等于3亿元。", "本年度不自动安排检查。", ["EV-PLAN-CYCLE"], "exclude", "can_publish", "exclude"),
  rule(320, "G8", "N3", "集团新增项目人工确认", "新增项目为集团检查对象。", "不自动套用新增简化规则，进入部门确认或补充集团存量数据。", ["EV-PLAN-CYCLE", "EV-GROUP"], "manual", "manual_needed", "method_manual", ["ownership_group", "maintainer", "load_balance"]),
  rule(400, "G9", "OFF-1", "集团/担保人不做非现场", "检查对象类型为集团或担保人。", "不生成非现场检查任务，由旗下成员企业的非现场检查覆盖。", ["EV-OFFSITE-PARTY", "EV-CONFIRMED-DEVIATION"], "covered", "can_publish", "frequency"),
  rule(410, "G9", "OFF-2", "不良类客户仅做现场", "风险分类为次级、可疑或损失。", "不生成非现场检查任务，现场检查另按年度不少于 2 次执行。", ["EV-OFFSITE-NPL"], "covered", "can_publish", "frequency"),
  rule(420, "G9", "OFF-3", "内部客户非现场不强制", "客户类型为集团内部客户。", "不默认生成非现场任务，由部门确认本年是否安排。", ["EV-OFFSITE-GENERAL"], "manual", "manual_needed", "method_manual"),
  rule(430, "G9", "OFF-4", "协同A非现场部门确认", "客户类型为协同A。", "不默认生成非现场任务，由部门确认本年是否安排。", ["EV-OFFSITE-GENERAL", "EV-MANUAL-INCREASE"], "manual", "manual_needed", "method_manual"),
  rule(440, "G9", "OFF-5", "其他类型客户每年一次非现场", "承租人检查对象，且非不良、非内部、非协同A。", "每年安排 1 次非现场检查，与现场检查时间错开。", ["EV-OFFSITE-GENERAL", "EV-CHECK-METHOD"], "covered", "can_publish", "frequency")
] satisfies BusinessRuleItem[];

const byId = new Map(items.map((item) => [item.technicalRuleId, item]));
const evidenceById = new Map(evidenceLibrary.map((evidence) => [evidence.id, evidence]));

export const businessRuleItems = items;

export const businessRuleOrders: BusinessRuleOrder[] = groups.map((group) => ({
  id: group.id,
  title: group.title,
  description: group.description,
  order: group.order,
  items: group.itemIds.map((id) => byId.get(id)).filter((item): item is BusinessRuleItem => Boolean(item))
}));

export const businessRuleByTechnicalId = (technicalRuleId: string | null | undefined) =>
  technicalRuleId ? byId.get(technicalRuleId) ?? null : null;

export const evidenceForRule = (technicalRuleId: string | null | undefined) => {
  const item = businessRuleByTechnicalId(technicalRuleId);
  if (!item) return [];
  return item.evidenceRefs.map((id) => evidenceById.get(id)).filter((evidence): evidence is RuleEvidence => Boolean(evidence));
};

export const enrichDecisionLog = (log: DecisionLog): EnrichedDecisionLog => {
  const businessRule = businessRuleByTechnicalId(log.ruleHit);
  return {
    ...log,
    businessRule,
    evidence: evidenceForRule(log.ruleHit)
  };
};

export const enrichDecisionLogs = (logs: DecisionLog[]) => logs.map(enrichDecisionLog);
