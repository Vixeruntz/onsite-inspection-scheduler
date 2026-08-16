import type { AssigneePoolMode, AssignmentPriorityKey, Person, Project } from "@inspection/domain";

const person = (
  id: string,
  name: string,
  pool: AssigneePoolMode[],
  specialTags: string[] = [],
  activeFrom: string | null = null,
  responsibilityRoles: string[] = ["asset_management_owner", "report_owner", "rectification_owner"]
): Person => ({
  id,
  name,
  baseCity: "深圳",
  dept: "资产管理部",
  specialTags,
  longTermGroupIds: [],
  longTermProjectIds: [],
  isActive: activeFrom ? activeFrom <= "2026-12-31" : true,
  activeFrom,
  activeTo: null,
  pool,
  responsibilityRoles,
  // 44 = 2026 年全年可用完整工作周数，即「不额外设限」。月度上限的旧数值来自
  // 「一次检查独占整周」的旧模型，与业务确认的「每周 2 个」不一致，业务尚未给出
  // 新数值，因此留空不参与判断（见 task-placer.ts 的 capacityOf）。
  annualOnsiteWeekCapacity: 44,
  offsiteTaskCapacity: 36,
  unavailableMonths: []
});

/**
 * 资产经理名单以《3、授信后检查计划相关.xlsx》汇总表为准 —— 那是唯一明确枚举现场
 * 维护人的材料，列了 6 人：林凡、徐珺、严浩、杨天荣、杨欣昂、姚浩。同文件说明
 * 「现有5名资产经理，预计今年7月起有7名」，故保留两名 7 月起生效的新增经理占位。
 *
 * 巫俊乐在 2026 样表里有现场检查记录但不在该汇总表内，判定为业务部门维护人而非资产
 * 经理，因此不在此名单；他仍会由 buildPeopleFromProjects 从样表维护人列生成。
 *
 * 「直租专员」只保留姚浩一人 —— 同文件写明「一名将主要负责直租项目检查」，而
 * pickAssignee 用 find 取第一个匹配，配两个人会让分派结果依赖数组顺序。
 */
export const assetPeople: Person[] = [
  person("asset-001", "徐珺", ["asset5", "asset7", "all26"], ["大湾区金融部客户检查"], null, [
    // 制度未量化口径的确认人角色（细则第十三条「以资产管理部要求为准」、第十四条酌情增减）
    "asset_management_head",
    "asset_management_owner",
    "report_owner",
    "rectification_owner"
  ]),
  person("asset-002", "姚浩", ["asset5", "asset7", "all26"], ["直租专员"]),
  person("asset-003", "杨天荣", ["asset5", "asset7", "all26"], ["北京分公司客户检查"]),
  person("asset-004", "林凡", ["asset5", "asset7", "all26"], ["问题项目专员", "上海分公司客户检查"]),
  person("asset-005", "杨欣昂", ["asset5", "asset7", "all26"], ["绿色金融部客户检查"]),
  person("asset-006", "新增经理A", ["asset7", "all26"], ["成都办事处客户检查"], "2026-07-01"),
  // 浙江办事处在 2026 样表的业务部门取值里尚无项目，该标签暂时匹配不到任何项目。
  person("asset-007", "新增经理B", ["asset7", "all26"], ["浙江办事处客户检查"], "2026-07-01"),
  person("asset-008", "严浩", ["asset5", "asset7", "all26"], ["医院项目检查能力"])
];

export const buildPeopleFromProjects = (projects: Project[]) => {
  const names = new Set<string>();
  for (const project of projects) {
    if (project.onsiteMaintainerName) names.add(project.onsiteMaintainerName);
    if (project.offsiteMaintainerName) names.add(project.offsiteMaintainerName);
  }
  const samplePeople = [...names].sort((a, b) => a.localeCompare(b, "zh-CN")).map<Person>((name, index) => ({
    id: `sample-${String(index + 1).padStart(3, "0")}`,
    name,
    baseCity: "深圳",
    dept: "样表维护人",
    specialTags: [],
    longTermGroupIds: [],
    longTermProjectIds: [],
    isActive: true,
    activeFrom: null,
    activeTo: null,
    pool: ["sampleMaintainers", "businessSupport", "all26"],
    responsibilityRoles: ["business_owner", "business_support", "report_owner"],
    // 这些人是从样表的维护人列合成的，系统对他们的实际容量一无所知，
    // 因此不设年度/月度上限——凭空写一个数字会让排期无声地排不进去。
    offsiteTaskCapacity: 24,
    unavailableMonths: []
  }));

  const byName = new Map<string, Person>();
  for (const p of [...assetPeople, ...samplePeople]) {
    byName.set(p.name, {
      ...p,
      pool: [...new Set([...(byName.get(p.name)?.pool ?? []), ...p.pool])]
    });
  }
  return [...byName.values()];
};

export const peopleForMode = (people: Person[], mode: AssigneePoolMode) =>
  people.filter((person) => person.pool.includes(mode));

export type PickAssigneeResult = {
  person: Person | null;
  basis: string;
  alternatives: Person[];
  requiresManual?: boolean;
};

/**
 * 人员匹配优先级链（业务确认 2026-08-16）。
 *
 * 全系统只有这一份：scheduler 此前另有一份同名副本，两处一旦不同步，
 * 排期结果和界面解释就会对不上。
 *
 * 两点需要说明：
 *  - `ownership_project`（长期负责项目）此前**根本不在默认链里**，
 *    这一步从未执行过，人员档案里维护的长期负责项目形同虚设。
 *  - 业务给的是 7 步，其中「长期负责集团」和「同集团原维护人」合并为第 2 步
 *    ——先看长期负责集团标签，没有再回退到同集团原维护人。
 */
