import type { Person, Project, TagDefinition, Task } from "@inspection/domain";
import { labelMaps } from "@inspection/domain";
import {
  businessRuleOrders as fallbackBusinessRuleOrders,
  evidenceLibrary as fallbackEvidenceLibrary,
  evidenceForRule
} from "@inspection/scheduler";
import { businessFieldLabel, evidenceLabel, isManualTask } from "./labels";
import type { ScheduleFilterState } from "./routing";
import { manualAssigneeFilterValue } from "./schedule-filters";

/**
 * 排期页的选项与筛选模型。
 *
 * 这里回答两件事：筛选条里能选什么（选项来自标签库，不是硬编码枚举），
 * 以及一条任务/项目是否命中当前筛选。两者都是纯函数，可脱离 React 测试。
 */

export const projectResponsibilityOptions: Array<{ value: NonNullable<Project["primaryResponsibleDept"]>; label: string; hint: string }> = [
  { value: "asset_management", label: "资产管理部主责", hint: "负责主责范围内和非正常类客户检查计划执行" },
  { value: "business_department", label: "业务部门主责", hint: "业务部门负责其主责范围内客户检查计划执行" },
  { value: "joint", label: "资产主责/业务配合", hint: "资产管理部主责，业务部门配合执行和整改" }
];


/**
 * 专项能力分两类，业务含义完全不同：
 *  - 业务部门归口：按项目的「业务部门」字段匹配（样表里 6 个部门取值）；
 *  - 专业能力：按项目的业务类型或风险分类匹配。
 * 混在一个清单里维护，业务分不清哪个标签会命中什么项目。
 */
export const personSpecialtyGroups: Array<{
  title: string;
  hint: string;
  options: Array<{ tag: string; matches: string }>;
}> = [
  {
    title: "业务部门归口",
    hint: "按项目的「业务部门」字段匹配，对应制度第二章「确定不同客户检查工作的主责部门」。",
    options: [
      { tag: "大湾区金融部客户检查", matches: "业务部门为大湾区金融部的项目" },
      { tag: "北京分公司客户检查", matches: "业务部门为北京分公司的项目" },
      { tag: "上海分公司客户检查", matches: "业务部门为上海分公司的项目（该分公司通常自检）" },
      { tag: "绿色金融部客户检查", matches: "业务部门为绿色金融部的项目" },
      { tag: "成都办事处客户检查", matches: "业务部门为成都办事处的项目" },
      { tag: "浙江办事处客户检查", matches: "业务部门为浙江办事处的项目（2026 样表中暂无此部门项目）" }
    ]
  },
  {
    title: "专业能力",
    hint: "按项目的业务类型、风险分类或行业匹配，出现在人员匹配链的「专项能力」这一步。",
    options: [
      { tag: "直租专员", matches: "业务类型为直租的项目" },
      { tag: "问题项目专员", matches: "风险分类为不良类的项目" },
      { tag: "能源环保检查能力", matches: "行业为能源环保的项目" },
      { tag: "医院项目检查能力", matches: "行业为医疗健康的项目" },
      { tag: "集团客户检查能力", matches: "检查对象为集团的项目" },
      { tag: "非现场信息核查", matches: "非现场检查任务" },
      { tag: "租赁物现场检查", matches: "需核查租赁物的现场任务" }
    ]
  }
];

export const personSpecialtyOptions = [
  "直租专员",
  "问题项目专员",
  "能源环保检查能力",
  "医院项目检查能力",
  "集团客户检查能力",
  "大湾区金融部客户检查",
  "北京分公司客户检查",
  "上海分公司客户检查",
  "绿色金融部客户检查",
  "成都办事处客户检查",
  "浙江办事处客户检查",
  "非现场信息核查",
  "租赁物现场检查"
];
export const fallbackSchedulePersonTypeLabels = new Set(personSpecialtyOptions);
export const offsiteChannelOptions = ["征信系统", "中登网", "法院/被执行人查询", "财务报表", "电话访谈", "网络/媒体", "舆情监控"];
export const schedulePersonTypeLabelsFromTagLibrary = (tagLibrary: TagDefinition[]) => {
  const labels = tagLibrary
    .filter((tag) =>
      tag.active &&
      tag.category === "person_specialty" &&
      tag.scopes.includes("person") &&
      tag.scopes.includes("rule") &&
      tag.fieldBinding?.entity === "person" &&
      tag.fieldBinding.field === "specialTags"
    )
    .map((tag) => tag.name);
  return new Set(labels.length ? labels : [...fallbackSchedulePersonTypeLabels]);
};

