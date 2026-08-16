import type { Person, Project, TagCoverageSummary, TagDefinition } from "@inspection/domain";
import { tagsForScope } from "@inspection/scheduler";

/**
 * 标签口径的展示层：把标签 id 翻译成业务能读懂的名字与分组。
 *
 * 标签是项目、人员、规则三侧共用的连接件，这里只做「怎么显示」，
 * 不做「怎么判定」——判定在 scheduler 侧。
 */

export const projectTagOptions = (tagLibrary: TagDefinition[]) => tagsForScope("project", tagLibrary);
export const personTagOptions = (tagLibrary: TagDefinition[]) => tagsForScope("person", tagLibrary);
export const ruleTagOptions = (tagLibrary: TagDefinition[]) => tagsForScope("rule", tagLibrary);

export const entityTagNames = (tagIds: string[] = [], tagLibrary: TagDefinition[]) => {
  const tagById = new Map(tagLibrary.map((tag) => [tag.id, tag]));
  return tagIds
    .map((id) => tagById.get(id))
    .filter((tag): tag is TagDefinition => Boolean(tag))
    .sort((a, b) => {
      const relationA = a.category === "ownership" ? 0 : 1;
      const relationB = b.category === "ownership" ? 0 : 1;
      return relationA - relationB || a.name.localeCompare(b.name, "zh-CN");
    })
    .map((tag) => tag.name);
};

export const projectTagNames = (project: Project, tagLibrary: TagDefinition[]) => entityTagNames(project.tagIds ?? [], tagLibrary);
export const personTagNames = (person: Person, tagLibrary: TagDefinition[]) => entityTagNames(person.tagIds ?? [], tagLibrary);

export const tagNamesByCategory = (
  tagIds: string[] = [],
  tagLibrary: TagDefinition[],
  hiddenCategories: Array<TagDefinition["category"]> = []
) => {
  const tagById = new Map(tagLibrary.map((tag) => [tag.id, tag]));
  const hiddenCategorySet = new Set(hiddenCategories);
  return tagIds
    .map((id) => tagById.get(id))
    .filter((tag): tag is TagDefinition => Boolean(tag))
    .filter((tag) => !hiddenCategorySet.has(tag.category))
    .reduce<Record<string, string[]>>((groups, tag) => {
      const label =
        tag.category === "ownership" ? "关系标签" :
        tag.category === "derived" ? "派生标签" :
        tag.category === "schedule_output" ? "输出标签" :
        ["customer_type", "risk", "industry", "business_type", "party", "special_condition"].includes(tag.category) ? "基础属性" :
        ["person_pool", "person_specialty"].includes(tag.category) ? "人员能力/池" :
        "其他标签";
      groups[label] = [...(groups[label] ?? []), tag.name];
      return groups;
    }, {});
};

export const relationTypeLabel: Record<TagCoverageSummary["relationPairs"][number]["type"], string> = {
  group: "集团归属",
  project: "项目长期归属",
  maintainer: "维护人身份"
};

export const relationStatusLabel: Record<TagCoverageSummary["relationPairs"][number]["status"], string> = {
  matched: "已闭合",
  project_only: "缺人员侧",
  person_only: "缺项目侧",
  missing: "缺失"
};