export const defaultAssignmentPriority: AssignmentPriorityKey[] = [
  "ownership_project",
  "ownership_group",
  "maintainer",
  "healthcare_default",
  "direct_default",
  "capability",
  "load_balance"
];

/** 业务部门归口标签的命名约定：`<业务部门>客户检查`。 */
export const deptSpecialtyTag = (dept: string) => `${dept}客户检查`;

const findDeptSpecialist = (pool: Person[], dept: string) => {
  const wanted = deptSpecialtyTag(dept.trim());
  return dept.trim() ? pool.find((person) => person.specialTags.includes(wanted)) ?? null : null;
};

export const pickAssignee = (
  project: Project,
  people: Person[],
  mode: AssigneePoolMode,
  onsiteLoad: Map<string, number>,
  priority: AssignmentPriorityKey[] = defaultAssignmentPriority,
  forceOwnershipMatch = false,
  groupMaintainer: Person | null = null
): PickAssigneeResult => {
  if (project.dept.includes("上海")) {
    return {
      person: null,
      basis: "上海分公司自检",
      alternatives: []
    };
  }

  const pool = peopleForMode(people, mode);
  const byName = new Map(pool.map((person) => [person.name, person]));

  const findByMaintainerId = () => {
    const ids = [project.onsiteMaintainerId, project.offsiteMaintainerId].filter((id): id is string => Boolean(id));
    return ids.map((id) => pool.find((person) => person.id === id)).find((person): person is Person => Boolean(person));
  };
  const findMaintainerByName = () => {
    const maintainerName = project.onsiteMaintainerName ?? project.offsiteMaintainerName;
    return maintainerName ? byName.get(maintainerName) ?? null : null;
  };
  const findNamedPerson = (name: string) => byName.get(name) ?? null;

  const sortedByLoad = () => [...pool].sort((a, b) => {
    const loadDiff = (onsiteLoad.get(a.id) ?? 0) - (onsiteLoad.get(b.id) ?? 0);
    return loadDiff || a.name.localeCompare(b.name, "zh-CN");
  });

  const forceOwnership = forceOwnershipMatch && priority.some((item) => item === "ownership_group");

  for (const item of priority.length ? priority : defaultAssignmentPriority) {
    if (item === "ownership_project") {
      const owner = pool.find((person) => person.longTermProjectIds.includes(project.id));
      if (owner) return { person: owner, basis: "A-1 长期负责项目", alternatives: pool.slice(0, 3) };
    }
    if (item === "ownership_group") {
      const owner = project.groupId ? pool.find((person) => person.longTermGroupIds.includes(project.groupId!)) : null;
      if (owner) return { person: owner, basis: "A-1 长期负责集团", alternatives: pool.slice(0, 3) };
      if (groupMaintainer) return { person: groupMaintainer, basis: "A-1 同集团原维护人", alternatives: pool.slice(0, 3) };
      if (forceOwnership && project.groupId) {
        return {
          person: null,
          basis: "A-1 长期负责集团缺失，需人工确认",
          alternatives: pool.slice(0, 3),
          requiresManual: true
        };
      }
    }
    if (item === "healthcare_default" && project.industry === "healthcare") {
      const owner = findNamedPerson("严浩");
      if (owner) return { person: owner, basis: "A-2 新增医疗健康默认严浩", alternatives: pool.slice(0, 3) };
    }
    if (item === "direct_default" && project.bizType === "direct_lease") {
      const owner = findNamedPerson("姚浩");
      if (owner) return { person: owner, basis: "A-2 新增直租默认姚浩", alternatives: pool.slice(0, 3) };
    }
    if (item === "capability") {
      if (project.bizType === "direct_lease") {
        const specialist = pool.find((person) => person.specialTags.includes("直租专员"));
        if (specialist) return { person: specialist, basis: "A-2 直租专员", alternatives: pool.slice(0, 3) };
      }
      if (project.isNpl) {
        const specialist = pool.find((person) => person.specialTags.includes("问题项目专员"));
        if (specialist) return { person: specialist, basis: "A-2 问题项目专员", alternatives: pool.slice(0, 3) };
      }
      // 业务部门归口标签形如「绿色金融部客户检查」，按项目的业务部门等值匹配。
      // 这些标签此前只能勾选、不参与任何匹配，等于维护了却不生效。
      const deptOwner = findDeptSpecialist(pool, project.dept);
      if (deptOwner) {
        return { person: deptOwner, basis: `A-2 ${project.dept}归口`, alternatives: pool.slice(0, 3) };
      }
    }
    if (item === "maintainer") {
      const maintainerById = findByMaintainerId();
      if (maintainerById) return { person: maintainerById, basis: "A-3 Excel原维护人", alternatives: pool.slice(0, 3) };
      const maintainerByName = findMaintainerByName();
      if (maintainerByName) return { person: maintainerByName, basis: "A-3 Excel原维护人", alternatives: pool.slice(0, 3) };
    }
    if (item === "load_balance") {
      const loadSorted = sortedByLoad();
      return {
        person: loadSorted[0] ?? null,
        basis: loadSorted[0] ? "A-4 负荷参考" : "未找到可用资产经理",
        alternatives: loadSorted.slice(1, 4),
        requiresManual: !loadSorted[0]
      };
    }
  }

  const loadSorted = sortedByLoad();
  return {
    person: loadSorted[0] ?? null,
    basis: loadSorted[0] ? "A-4 负荷参考" : "未找到可用资产经理",
    alternatives: loadSorted.slice(1, 4),
    requiresManual: !loadSorted[0]
  };
};
