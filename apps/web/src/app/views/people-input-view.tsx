"use client";

/**
 * 人员维护页：排期人员池的字段维护、专项能力与产能。
 *
 * 人员是否「可参与排期」由字段完整度决定，抽屉按业务分节呈现缺什么，
 * 避免把一堆红叉丢给用户却不说明该补哪一段。
 */

import { ListFilter, Search, ShieldCheck, UserCog } from "lucide-react";
import { MetricAction, scrollToSectionElement } from "../ui/primitives";
import { PersonFieldSection, PersonPoolFilter, PersonSchedulingReadiness, personSchedulingReadiness, requirement, responsibilityRoleNames } from "../readiness";
import { WorkspaceRequest } from "../workspace-client";
import { readableApiError } from "../rule-drafts";
import { personResponsibilityLabels, poolDescriptions, poolLabels, poolOrder } from "../labels";
import { parseNumberList, personSpecialtyGroups } from "../schedule-model";
import { statusLabel } from "../../lib/demo";
import { syncPersonTags } from "@inspection/scheduler";
import { type AssigneePoolMode, type Person, type PlanningYearWorkspace, type Project, type SchedulingRun, type TagDefinition } from "@inspection/domain";
import { type PersonReadinessFilter, type PersonSchedulingStatus, type RouteState, viewHref } from "../routing";
import { useEffect, useMemo, useRef, useState } from "react";

import { PeopleView } from "./capacity-views";

export const personStatusChipClass = (status: PersonSchedulingStatus | undefined) =>
  status === "ready" ? "success-chip" : status === "missing_fields" ? "danger-chip" : status === "needs_capability" ? "warning-chip" : "";

export const personIssueLabels = (readiness: PersonSchedulingReadiness) =>
  readiness.fieldRequirements.length ? readiness.fieldRequirements.map((item) => item.label) : readiness.capabilityNotes;

export const personSectionNeedsAttention = (readiness: PersonSchedulingReadiness | null, section: PersonFieldSection) => {
  if (!readiness) return false;
  if (readiness.fieldRequirements.some((item) => item.section === section)) return true;
  if (section === "specialty" && readiness.capabilityNotes.includes("专项能力")) return true;
  if (section === "ownership" && readiness.capabilityNotes.includes("长期归属")) return true;
  return false;
};

export function CompactChipList({
  items,
  emptyText,
  chipClassName = "chip neutral-chip",
  emptyClassName = "chip warning-chip",
  limit = 2
}: {
  items: string[];
  emptyText: string;
  chipClassName?: string;
  emptyClassName?: string;
  limit?: number;
}) {
  const hasItems = items.length > 0;
  const visibleItems = (hasItems ? items : [emptyText]).slice(0, limit);
  const hiddenCount = Math.max(0, items.length - visibleItems.length);
  const title = hasItems ? items.join(" / ") : emptyText;
  return (
    <div className="chips compact-chips" title={title}>
      {visibleItems.map((item) => (
        <span className={hasItems ? chipClassName : emptyClassName} key={item}>{item}</span>
      ))}
      {hiddenCount ? <span className="chip overflow-chip">+{hiddenCount}</span> : null}
    </div>
  );
}