export const isCustomerTypeValue = (value: unknown): value is Project["customerType"] =>
  typeof value === "string" && value in labelMaps.customerType;

export const isBizTypeValue = (value: unknown): value is Project["bizType"] =>
  typeof value === "string" && value in labelMaps.bizType;

export const businessRuleItemsForTag = (tagId: string) =>
  [...new Map(fallbackBusinessRuleOrders
    .flatMap((order) => order.items)
    .filter((item) => item.tagRefs.includes(tagId))
    .sort((a, b) => a.order - b.order)
    .map((item) => [item.technicalRuleId, item])).values()];

export const scheduleProjectTypeFallbackBasis: Record<string, string> = {
  "biz.leaseback": "基础业务类型，参与通用频次分档。",
  "biz.direct_lease": "直租业务优先匹配直租专员，影响人员分配。"
};

export const scheduleProjectTypeFallbackEvidence = fallbackEvidenceLibrary.find((item) => item.id === "EV-FACTORING-SCOPE");

export const scheduleProjectTypeFacetFromTag = (
  tag: TagDefinition,
  value: Project["customerType"] | Project["bizType"],
  kind: ScheduleProjectTypeFacet["kind"]
): ScheduleProjectTypeFacet => {
  const ruleItems = businessRuleItemsForTag(tag.id);
  const ruleLabels = ruleItems.length
    ? ruleItems.map((item) => `${item.technicalRuleId} ${item.businessTitle}`)
    : [scheduleProjectTypeFallbackBasis[tag.code] ?? tag.description];
  const evidenceLabels = [...new Set(ruleItems.flatMap((item) => evidenceForRule(item.technicalRuleId).map(evidenceLabel)))];
  if (!evidenceLabels.length && scheduleProjectTypeFallbackEvidence) {
    evidenceLabels.push(evidenceLabel(scheduleProjectTypeFallbackEvidence));
  }
  const sourceField = tag.fieldBinding?.field ? businessFieldLabel(tag.fieldBinding.field) : "项目标签";
  const tooltip = [
    `来源字段：${sourceField}`,
    `系统标签：${tag.name}（${tag.code}）`,
    `业务含义：${tag.description}`,
    `影响规则：${ruleLabels.join("；")}`,
    `制度依据：${evidenceLabels.join("；") || "业务标签库基础口径"}`
  ].join("\n");
  const badge =
    ruleItems.length ? [...new Set(ruleItems.map((item) => item.technicalRuleId))].slice(0, 3).join("/") :
    tag.code === "biz.direct_lease" ? "人员匹配" :
    "基础口径";
  return { kind, value, label: tag.name, badge, tooltip } as ScheduleProjectTypeFacet;
};

export const scheduleProjectTypeFacetsFromTagLibrary = (tagLibrary: TagDefinition[], projects: Project[]) => {
  const customerValues = new Set(projects.map((project) => project.customerType));
  const bizValues = new Set(projects.map((project) => project.bizType));
  const customerFacets = tagLibrary
    .filter((tag) =>
      tag.active &&
      tag.category === "customer_type" &&
      tag.scopes.includes("project") &&
      tag.scopes.includes("rule") &&
      tag.fieldBinding?.entity === "project" &&
      tag.fieldBinding.field === "customerType" &&
      isCustomerTypeValue(tag.fieldBinding.value) &&
      customerValues.has(tag.fieldBinding.value)
    )
    .map((tag) => scheduleProjectTypeFacetFromTag(tag, tag.fieldBinding!.value as Project["customerType"], "customerType"));
  const bizFacets = tagLibrary
    .filter((tag) =>
      tag.active &&
      tag.category === "business_type" &&
      tag.scopes.includes("project") &&
      tag.scopes.includes("rule") &&
      tag.fieldBinding?.entity === "project" &&
      tag.fieldBinding.field === "bizType" &&
      isBizTypeValue(tag.fieldBinding.value) &&
      bizValues.has(tag.fieldBinding.value)
    )
    .map((tag) => scheduleProjectTypeFacetFromTag(tag, tag.fieldBinding!.value as Project["bizType"], "bizType"));
  return [...customerFacets, ...bizFacets];
};

export const normalizeScheduleFiltersForPersonTypes = (filters: ScheduleFilterState, allowedPersonTypes: Set<string>): ScheduleFilterState => ({
  ...filters,
  personTypes: filters.personTypes.filter((type) => allowedPersonTypes.has(type))
});

export const personTypesForPerson = (person?: Person | null, allowedPersonTypes: Set<string> = fallbackSchedulePersonTypeLabels) =>
  person ? [...new Set(person.specialTags.filter((tag) => allowedPersonTypes.has(tag)))] : [];

export const personForTask = (task: Task, personById: Map<string, Person>, personByName: Map<string, Person>) =>
  (task.assigneeId ? personById.get(task.assigneeId) : undefined) ?? (task.assigneeName ? personByName.get(task.assigneeName) : undefined) ?? null;

export const assigneeDisplayNameForTask = (task: Task, personById: Map<string, Person>, personByName: Map<string, Person>) =>
  personForTask(task, personById, personByName)?.name ?? task.assigneeName ?? "待人工";

export const taskMatchesScheduleFilters = (
  task: Task,
  personById: Map<string, Person>,
  personByName: Map<string, Person>,
  filters: ScheduleFilterState,
  allowedPersonTypes: Set<string> = fallbackSchedulePersonTypeLabels
) => {
  if (filters.checkTypes.length && !filters.checkTypes.includes(task.checkType)) return false;
  if (filters.assignees.length) {
    const isManual = !task.assigneeName || isManualTask(task);
    const displayName = assigneeDisplayNameForTask(task, personById, personByName);
    const assigneeMatched =
      (filters.assignees.includes(manualAssigneeFilterValue) && isManual) ||
      (displayName !== "待人工" ? filters.assignees.includes(displayName) : false);
    if (!assigneeMatched) return false;
  }
  if (filters.personTypes.length) {
    const personTypes = personTypesForPerson(personForTask(task, personById, personByName), allowedPersonTypes);
    if (!filters.personTypes.some((type) => personTypes.includes(type))) return false;
  }
  return true;
};

export const projectMatchesScheduleFilters = (
  project: Project,
  tasks: Task[],
  personById: Map<string, Person>,
  personByName: Map<string, Person>,
  filters: ScheduleFilterState,
  allowedPersonTypes: Set<string> = fallbackSchedulePersonTypeLabels
) => {
  if (filters.customerTypes.length && !filters.customerTypes.includes(project.customerType)) return false;
  if (filters.bizTypes.length && !filters.bizTypes.includes(project.bizType)) return false;
  const needsTaskMatch = filters.assignees.length > 0 || filters.personTypes.length > 0 || filters.checkTypes.length > 0;
  return needsTaskMatch ? tasks.some((task) => taskMatchesScheduleFilters(task, personById, personByName, filters, allowedPersonTypes)) : true;
};

export const taskWithProjectMatchesScheduleFilters = (
  project: Project,
  task: Task,
  personById: Map<string, Person>,
  personByName: Map<string, Person>,
  filters: ScheduleFilterState,
  allowedPersonTypes: Set<string> = fallbackSchedulePersonTypeLabels
) => {
  if (filters.customerTypes.length && !filters.customerTypes.includes(project.customerType)) return false;
  if (filters.bizTypes.length && !filters.bizTypes.includes(project.bizType)) return false;
  return taskMatchesScheduleFilters(task, personById, personByName, filters, allowedPersonTypes);
};

export type ScheduleFilterOptions = {
  assignees: Array<{ value: string; label: string }>;
  personTypes: string[];
  projectTypes: ScheduleProjectTypeFacet[];
  checkTypes: Task["checkType"][];
};

export type ScheduleProjectTypeFacet =
  | {
      kind: "customerType";
      value: Project["customerType"];
      label: string;
      badge: string;
      tooltip: string;
    }
  | {
      kind: "bizType";
      value: Project["bizType"];
      label: string;
      badge: string;
      tooltip: string;
    };

/** 「不可排月份 / 不可用月份」输入框：把逗号分隔文本解析成 1~12 的月份号。 */
export const parseNumberList = (value: string) =>
  value.split(",").map((item) => Number(item.trim())).filter((item) => Number.isInteger(item) && item >= 1 && item <= 12);