export function PeopleHandlingDrawer({
  open,
  person,
  readiness,
  validationMessage,
  onClose,
  onSave,
  onSaveAndValidate,
  onUpdate,
  onUpdatePool
}: {
  open: boolean;
  person: Person | null;
  readiness: PersonSchedulingReadiness | null;
  validationMessage: string;
  onClose: () => void;
  onSave: () => void;
  onSaveAndValidate: () => void;
  onUpdate: (patch: Partial<Person>) => void;
  onUpdatePool: (mode: AssigneePoolMode, selected: boolean) => void;
}) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = originalOverflow;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onClose]);

  if (!open || !person || !readiness) return null;
  const issueLabels = personIssueLabels(readiness);
  const statusClass = personStatusChipClass(readiness.status);
  const needsBasic = personSectionNeedsAttention(readiness, "basic");
  const needsAssignment =
    personSectionNeedsAttention(readiness, "schedule") ||
    personSectionNeedsAttention(readiness, "responsibility") ||
    personSectionNeedsAttention(readiness, "specialty");
  const needsOwnership = personSectionNeedsAttention(readiness, "ownership");
  const needsCapacity = personSectionNeedsAttention(readiness, "capacity");

  return (
    <div className="people-drawer-layer">
      <button className="people-drawer-backdrop" aria-label="关闭人员维护抽屉" onClick={onClose} type="button" />
      <aside className="people-handling-drawer" aria-label={`正在维护：${person.name || "未命名人员"}`} aria-modal="true" role="dialog">
        <header className="people-drawer-header">
          <div>
            <span>人员维护 · {readiness.participationLabel}</span>
            <label className="people-name-field">
              <span>人员姓名</span>
              <input className="search" value={person.name} onChange={(event) => onUpdate({ name: event.target.value })} placeholder="请输入人员姓名" />
            </label>
            <p>{person.dept || "部门待补"} · {person.baseCity || "城市待补"}</p>
          </div>
          <div className="inline-actions">
            <button className="button primary" onClick={onSaveAndValidate} type="button">保存并校验</button>
            <button className="button" onClick={onSave} type="button">保存</button>
            <button className="button" onClick={onClose} type="button">收起</button>
          </div>
        </header>
        <div className="people-drawer-summary">
          <span className={`chip ${statusClass}`}>{readiness.statusLabel}</span>
          <span className="chip">可匹配 {readiness.matchableProjectCount} 个项目</span>
          <span className="chip">年度现场容量 {person.annualOnsiteWeekCapacity ?? "待补"} 周</span>
        </div>
        {validationMessage ? <div className="action-message success">{validationMessage}</div> : null}
        <div className="people-drawer-body">
          {issueLabels.length ? (
            <div className="requirement-guide">
              <div>
                <strong>待补项</strong>
                <p>{readiness.fieldRequirements[0]?.reason ?? "补充专项能力或长期归属后，排期可优先匹配合适人员。"}</p>
              </div>
              <CompactChipList items={issueLabels} emptyText="已具备" chipClassName={readiness.fieldRequirements.length ? "chip danger-chip" : "chip warning-chip"} limit={4} />
            </div>
          ) : (
            <div className="requirement-guide success">
              <div>
                <strong>人员字段完整</strong>
                <p>已具备参与分派所需的人员池、职责、专项能力、长期归属和产能信息。</p>
              </div>
            </div>
          )}

          <details className={`policy-editor-section ${needsAssignment ? "active-requirement-section" : ""}`} open={needsAssignment || !issueLabels.length}>
            <summary className="policy-editor-heading"><span>分派条件</span><strong>人员池、制度职责、专项能力</strong></summary>
            <div className="drawer-field-group">
              <div>
                <h3>人员池</h3>
                <div className="check-chip-grid">
                  {poolOrder.map((mode) => {
                    const selected = person.pool.includes(mode);
                    return (
                      <label className="check-line compact" key={mode} title={poolDescriptions[mode]}>
                        <input type="checkbox" checked={selected} onChange={(event) => onUpdatePool(mode, event.target.checked)} />
                        {poolLabels[mode]}
                      </label>
                    );
                  })}
                </div>
              </div>
              <div>
                <h3>制度职责</h3>
                <div className="check-chip-grid">
                  {Object.entries(personResponsibilityLabels).map(([role, label]) => {
                    const selected = person.responsibilityRoles?.includes(role) ?? false;
                    return (
                      <label className="check-line compact" key={role}>
                        <input type="checkbox" checked={selected} onChange={(event) => {
                          const current = person.responsibilityRoles ?? [];
                          onUpdate({ responsibilityRoles: event.target.checked ? [...current, role] : current.filter((item) => item !== role) });
                        }} />
                        {label}
                      </label>
                    );
                  })}
                </div>
              </div>
              <div>
                <h3>专项能力</h3>
                {personSpecialtyGroups.map((group) => (
                  <div key={group.title} className="specialty-group">
                    <div className="specialty-group-heading">
                      <strong>{group.title}</strong>
                      <span className="muted">{group.hint}</span>
                    </div>
                    <div className="check-chip-grid">
                      {group.options.map(({ tag, matches }) => {
                        const selected = person.specialTags.includes(tag);
                        return (
                          <label className="check-line compact" key={tag} title={`会默认匹配：${matches}`}>
                            <input type="checkbox" checked={selected} onChange={(event) => onUpdate({ specialTags: event.target.checked ? [...person.specialTags, tag] : person.specialTags.filter((item) => item !== tag) })} />
                            <span>
                              {tag}
                              {selected ? <span className="muted specialty-match">默认匹配：{matches}</span> : null}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </details>

          <details className={`policy-editor-section ${needsOwnership ? "active-requirement-section" : ""}`} open={needsOwnership}>
            <summary className="policy-editor-heading"><span>长期归属</span><strong>维护匹配优先使用</strong></summary>
            <div className="form-grid">
              <label>长期负责项目编号<input className="search" value={person.longTermProjectIds.join(",")} onChange={(event) => onUpdate({ longTermProjectIds: event.target.value.split(",").map((item) => item.trim()).filter(Boolean) })} /></label>
              <label>长期负责集团编号<input className="search" value={person.longTermGroupIds.join(",")} onChange={(event) => onUpdate({ longTermGroupIds: event.target.value.split(",").map((item) => item.trim()).filter(Boolean) })} /></label>
            </div>
          </details>

          <details className={`policy-editor-section ${needsCapacity ? "active-requirement-section" : ""}`} open={needsCapacity}>
            <summary className="policy-editor-heading"><span>产能与不可用</span><strong>容量、月度上限和不可用月份</strong></summary>
            <div className="form-grid">
              <label>年度现场容量<input className="search" type="number" value={person.annualOnsiteWeekCapacity ?? 44} onChange={(event) => onUpdate({ annualOnsiteWeekCapacity: Number(event.target.value) })} /></label>
              <label>月度现场上限<input className="search" type="number" value={person.monthlyOnsiteLimit ?? 4} onChange={(event) => onUpdate({ monthlyOnsiteLimit: Number(event.target.value) })} /></label>
              <label>非现场任务容量<input className="search" type="number" value={person.offsiteTaskCapacity ?? 36} onChange={(event) => onUpdate({ offsiteTaskCapacity: Number(event.target.value) })} /></label>
              <label>不可用月份<input className="search" value={(person.unavailableMonths ?? []).join(",")} onChange={(event) => onUpdate({ unavailableMonths: parseNumberList(event.target.value) })} /></label>
            </div>
          </details>

          <details className={`policy-editor-section ${needsBasic ? "active-requirement-section" : ""}`} open={needsBasic}>
            <summary className="policy-editor-heading"><span>基础信息</span><strong>人员身份与生效状态</strong></summary>
            <div className="form-grid">
              <label>城市<input className="search" value={person.baseCity} onChange={(event) => onUpdate({ baseCity: event.target.value })} /></label>
              <label>部门<input className="search" value={person.dept} onChange={(event) => onUpdate({ dept: event.target.value })} /></label>
              <label>生效日<input className="search" type="date" value={person.activeFrom ?? ""} onChange={(event) => onUpdate({ activeFrom: event.target.value || null })} /></label>
              <label>失效日<input className="search" type="date" value={person.activeTo ?? ""} onChange={(event) => onUpdate({ activeTo: event.target.value || null })} /></label>
              <label className="check-line"><input type="checkbox" checked={person.isActive} onChange={(event) => onUpdate({ isActive: event.target.checked })} />有效人员</label>
            </div>
          </details>
        </div>
      </aside>
    </div>
  );
}

export function PeopleInputView({
  planning,
  run,
  people,
  projects,
  tagLibrary,
  routeState,
  request
}: {
  planning: PlanningYearWorkspace;
  run: SchedulingRun;
  people: Person[];
  projects: Project[];
  tagLibrary: TagDefinition[];
  routeState: RouteState;
  request: WorkspaceRequest;
}) {
  type PersonUpdateResponse = Person & {
    syncSummary?: {
      projectMaintainerRefs: number;
      taskAssigneeRefs: number;
      decisionLogRefs: number;
    };
  };
  const [poolFilter, setPoolFilter] = useState<PersonPoolFilter>(planning.rosterVersion.poolMode);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<PersonReadinessFilter>("all");
  const [selectedPerson, setSelectedPerson] = useState<Person | null>(null);
  const [isPeopleDrawerOpen, setIsPeopleDrawerOpen] = useState(false);
  const [validationMessage, setValidationMessage] = useState("");
  const [rosterMessage, setRosterMessage] = useState("");
  const tableSectionRef = useRef<HTMLElement | null>(null);
  const readinessByPerson = useMemo(
    () => new Map(people.map((person) => [person.id, personSchedulingReadiness(person, projects, poolFilter, planning.year)])),
    [people, projects, poolFilter, planning.year]
  );
  const peopleInPool = people.filter((person) => poolFilter === "all" || person.pool.includes(poolFilter));
  const readyPeople = peopleInPool.filter((person) => readinessByPerson.get(person.id)?.status === "ready");
  const inactivePeople = peopleInPool.filter((person) => readinessByPerson.get(person.id)?.status === "inactive");
  const missingFieldPeople = peopleInPool.filter((person) => readinessByPerson.get(person.id)?.status === "missing_fields");
  const capabilityPeople = peopleInPool.filter((person) => readinessByPerson.get(person.id)?.status === "needs_capability");
  const rows = useMemo(
    () =>
      people
        .filter((person) => (poolFilter === "all" ? true : person.pool.includes(poolFilter)))
        .filter((person) => (query ? `${person.name}${person.dept}${person.baseCity}${responsibilityRoleNames(person).join("")}${person.specialTags.join("")}`.includes(query) : true))
        .filter((person) => (statusFilter === "all" ? true : readinessByPerson.get(person.id)?.status === statusFilter))
        .sort((a, b) => a.name.localeCompare(b.name, "zh-CN")),
    [people, poolFilter, query, statusFilter, readinessByPerson]
  );
  const updateDraft = (patch: Partial<Person>) => {
    if (!selectedPerson) return;
    setSelectedPerson(syncPersonTags({ ...selectedPerson, ...patch }, tagLibrary));
  };
  const personSyncMessage = (summary?: PersonUpdateResponse["syncSummary"]) => {
    if (!summary) return "已保存。";
    if (summary.projectMaintainerRefs + summary.taskAssigneeRefs + summary.decisionLogRefs === 0) return "已保存。";
    return `已更新姓名，并同步 ${summary.projectMaintainerRefs} 个项目维护人引用、${summary.taskAssigneeRefs} 个排期任务负责人。`;
  };
  const saveDraft = async () => {
    if (!selectedPerson) return;
    if (!selectedPerson.name.trim()) {
      setValidationMessage("人员姓名不能为空。");
      setIsPeopleDrawerOpen(true);
      return;
    }
    try {
      const saved = await request<PersonUpdateResponse>(`/people/${selectedPerson.id}`, { method: "PATCH", body: JSON.stringify(selectedPerson) });
      setSelectedPerson(saved);
      setValidationMessage(personSyncMessage(saved.syncSummary));
      setIsPeopleDrawerOpen(true);
    } catch (error) {
      setValidationMessage(error instanceof Error ? error.message : "保存失败");
      setIsPeopleDrawerOpen(true);
    }
  };
  const saveDraftAndValidate = async () => {
    if (!selectedPerson) return;
    if (!selectedPerson.name.trim()) {
      setValidationMessage("人员姓名不能为空。");
      setIsPeopleDrawerOpen(true);
      return;
    }
    let saved: PersonUpdateResponse;
    try {
      saved = await request<PersonUpdateResponse>(`/people/${selectedPerson.id}`, { method: "PATCH", body: JSON.stringify(selectedPerson) });
    } catch (error) {
      setValidationMessage(error instanceof Error ? error.message : "保存失败");
      setIsPeopleDrawerOpen(true);
      return;
    }
    const readiness = personSchedulingReadiness(saved, projects, poolFilter, planning.year);
    setSelectedPerson(saved);
    setIsPeopleDrawerOpen(true);
    const syncMessage = personSyncMessage(saved.syncSummary);
    if (readiness.fieldRequirements.length) {
      setValidationMessage(`${syncMessage} 仍需补充：${readiness.missingFields.join("、")}`);
    } else if (readiness.status === "needs_capability") {
      setValidationMessage(`${syncMessage} 建议继续完善：${readiness.capabilityNotes.join("、")}`);
    } else if (!readiness.inSelectedPool) {
      setValidationMessage(`${syncMessage} 该人员不在当前人员池。`);
    } else if (!readiness.activeForYear) {
      setValidationMessage(`${syncMessage} 该人员未在本年度生效，暂不参与排期。`);
    } else {
      setValidationMessage(`${syncMessage} 人员字段完整，可排期；请重新确认人员信息。`);
    }
  };
  const addPerson = async () => {
    const person = await request<Person>("/people", { method: "POST", body: JSON.stringify({ name: "新增人员" }) });
    setSelectedPerson(person);
    setIsPeopleDrawerOpen(true);
    setValidationMessage("请补充人员基础信息、人员池、制度职责和产能字段。");
  };
  /**
   * 此前这里只有一行 await request(...)：没有提示、没有失败处理，
   * 点完之后界面上没有任何迹象，用户看到的就是「点了没反应」。
   * 失败时 promise 还是未捕获的。
   */
  const confirmRoster = async () => {
    setRosterMessage("");
    try {
      await request(`/planning-years/${planning.year}/people/versions/confirm`, { method: "POST" });
      setRosterMessage("人员信息已确认，准备闸门已按最新人员数据校验。");
    } catch (error) {
      setRosterMessage(error instanceof Error ? readableApiError(error.message) : "确认人员信息失败，请稍后重试。");
    }
  };
  const statusOptions: Array<{ value: PersonReadinessFilter; label: string }> = [
    { value: "all", label: "全部" },
    { value: "ready", label: "可排期" },
    { value: "missing_fields", label: "字段待补" },
    { value: "needs_capability", label: "待完善" },
    { value: "inactive", label: "未生效" }
  ];
  const poolOptions: Array<{ value: PersonPoolFilter; label: string }> = [
    { value: "all", label: "全部人员池" },
    ...poolOrder.map((mode) => ({ value: mode, label: poolLabels[mode] }))
  ];
  const overviewStats: Array<{
    label: string;
    value: number | string;
    tone: "" | "good" | "bad" | "warn";
    filter: PersonReadinessFilter;
    helperText: string;
    context?: boolean;
  }> = [
    { label: "可排期", value: readyPeople.length, tone: "good", filter: "ready", helperText: "筛选字段完整且可排期的人员" },
    { label: "待完善", value: capabilityPeople.length, tone: capabilityPeople.length ? "warn" : "good", filter: "needs_capability", helperText: "筛选需要完善专项能力或长期归属的人员" },
    { label: "字段待补", value: missingFieldPeople.length, tone: missingFieldPeople.length ? "bad" : "good", filter: "missing_fields", helperText: "筛选缺少排期必要字段的人员" },
    { label: "停用/未生效", value: inactivePeople.length, tone: inactivePeople.length ? "warn" : "good", filter: "inactive", helperText: "筛选本年度不可用人员" },
    { label: "当前人员池", value: poolFilter === "all" ? "全部人员池" : poolLabels[poolFilter], tone: "", filter: "all", helperText: "查看当前人员池下全部人员", context: true }
  ];
  const handleOverviewCardClick = (filter: PersonReadinessFilter) => {
    setQuery("");
    setStatusFilter(filter);
    if (typeof window !== "undefined") {
      window.history.pushState(null, "", viewHref("peopleInput", { personStatus: filter, section: "peopleTable" }));
    }
    scrollToSectionElement(tableSectionRef.current);
  };
  const selectedReadiness = selectedPerson ? personSchedulingReadiness(selectedPerson, projects, poolFilter, planning.year) : null;
  const updateDraftPool = (mode: AssigneePoolMode, selected: boolean) => {
    if (!selectedPerson) return;
    const nextPool = selected ? [...new Set([...selectedPerson.pool, mode])] : selectedPerson.pool.filter((item) => item !== mode);
    updateDraft({ pool: nextPool });
  };
  const openPersonEditor = (person: Person) => {
    setSelectedPerson(person);
    setIsPeopleDrawerOpen(true);
    setValidationMessage("");
    if (typeof window !== "undefined") {
      window.history.pushState(null, "", viewHref("peopleInput", { person: person.id, personStatus: statusFilter, section: "peopleTable" }));
    }
  };
  useEffect(() => {
    if (routeState.personStatus) {
      setQuery("");
      setStatusFilter(routeState.personStatus);
    }
    if (routeState.section === "peopleTable") {
      scrollToSectionElement(tableSectionRef.current);
    }
  }, [routeState.personStatus, routeState.section]);
  useEffect(() => {
    if (!routeState.person) return;
    const person = people.find((item) => item.id === routeState.person);
    if (person) openPersonEditor(person);
  }, [routeState.person, people]);
  const assetOwnerCount = peopleInPool.filter((person) => person.responsibilityRoles?.includes("asset_management_owner")).length;
  const specialtyCount = peopleInPool.filter((person) => person.specialTags.length > 0).length;

  return (
    <div className="stack">
      <section className="panel people-readiness-panel">
        <div className="section-title">
          <div>
            <h2>人员池准备中心</h2>
            <span>先处理待完善人员，再确认人员信息</span>
          </div>
          <div className="inline-actions">
            <button className="button" type="button" onClick={addPerson}>
              <UserCog size={15} />
              新增人员
            </button>
            <button className="button primary" type="button" onClick={confirmRoster}>
              <ShieldCheck size={15} />
              确认人员信息
            </button>
            {rosterMessage ? (
              <span className={`inline-result ${rosterMessage.includes("失败") ? "error" : "success"}`}>{rosterMessage}</span>
            ) : null}
          </div>
        </div>
        <div className="people-metrics">
          {overviewStats.map(({ label, value, tone, filter, helperText, context }) => (
            <MetricAction
              active={statusFilter === filter}
              className={`people-metric ${context ? "context-metric" : ""}`}
              href={viewHref("peopleInput", { personStatus: filter, section: "peopleTable" })}
              key={label}
              label={label}
              onClick={(event) => {
                event.preventDefault();
                handleOverviewCardClick(filter);
              }}
              tone={tone}
              title={helperText}
              value={value}
            />
          ))}
        </div>
        <div className="people-summary-strip">
          <span>共 {peopleInPool.length} 人</span>
          <span>资产主责 {assetOwnerCount} 人</span>
          <span>专项能力 {specialtyCount} 人</span>
          <span>{missingFieldPeople.length ? `字段待补 ${missingFieldPeople.length} 人` : "字段完整"}</span>
        </div>
      </section>
      <details className="context-panel">
        <summary>查看全队现场负荷</summary>
        <PeopleView run={run} />
      </details>

      <section className="panel people-list-panel" ref={tableSectionRef}>
        <div className="section-title">
          <div>
            <h2>人员列表</h2>
            <span>{rows.length} 名人员 · 当前筛选 {statusOptions.find((item) => item.value === statusFilter)?.label}</span>
          </div>
          <ListFilter size={18} color="#0f7578" />
        </div>
        <div className="filters">
          <label><Search size={14} /></label>
          <input className="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索姓名、部门或城市" />
          <select className="select" value={poolFilter} onChange={(event) => setPoolFilter(event.target.value as PersonPoolFilter)}>
            {poolOptions.map((option) => (
              <option value={option.value} key={option.value}>{option.label}</option>
            ))}
          </select>
          <select className="select" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as PersonReadinessFilter)}>
            {statusOptions.map((option) => (
              <option value={option.value} key={option.value}>{option.label}</option>
            ))}
          </select>
        </div>
        <div className="table-wrap">
          <table className="people-table">
            <thead>
              <tr>
                <th>人员</th>
                <th>排期状态</th>
                <th>分派条件</th>
                <th>关系匹配</th>
                <th>产能</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((person) => {
                const readiness = readinessByPerson.get(person.id) ?? personSchedulingReadiness(person, projects, poolFilter, planning.year);
                const statusClass = personStatusChipClass(readiness.status);
                const actionLabel = readiness.status === "missing_fields" ? "补充信息" : "编辑";
                const roleNames = responsibilityRoleNames(person);
                const issueLabels = personIssueLabels(readiness);
                return (
                  <tr key={person.id}>
                    <td>
                      <div className="project-name">{person.name || "未命名人员"}</div>
                      <div className="muted">{person.dept || "部门待补"} · {person.baseCity || "城市待补"}</div>
                    </td>
                    <td>
                      <span className={`chip ${statusClass}`}>{readiness.statusLabel}</span>
                      {issueLabels.length ? <CompactChipList items={issueLabels} emptyText="已具备" chipClassName={readiness.fieldRequirements.length ? "chip danger-chip" : "chip warning-chip"} limit={2} /> : null}
                    </td>
                    <td>
                      <div className="people-condition-stack">
                        <div><span>人员池</span><CompactChipList items={person.pool.map((mode) => poolLabels[mode])} emptyText="人员池待维护" chipClassName="chip neutral-chip" emptyClassName="chip danger-chip" /></div>
                        <div><span>职责</span><CompactChipList items={roleNames} emptyText="职责待维护" chipClassName="chip neutral-chip" emptyClassName="chip danger-chip" /></div>
                        <div><span>专项</span><CompactChipList items={person.specialTags} emptyText="待完善" chipClassName="chip neutral-chip" emptyClassName="chip warning-chip" /></div>
                      </div>
                    </td>
                    <td>
                      <div className="project-name">可匹配 {readiness.matchableProjectCount} 个项目</div>
                      <div className="muted">长期项目 {person.longTermProjectIds.length} / 长期集团 {person.longTermGroupIds.length}</div>
                    </td>
                    <td>
                      <div className="people-capacity-cell">
                        <strong>现场 {person.annualOnsiteWeekCapacity ?? "待补"} 周/年</strong>
                        <span>月上限 {person.monthlyOnsiteLimit ?? "待补"} · 非现场 {person.offsiteTaskCapacity ?? "待补"}</span>
                        <span>{readiness.availabilityLabel}</span>
                      </div>
                    </td>
                    <td><button className="button" type="button" onClick={() => openPersonEditor(person)}>{actionLabel}</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <PeopleHandlingDrawer
        open={isPeopleDrawerOpen}
        person={selectedPerson}
        readiness={selectedReadiness}
        validationMessage={validationMessage}
        onClose={() => setIsPeopleDrawerOpen(false)}
        onSave={() => void saveDraft()}
        onSaveAndValidate={() => void saveDraftAndValidate()}
        onUpdate={updateDraft}
        onUpdatePool={updateDraftPool}
      />
    </div>
  );
}
