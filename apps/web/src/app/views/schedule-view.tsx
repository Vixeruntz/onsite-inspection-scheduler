"use client";

/**
 * 排期方案页：筛选条、人工待办队列、项目 × 决策矩阵、任务处理卡与决策抽屉。
 *
 * 排期结果本身是黑箱，所以这一页的重点是把每一格「为什么是这个安排」
 * 拆成可追溯的决策链：命中哪条规则、依据哪条制度、还差什么。
 */

import { labelMaps, type DecisionExplanation, type IssueBoard, type Person, type Project, type SchedulingRun, type TagDefinition, type Task } from "@inspection/domain";
import { conflictKey, createDecisionExplanations, explainAssignmentBasis } from "@inspection/scheduler";
import { AlertTriangle, CalendarDays, Check, ChevronRight, Download, ListFilter, Lock, Search, ShieldCheck, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { monthTaskClasses, projectStatus, stepStatus, tasksForProject } from "../../lib/demo";
import { businessRuleLabel, checkTypeText, citationLabel, compactDocName, isManualTask, manualDecisionBasis, runEditState, taskMissingItems, taskShortTitle, taskStatusLabel } from "../labels";
import { projectSchedulingReadiness } from "../readiness";
import { assigneeFormValueForTask, issuesByProject, matrixTaskStatusLabel, projectTodoSummary, taskArrangementStatus, taskWindowText, type ProjectTodo } from "../plan-status";
import { type RouteState, type ScheduleFilter, type ScheduleFilterState, type View } from "../routing";
import { readableApiError } from "../rule-drafts";
import { emptyScheduleFilterState, manualAssigneeFilterValue, sameScheduleFilterState, scheduleFilterHasValue, scheduleFilterRouteParams, scheduleFilterStateFromRoute, toggleStringValue } from "../schedule-filters";
import { assigneeDisplayNameForTask, normalizeScheduleFiltersForPersonTypes, personForTask, personTypesForPerson, projectMatchesScheduleFilters, schedulePersonTypeLabelsFromTagLibrary, scheduleProjectTypeFacetsFromTagLibrary, taskWithProjectMatchesScheduleFilters, type ScheduleFilterOptions } from "../schedule-model";
import { tagNamesByCategory } from "../tags";
import { AuditStrip, ProjectTodoCell, StatusDot, scrollToSectionElement } from "../ui/primitives";
import { WhatIfView } from "../views/capacity-views";
import { WorkspaceRequest } from "../workspace-client";

export function ScheduleFilterBar({
  filters,
  options,
  filterMode,
  projectCount,
  totalProjectCount,
  manualCount,
  totalManualCount,
  onChange,
  onToggleManual,
  onToggleIssues,
  onClear
}: {
  filters: ScheduleFilterState;
  options: ScheduleFilterOptions;
  filterMode: ScheduleFilter;
  projectCount: number;
  totalProjectCount: number;
  manualCount: number;
  totalManualCount: number;
  onChange: (filters: ScheduleFilterState) => void;
  onToggleManual: () => void;
  onToggleIssues: () => void;
  onClear: () => void;
}) {
  const hasFilters = scheduleFilterHasValue(filters);
  const update = (next: Partial<ScheduleFilterState>) => onChange({ ...filters, ...next });
  return (
    <div className={`schedule-filter-panel ${hasFilters || filterMode ? "has-active-filters" : ""}`}>
      <div className="schedule-filter-head">
        <div>
          <h3>筛选条件</h3>
          <span>已作用到下方列表：{projectCount} / 共 {totalProjectCount} 个项目 · 待人工 {manualCount} / 共 {totalManualCount} 个任务</span>
        </div>
        <div className="inline-actions">
          <button className={`button compact-button ${filterMode === "manual" ? "primary" : ""}`} onClick={onToggleManual} type="button">
            <ListFilter size={14} />
            只看待人工
          </button>
          <button className={`button compact-button ${filterMode === "issues" ? "primary" : ""}`} onClick={onToggleIssues} type="button">
            <AlertTriangle size={14} />
            只看异常
          </button>
          <button className="button compact-button" disabled={!hasFilters && !filterMode} onClick={onClear} type="button">
            清空筛选
          </button>
        </div>
      </div>
      <div className="schedule-filter-groups">
        <div className="schedule-filter-group">
          <span>人员姓名</span>
          <div className="schedule-filter-chips">
            {options.assignees.map((option) => (
              <button
                className={`schedule-filter-chip ${filters.assignees.includes(option.value) ? "active" : ""}`}
                key={option.value}
                onClick={() => update({ assignees: toggleStringValue(filters.assignees, option.value) })}
                type="button"
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
        <div className="schedule-filter-group">
          <span>人员类型</span>
          <div className="schedule-filter-chips">
            {options.personTypes.map((type) => (
              <button
                className={`schedule-filter-chip ${filters.personTypes.includes(type) ? "active" : ""}`}
                key={type}
                onClick={() => update({ personTypes: toggleStringValue(filters.personTypes, type) })}
                type="button"
              >
                {type}
              </button>
            ))}
            {!options.personTypes.length ? <span className="muted">当前任务未命中规则人员类型标签</span> : null}
          </div>
        </div>
        <div className="schedule-filter-group">
          <span>项目类型</span>
          <div className="schedule-filter-chips">
            {options.projectTypes.map((facet) => (
              <button
                aria-label={`${facet.label}：${facet.tooltip.replace(/\n/g, "；")}`}
                className={`schedule-filter-chip with-meta ${
                  facet.kind === "customerType"
                    ? filters.customerTypes.includes(facet.value) ? "active" : ""
                    : filters.bizTypes.includes(facet.value) ? "active" : ""
                }`}
                key={`${facet.kind}-${facet.value}`}
                onClick={() => {
                  if (facet.kind === "customerType") {
                    update({ customerTypes: toggleStringValue(filters.customerTypes, facet.value) });
                  } else {
                    update({ bizTypes: toggleStringValue(filters.bizTypes, facet.value) });
                  }
                }}
                title={facet.tooltip}
                type="button"
              >
                <span>{facet.label}</span>
                <small>{facet.badge}</small>
              </button>
            ))}
            {!options.projectTypes.length ? <span className="muted">当前项目没有可追溯到规则标签的项目类型</span> : null}
          </div>
        </div>
        <div className="schedule-filter-group">
          <span>检查形式</span>
          <div className="schedule-filter-chips">
            {options.checkTypes.map((type) => (
              <button
                aria-label={`${checkTypeText(type)}：由规则频次计算生成的排期输出，不作为项目类型标签`}
                className={`schedule-filter-chip ${filters.checkTypes.includes(type) ? "active" : ""}`}
                key={type}
                onClick={() => update({ checkTypes: toggleStringValue(filters.checkTypes, type) })}
                title="检查形式是规则判断后的排期输出，用于筛选现场/非现场任务，不属于项目类型标签。"
                type="button"
              >
                {checkTypeText(type)}
              </button>
            ))}
            {!options.checkTypes.length ? <span className="muted">当前排期没有现场或非现场任务</span> : null}
          </div>
        </div>
      </div>
    </div>
  );
}

export function ManualTaskQueue({
  run,
  projects,
  people,
  algorithmPersonTypeLabels,
  selectedTaskId,
  filterMode,
  filters,
  onSelectTask,
  onToggleManual,
  onBulkSkip
}: {
  run: SchedulingRun;
  projects: Project[];
  people: Person[];
  algorithmPersonTypeLabels: Set<string>;
  selectedTaskId: string | null;
  filterMode: ScheduleFilter;
  filters: ScheduleFilterState;
  onSelectTask: (task: Task) => void;
  onToggleManual: () => void;
  /** 批量确认本年不安排。选中的任务由本组件维护，原因由上层弹窗收集。 */
  onBulkSkip: (tasks: Task[]) => void;
}) {
  const projectById = useMemo(() => new Map(projects.map((project) => [project.id, project])), [projects]);
  const personById = useMemo(() => new Map(people.map((person) => [person.id, person])), [people]);
  const personByName = useMemo(() => new Map(people.map((person) => [person.name, person])), [people]);
  const allManualTasks = useMemo(() => run.tasks.filter(isManualTask), [run.tasks]);
  const manualTasks = useMemo(
    () =>
      allManualTasks.filter((task) => {
        const project = projectById.get(task.projectId);
        return project ? taskWithProjectMatchesScheduleFilters(project, task, personById, personByName, filters, algorithmPersonTypeLabels) : false;
      }),
    [algorithmPersonTypeLabels, allManualTasks, filters, personById, personByName, projectById]
  );
  const active = filterMode === "manual";

  // 默认一个都不选：把一批客户标记为本年不检查是合规决定，不能靠「全选」顺手点掉。
  const [picked, setPicked] = useState<string[]>([]);
  const pickedSet = new Set(picked);
  const visibleIds = manualTasks.map((task) => task.id);
  useEffect(() => {
    setPicked((current) => current.filter((id) => visibleIds.includes(id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleIds.join(",")]);
  const pickedTasks = manualTasks.filter((task) => pickedSet.has(task.id));

  return (
    <section className={`panel manual-queue ${active ? "active" : "collapsed"}`}>
      <div className="section-title">
        <div>
          <h2>待人工任务</h2>
          <span>{manualTasks.length ? `已筛选 ${manualTasks.length} / 共 ${allManualTasks.length} 个任务需要发布前确认` : `当前筛选下没有待人工任务 · 共 ${allManualTasks.length} 个`}</span>
        </div>
        <button className={`button ${active ? "primary" : ""}`} onClick={onToggleManual} type="button">
          <ListFilter size={15} />
          {active ? "查看全部项目" : "只看待人工"}
        </button>
      </div>
      {active ? (
        <div className="manual-task-list">
          {pickedTasks.length ? (
            <div className="manual-bulk-bar">
              <span>已选 {pickedTasks.length} 项</span>
              <button className="button" onClick={() => setPicked([])} type="button">清空选择</button>
              <button className="button primary" onClick={() => onBulkSkip(pickedTasks)} type="button">
                批量确认本年不安排
              </button>
            </div>
          ) : null}
          {manualTasks.map((task) => (
            <div className={`manual-task ${selectedTaskId === task.id ? "active" : ""}`} key={task.id}>
              <label className="manual-task-pick" onClick={(event) => event.stopPropagation()}>
                <input
                  aria-label={`选择 ${task.projectName}`}
                  checked={pickedSet.has(task.id)}
                  onChange={(event) =>
                    setPicked((current) => (event.target.checked ? [...current, task.id] : current.filter((id) => id !== task.id)))
                  }
                  type="checkbox"
                />
              </label>
              <button className="manual-task-body" onClick={() => onSelectTask(task)} type="button">
                <div>
                  <span>项目编号 {task.projectId} · {checkTypeText(task.checkType)}</span>
                  <strong>{task.projectName}</strong>
                </div>
                <p>缺失：{taskMissingItems(task).join("、")}</p>
                <small>{assigneeDisplayNameForTask(task, personById, personByName)}｜选择负责人/日期</small>
              </button>
            </div>
          ))}
          {!manualTasks.length ? <div className="empty compact">当前筛选下没有待人工任务。</div> : null}
        </div>
      ) : (
        <div className="manual-queue-summary">
          {manualTasks.slice(0, 4).map((task) => (
            <button className="chip action-chip" key={task.id} onClick={() => onSelectTask(task)} type="button">
              {task.projectId} · {taskMissingItems(task).join("、")}
            </button>
          ))}
          {manualTasks.length > 4 ? <span className="chip">+{manualTasks.length - 4}</span> : null}
        </div>
      )}
    </section>
  );
}

export function ProjectMatrix({
  run,
  projects,
  people,
  algorithmPersonTypeLabels,
  selectedId,
  selectedTaskId,
  filterMode,
  filters,
  filterBar,
  onlyIssues,
  todoByProject,
  onSelect,
  onNavigate
}: {
  run: SchedulingRun;
  projects: Project[];
  people: Person[];
  algorithmPersonTypeLabels: Set<string>;
  selectedId: string;
  selectedTaskId: string | null;
  filterMode: ScheduleFilter;
  filters: ScheduleFilterState;
  filterBar: React.ReactNode;
  onlyIssues: boolean;
  /** 与项目维护页共用的待办结论，保证同一个项目两处口径一致。 */
  todoByProject: Map<string, ProjectTodo>;
  onSelect: (id: string) => void;
  onNavigate: (view: View, params?: RouteState) => void;
}) {
  const [query, setQuery] = useState("");
  const projectById = useMemo(() => new Map(projects.map((project) => [project.id, project])), [projects]);
  const personById = useMemo(() => new Map(people.map((person) => [person.id, person])), [people]);
  const personByName = useMemo(() => new Map(people.map((person) => [person.name, person])), [people]);
  const projectIds = useMemo(() => [...new Set(run.decisionLogs.map((entry) => entry.projectId))], [run.decisionLogs]);

  const rows = useMemo(
    () =>
      projectIds
        .map((id) => {
          const project = projectById.get(id);
          if (!project) return null;
          const tasks = tasksForProject(run, id);
          const status = projectStatus(run, id);
          return { project, tasks, status, stepMap: stepStatus(run, id), monthClasses: monthTaskClasses(tasks) };
        })
        .filter((row): row is NonNullable<typeof row> => Boolean(row))
        .filter((row) => projectMatchesScheduleFilters(row.project, row.tasks, personById, personByName, filters, algorithmPersonTypeLabels))
        .filter((row) => (query ? row.project.name.includes(query) || row.project.id.includes(query.toUpperCase()) : true))
        .filter((row) => (filterMode === "manual" ? row.tasks.some((task) => isManualTask(task) && taskWithProjectMatchesScheduleFilters(row.project, task, personById, personByName, filters, algorithmPersonTypeLabels)) : true))
        .filter((row) => (onlyIssues ? row.status === "warn" || row.status === "block" : true)),
    [algorithmPersonTypeLabels, filterMode, filters, onlyIssues, personById, personByName, projectById, projectIds, query, run]
  );

  const hasActiveControls = scheduleFilterHasValue(filters) || Boolean(filterMode) || Boolean(query);

  return (
    <section className={`panel schedule-result-panel ${hasActiveControls ? "has-active-filters" : ""}`}>
      <div className="section-title schedule-result-title">
        <div>
          <h2>{filterMode === "manual" ? "待人工项目矩阵" : "项目规则覆盖矩阵"}</h2>
          <span>筛选、搜索与下方列表同步生效 · 当前显示 {rows.length} 个项目</span>
        </div>
        <div className="inline-actions">
          {hasActiveControls ? <span className="schedule-result-badge">已筛选</span> : <span className="schedule-result-badge neutral">全量</span>}
          {/* 排期表要下发给检查人、也要报送存档，所以给一个专门的导出——
              只含业务语言，不带引擎内部概念（时间依据、排期来源那些）。
              导的是完整方案而不是当前筛选：下发的排期表漏掉几个客户是事故。 */}
          <a className="button compact-button" href={`/api/export?kind=schedule&runId=${run.id}`} download>
            <Download size={14} />
            导出排期表
          </a>
        </div>
      </div>
      {filterBar}
      <div className="filters schedule-result-toolbar">
        <label>
          <Search size={14} />
        </label>
        <input className="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="在当前筛选结果中搜索项目编号或名称" />
        <span className="schedule-result-count">下方列表 {rows.length} 项</span>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>项目</th>
              <th>画像</th>
              <th>五步覆盖</th>
              <th>年度时间线</th>
              <th>负责人</th>
              <th>待处理事项</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const firstTask = row.tasks[0];
              return (
                <tr
                  className={selectedId === row.project.id || (selectedTaskId ? row.tasks.some((task) => task.id === selectedTaskId) : false) ? "selected-row" : ""}
                  key={row.project.id}
                  onClick={() => onSelect(row.project.id)}
                  style={{ cursor: "pointer" }}
                >
                  <td>
                    <div className="project-name">{row.project.name}</div>
                    <div className="muted">{row.project.groupName ?? `项目编号 ${row.project.id}`}</div>
                  </td>
                  <td>
                    <div className="chips">
                      <span className="chip">{labelMaps.customerType[row.project.customerType]}</span>
                      <span className="chip">{labelMaps.riskGrade[row.project.riskGrade]}</span>
                      <span className="chip">{(row.project.exposureBalance / 100_000_000).toFixed(2)}亿</span>
                    </div>
                  </td>
                  <td>
                    <div className="status-row">
                      {(["scope", "frequency", "assignee", "time", "validation"] as const).map((step) => (
                        <StatusDot key={step} result={row.stepMap.get(step) ?? "pass"} />
                      ))}
                    </div>
                  </td>
                  <td>
                    <div className="timeline">
                      {row.monthClasses.map((className, index) => (
                        <span className={`month ${className}`} key={index} title={`${index + 1}月`} />
                      ))}
                    </div>
                  </td>
                  {/* 没有任务只有一种情况：本年免检/不入池。此前一律显示「待人工」，
                      同一行右边写着「免检/不入池」，左边却像在等人派活。 */}
                  <td>{firstTask ? assigneeDisplayNameForTask(firstTask, personById, personByName) : "无需安排"}</td>
                  <td>
                    {todoByProject.get(row.project.id)
                      ? <ProjectTodoCell todo={todoByProject.get(row.project.id)!} onNavigate={onNavigate} />
                      : <span className="chip">{matrixTaskStatusLabel(row.status, row.tasks)}</span>}
                    {selectedId === row.project.id ? <ChevronRight size={14} /> : null}
                  </td>
                </tr>
              );
            })}
            {!rows.length ? (
              <tr>
                <td colSpan={6}>
                  <div className="empty compact">当前筛选下没有匹配项目，请调整或清空筛选。</div>
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export const impactLabel: Record<DecisionExplanation["impact"], string> = {
  can_publish: "可继续",
  manual_needed: "需人工确认",
  blocks_publish: "阻断发布",
  excluded: "免除检查"
};

export type DrawerDecisionExplanation = {
  id: string;
  impact: DecisionExplanation["impact"];
  title: string;
  question: string;
  answer: string;
  keyFacts: DecisionExplanation["keyFacts"];
  policyBasis: DecisionExplanation["policyBasis"];
  systemAction: string;
  traceRuleLabel: string;
  traceStatusLabel: string;
};

export const drawerExplanationFromLog = (entry: DecisionExplanation, title: string): DrawerDecisionExplanation => ({
  id: entry.id,
  impact: entry.impact,
  title,
  question: entry.businessQuestion,
  answer: entry.businessAnswer,
  keyFacts: entry.keyFacts,
  policyBasis: entry.policyBasis,
  systemAction: entry.systemAction,
  // 人员匹配没有制度规则号，businessRuleLabel 只会返回泛泛的「业务规则」；
  // 这里改成显示具体的匹配依据，业务才知道是继承集团还是沿用原维护人。
  traceRuleLabel:
    entry.step === "assignee"
      ? explainAssignmentBasis(entry.trace.ruleText).title
      : businessRuleLabel(entry.trace.technicalRuleId),
  traceStatusLabel: "已留痕"
});

export const compactTagFacts = (projectTagGroups: Record<string, string[]>): DecisionExplanation["keyFacts"] => {
  const entries = Object.entries(projectTagGroups);
  if (!entries.length) return [{ label: "标签状态", value: "暂无可用标签" }];
  return entries.slice(0, 6).map(([group, names]) => ({
    label: group,
    value: names.length ? `${names.slice(0, 4).join("、")}${names.length > 4 ? ` 等${names.length}项` : ""}` : "无"
  }));
};

export const summarizeTagGroups = (projectTagGroups: Record<string, string[]>) => {
  const total = Object.values(projectTagGroups).reduce((sum, names) => sum + names.length, 0);
  if (!total) return "当前项目暂无可展示标签，后续规则只能依赖项目字段判断。";
  const groupNames = Object.keys(projectTagGroups).join("、");
  return `系统已将项目字段归一为 ${total} 个业务标签，覆盖${groupNames}，后续规则判断和人员匹配均基于这些标签及原始字段共同执行。`;
};

export const fallbackDrawerExplanation = ({
  id,
  impact = "can_publish",
  title,
  question,
  answer,
  keyFacts = [],
  systemAction,
  traceRuleLabel = "系统判断",
  traceStatusLabel = "无独立日志"
}: {
  id: string;
  impact?: DecisionExplanation["impact"];
  title: string;
  question: string;
  answer: string;
  keyFacts?: DecisionExplanation["keyFacts"];
  systemAction: string;
  traceRuleLabel?: string;
  traceStatusLabel?: string;
}): DrawerDecisionExplanation => ({
  id,
  impact,
  title,
  question,
  answer,
  keyFacts,
  policyBasis: [],
  systemAction,
  traceRuleLabel,
  traceStatusLabel
});

export const createDrawerDecisionExplanations = ({
  project,
  explanations,
  tasks,
  selectedTask,
  projectTagGroups
}: {
  project: Project;
  explanations: DecisionExplanation[];
  tasks: Task[];
  selectedTask: Task | null;
  projectTagGroups: Record<string, string[]>;
}): DrawerDecisionExplanation[] => {
  const scope = explanations.find((entry) => entry.step === "scope");
  const frequency = explanations.find((entry) => entry.step === "frequency");
  const assignee =
    (selectedTask ? explanations.find((entry) => entry.step === "assignee" && entry.trace.rawLog.taskId === selectedTask.id) : undefined) ??
    explanations.find((entry) => entry.step === "assignee");
  const time =
    (selectedTask ? explanations.find((entry) => entry.step === "time" && entry.trace.rawLog.taskId === selectedTask.id) : undefined) ??
    explanations.find((entry) => entry.step === "time");
  const isExcluded = scope?.impact === "excluded";
  const hasTasks = tasks.length > 0;
  const taskFacts = selectedTask
    ? [
        { label: "当前任务", value: `${checkTypeText(selectedTask.checkType)} · 第 ${selectedTask.occurrenceIndex}/${selectedTask.occurrenceTotal} 次` },
        { label: "任务状态", value: taskStatusLabel[selectedTask.status] },
        { label: "负责人", value: selectedTask.assigneeName ?? "待人工确认" }
      ]
    : [{ label: "任务状态", value: hasTasks ? `${tasks.length} 项任务` : "未生成检查任务" }];

  return [
    scope
      ? drawerExplanationFromLog(scope, "数据准备")
      : fallbackDrawerExplanation({
          id: `${project.id}-scope-fallback`,
          title: "数据准备",
          question: "项目是否具备进入排期判断的基础数据？",
          answer: "当前未找到独立的数据准备日志，系统将按项目字段继续尝试规则判断。",
          keyFacts: [{ label: "项目", value: project.name }],
          systemAction: "系统保留项目字段，进入后续标签归一和规则判断。"
        }),
    fallbackDrawerExplanation({
      id: `${project.id}-tag-normalization`,
      title: "标签归一",
      question: "项目字段被归一成哪些业务标签？",
      answer: summarizeTagGroups(projectTagGroups),
      keyFacts: compactTagFacts(projectTagGroups),
      systemAction: "系统把客户类型、行业、业务类型、关系归属、敞口分档等字段归一为标签快照，供规则和人员匹配复核。",
      traceRuleLabel: "标签体系",
      traceStatusLabel: "由字段派生"
    }),
    frequency
      ? drawerExplanationFromLog(frequency, "规则判断")
      : fallbackDrawerExplanation({
          id: `${project.id}-frequency-fallback`,
          impact: isExcluded ? "excluded" : "manual_needed",
          title: "规则判断",
          question: "项目命中了哪条检查频次或免检规则？",
          answer: isExcluded
            ? "项目已在数据准备阶段被判定为免检或不纳入，因此无需继续计算检查频次。"
            : "当前项目没有形成独立频次判断日志，通常意味着仍需补规则口径、补项目数据或重新生成候选排期。",
          keyFacts: taskFacts,
          systemAction: isExcluded ? "系统停止生成检查任务。" : "系统等待规则或数据补齐后重新计算排期。",
          traceRuleLabel: isExcluded ? "免检/不纳入" : "检查口径待确认",
          traceStatusLabel: isExcluded ? "不适用" : "待补充"
        }),
    assignee
      ? drawerExplanationFromLog(assignee, "人员匹配")
      : fallbackDrawerExplanation({
          id: `${project.id}-assignee-fallback`,
          impact: isExcluded || !hasTasks ? "excluded" : "manual_needed",
          title: "人员匹配",
          question: "负责人如何匹配？",
          answer: isExcluded || !hasTasks
            ? "项目未生成检查任务，因此无需匹配负责人。"
            : "当前任务还没有形成自动负责人建议，需要业务人员在排期页确认负责人。",
          keyFacts: taskFacts,
          systemAction: isExcluded || !hasTasks ? "系统不执行人员分派。" : "系统将任务保留为待人工确认。",
          traceRuleLabel: "人员匹配策略",
          traceStatusLabel: isExcluded || !hasTasks ? "不适用" : "待人工"
        }),
    time
      ? drawerExplanationFromLog(time, "时间安排")
      : fallbackDrawerExplanation({
          id: `${project.id}-time-fallback`,
          impact: isExcluded || !hasTasks ? "excluded" : "manual_needed",
          title: "时间安排",
          question: "检查窗口如何安排？",
          answer: isExcluded || !hasTasks
            ? "项目未生成现场或非现场任务，因此没有计划开始日和结束日。"
            : "当前任务未形成自动时间窗口，需要业务人员补充或确认开始日期。",
          keyFacts: taskFacts,
          systemAction: isExcluded || !hasTasks ? "系统不写入排期时间。" : "系统保留待人工时间安排，处理后会刷新矩阵、审计数字和导出报告。",
          traceRuleLabel: "时间安排策略",
          traceStatusLabel: isExcluded || !hasTasks ? "不适用" : "待人工"
        })
  ];
};

export function TaskResolutionCard({
  run,
  task,
  people,
  todo,
  onNavigate,
  request
}: {
  run: SchedulingRun;
  task: Task | null;
  people: Person[];
  /** 该项目的待办结论，用于「本项目没有任务」时告诉用户去哪处理。 */
  todo: ProjectTodo;
  onNavigate: (view: View, params?: RouteState) => void;
  request: WorkspaceRequest;
}) {
  const [assigneeId, setAssigneeId] = useState(() => assigneeFormValueForTask(task, people));
  const [scheduledDate, setScheduledDate] = useState(task?.scheduledDate ?? "");
  const [checkType, setCheckType] = useState<Task["checkType"]>(task?.checkType ?? "onsite");
  const [onsiteCount, setOnsiteCount] = useState(0);
  const [offsiteCount, setOffsiteCount] = useState(0);
  const [manualReason, setManualReason] = useState("发布前人工确认：本年不安排检查");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "warn" | "error"; text: string } | null>(null);
  const [editingPlacedTask, setEditingPlacedTask] = useState(false);
  const peopleOptions = useMemo(
    () => [...people].sort((a, b) => Number(b.isActive) - Number(a.isActive) || a.name.localeCompare(b.name, "zh-CN")),
    [people]
  );

  useEffect(() => {
    setAssigneeId(assigneeFormValueForTask(task, people));
    setScheduledDate(task?.scheduledDate ?? "");
    setCheckType(task?.checkType ?? "onsite");
    setManualReason(task?.status === "exempted" ? "发布前人工确认：重新安排检查" : "发布前人工确认：本年不安排检查");
    setEditingPlacedTask(false);
  }, [people, task?.assigneeId, task?.assigneeName, task?.id, task?.scheduledDate, task?.status]);

  useEffect(() => {
    const projectTasks = task
      ? run.tasks.filter((item) => item.projectId === task.projectId && item.status !== "exempted")
      : [];
    setOnsiteCount(projectTasks.filter((item) => item.checkType === "onsite").length);
    setOffsiteCount(projectTasks.filter((item) => item.checkType === "offsite").length);
  }, [run.tasks, task?.id, task?.projectId]);

  useEffect(() => {
    setMessage(null);
  }, [task?.id]);

  // 项目没有任务时此前整张卡不渲染，用户只看到「本项目不生成检查任务」一句话。
  // 但零任务分两种：本年免检（不用管）和数据/口径缺口（要去别处补）——后者
  // 恰恰最需要指路，却什么都看不到。
  if (!task) {
    return (
      <div className="task-resolution-card">
        <div className="decision-head">
          <span>本项目没有检查任务</span>
          <span className="chip">{todo.label}</span>
        </div>
        <p className="muted">{todo.detail}</p>
        {todo.owner ? <p className="muted">确认人：{todo.owner}</p> : null}
        {todo.actions.length ? (
          <div className="inline-actions">
            {todo.actions.map((action) => (
              <button
                className="button primary"
                key={action.text}
                onClick={() => onNavigate(action.target.view, action.target.params)}
                type="button"
              >
                {action.text}
              </button>
            ))}
          </div>
        ) : (
          <div className="action-message success">本年无需安排检查，也无需任何处理。</div>
        )}
      </div>
    );
  }

  const assigneeChanged = assigneeId !== (task.assigneeId ?? "");
  const dateChanged = scheduledDate !== (task.scheduledDate ?? "");
  const checkTypeChanged = checkType !== task.checkType;
  const projectTasks = run.tasks.filter((item) => item.projectId === task.projectId && item.status !== "exempted");
  const currentOnsiteCount = projectTasks.filter((item) => item.checkType === "onsite").length;
  const currentOffsiteCount = projectTasks.filter((item) => item.checkType === "offsite").length;
  const taskCountChanged = onsiteCount !== currentOnsiteCount || offsiteCount !== currentOffsiteCount;
  const isSkipped = task.status === "exempted";
  const needsManualAction = isManualTask(task);
  const showArrangementEditor = needsManualAction || editingPlacedTask;
  const editState = runEditState(run);
  const canSave = editState.editable && !isSkipped && showArrangementEditor && (assigneeChanged || dateChanged || checkTypeChanged) && !saving;
  const canSaveTaskCounts = editState.editable && !saving && taskCountChanged && onsiteCount >= 0 && offsiteCount >= 0;
  const defaultArrangeReason = "发布前人工确认：安排检查";
  const skipReason = manualReason.trim() || "发布前人工确认：本年不安排检查";
  const reopenReason = manualReason.trim() || "发布前人工确认：重新安排检查";

  const save = async () => {
    if (!editState.editable) {
      setMessage({ tone: "warn", text: editState.reason });
      return;
    }
    if (!canSave) {
      setMessage({ tone: "warn", text: "检查形式、负责人或开始日期没有变化" });
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      if (assigneeChanged) {
        await request<SchedulingRun>(`/runs/${run.id}/tasks/${task.id}/override`, {
          method: "POST",
          body: JSON.stringify({ field: "assigneeId", value: assigneeId || null, reason: defaultArrangeReason })
        });
      }
      if (checkTypeChanged) {
        await request<SchedulingRun>(`/runs/${run.id}/tasks/${task.id}/override`, {
          method: "POST",
          body: JSON.stringify({ field: "checkType", value: checkType, reason: "人工调整检查形式" })
        });
      }
      if (dateChanged) {
        await request<SchedulingRun>(`/runs/${run.id}/tasks/${task.id}/override`, {
          method: "POST",
          body: JSON.stringify({ field: "scheduledDate", value: scheduledDate || null, reason: defaultArrangeReason })
        });
      }
      setMessage({ tone: "success", text: "人工确认已保存，矩阵和审计条已刷新" });
      setEditingPlacedTask(false);
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? readableApiError(error.message) : "保存人工确认失败" });
    } finally {
      setSaving(false);
    }
  };

  const saveTaskCounts = async () => {
    if (!editState.editable) {
      setMessage({ tone: "warn", text: editState.reason });
      return;
    }
    if (!canSaveTaskCounts) {
      setMessage({ tone: "warn", text: "检查次数没有变化" });
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      if (onsiteCount !== currentOnsiteCount) {
        await request<SchedulingRun>(`/runs/${run.id}/projects/${task.projectId}/task-count`, {
          method: "POST",
          body: JSON.stringify({ checkType: "onsite", count: onsiteCount, reason: "人工调整现场检查次数" })
        });
      }
      if (offsiteCount !== currentOffsiteCount) {
        await request<SchedulingRun>(`/runs/${run.id}/projects/${task.projectId}/task-count`, {
          method: "POST",
          body: JSON.stringify({ checkType: "offsite", count: offsiteCount, reason: "人工调整非现场检查次数" })
        });
      }
      setMessage({ tone: "success", text: "检查次数已更新，排期任务和审计留痕已刷新" });
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? readableApiError(error.message) : "保存检查次数失败" });
    } finally {
      setSaving(false);
    }
  };

  // 这个任务卷进了哪些还没处理的冲突。冲突算得出来却从没在界面上列过，
  // 业务只看得到首页一个数字「时间冲突 N」，点进去也找不到是哪两个任务撞了。
  const openConflicts = run.conflicts.filter((conflict) => conflict.status === "open" && conflict.taskIds.includes(task.id));
  const [conflictReason, setConflictReason] = useState("");

  const resolveConflict = async (conflict: (typeof openConflicts)[number], action: "reschedule" | "decide") => {
    if (!editState.editable) {
      setMessage({ tone: "warn", text: editState.reason });
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      if (action === "reschedule") {
        await request<SchedulingRun>(`/runs/${run.id}/tasks/${task.id}/reschedule`, {
          method: "POST",
          body: JSON.stringify({ reason: "系统重排以消除时间冲突" })
        });
        setMessage({ tone: "success", text: "已重排到不冲突的周次" });
      } else {
        await request<SchedulingRun>(`/runs/${run.id}/conflicts/decide`, {
          method: "POST",
          body: JSON.stringify({
            conflictKey: conflictKey(conflict),
            status: conflict.severity === "hard" ? "overridden" : "resolved",
            reason: conflictReason
          })
        });
        setMessage({
          tone: "success",
          text: conflict.severity === "hard" ? "已例外放行，理由与操作人已写入审计留痕" : "已确认接受该提示"
        });
        setConflictReason("");
      }
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? readableApiError(error.message) : "处理冲突失败" });
    } finally {
      setSaving(false);
    }
  };

  const dispositionReason = { skip: skipReason, reopen: reopenReason, arrange: defaultArrangeReason };
  const dispositionDone = {
    skip: "已确认本年不安排，任务已移出待人工队列",
    reopen: "已恢复为待人工确认，可继续安排负责人和日期",
    arrange: "已确认安排，系统已按规则排入日期"
  };

  const saveDisposition = async (value: "skip" | "reopen" | "arrange") => {
    if (!editState.editable) {
      setMessage({ tone: "warn", text: editState.reason });
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      await request<SchedulingRun>(`/runs/${run.id}/tasks/${task.id}/override`, {
        method: "POST",
        body: JSON.stringify({ field: "manualDisposition", value, reason: dispositionReason[value] })
      });
      setMessage({ tone: "success", text: dispositionDone[value] });
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? readableApiError(error.message) : "保存人工确认失败" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="task-resolution-card">
      <div className="decision-head">
        <span>当前任务</span>
        <span className="chip">{taskArrangementStatus(task)}</span>
      </div>
      <div className="task-readonly-grid">
        <div><span>检查形式</span><strong>{taskShortTitle(task)}</strong></div>
        <div><span>负责人</span><strong>{task.assigneeName ?? "待人工确认"}</strong></div>
        <div><span>计划窗口</span><strong>{taskWindowText(task)}</strong></div>
        <div><span>任务状态</span><strong>{taskArrangementStatus(task)}</strong></div>
      </div>
      {!editState.editable ? <div className="action-message warn">{editState.reason}</div> : null}
      {!showArrangementEditor && !isSkipped ? (
        <div className="task-readonly-note">
          <span>{needsManualAction ? "需要补齐负责人或开始日期。" : "已排入任务默认只读，避免误改正式方案。"}</span>
          <button className="button" disabled={!editState.editable || saving} onClick={() => setEditingPlacedTask(true)} type="button">
            调整此任务
          </button>
        </div>
      ) : null}
      {openConflicts.length ? (
        /*
          冲突此前在界面上没有任何位置：run.conflicts 全前端只被引用过一次
          （传进 createDecisionExplanations 生成解释文本），首页那个「时间冲突 N」
          点进去筛的还是 projectStatus，跟冲突无关。业务看得到数字，找不到是哪两个任务撞了。
        */
        <div className="conflict-decision">
          {openConflicts.map((conflict) => (
            <div className="conflict-item" key={conflictKey(conflict)}>
              <div className="conflict-head">
                <strong>{conflict.severity === "hard" ? "时间冲突" : "排期提示"}</strong>
                <span className="chip">{conflict.kind}</span>
              </div>
              <p>{conflict.message}</p>
              <div className="inline-actions left">
                <button className="button primary" disabled={!editState.editable || saving} onClick={() => void resolveConflict(conflict, "reschedule")} type="button">
                  系统重排
                </button>
                <button
                  className="button"
                  disabled={!editState.editable || saving || !conflictReason.trim()}
                  onClick={() => void resolveConflict(conflict, "decide")}
                  type="button"
                >
                  {conflict.severity === "hard" ? "例外放行" : "已确认接受"}
                </button>
              </div>
              <label className="conflict-reason">
                <span>{conflict.severity === "hard" ? "放行理由（必填）" : "接受说明（必填）"}</span>
                <input className="search" value={conflictReason} onChange={(event) => setConflictReason(event.target.value)} />
              </label>
              <span className="muted small">
                {conflict.severity === "hard"
                  ? "优先用「系统重排」另找一个不冲突的周次。放行等于带着已知的制度偏离发布，理由和操作人会写入审计留痕并在导出报告里标出。"
                  : "软提示不阻断发布。确认接受后它会从待办清单消失，说明会写入审计留痕。"}
              </span>
            </div>
          ))}
        </div>
      ) : null}
      {needsManualAction && !isSkipped ? (
        /*
          业务在这里只有一个决定：这个客户今年查不查。界面就只问这一件事。

          原先这个位置是两个 <span className="chip">「安排检查 / 本年不安排」，
          看着像二选一开关，实际点不动；唯一能用的「保存人工确认」是灰的，要先自己
          敲一个开始日期才会亮。而这些任务缺的正是日期——系统给同一份方案里另外
          八十多个任务全都自动排了日期，偏偏这几个要人手填。业务因此找不到确认在哪。
        */
        <div className="manual-decision">
          <div className="manual-decision-question">
            <strong>这个客户今年要不要查？</strong>
            <span>{manualDecisionBasis(task, run)}</span>
          </div>
          <div className="inline-actions left">
            <button className="button primary" disabled={!editState.editable || saving} onClick={() => void saveDisposition("arrange")} type="button">
              <Check size={15} />
              {saving ? "处理中" : "确认安排检查"}
            </button>
            <button className="button" disabled={!editState.editable || saving} onClick={() => void saveDisposition("skip")} type="button">
              本年不安排
            </button>
          </div>
          <span className="muted small">确认后由系统按规则排入日期与周次，留痕记录操作人；需要指定人或日期请展开下方「调整」。</span>
        </div>
      ) : null}
      {showArrangementEditor && !isSkipped ? (
        <details className="manual-adjust" open={editingPlacedTask}>
          <summary>调整：指定负责人、日期或检查形式</summary>
          <div className="form-grid compact-form">
            <label>
              检查形式
              <select
                className="select"
                disabled={!editState.editable}
                value={checkType}
                onChange={(event) => setCheckType(event.currentTarget.value as Task["checkType"])}
              >
                <option value="onsite">现场检查</option>
                <option value="offsite">非现场检查</option>
              </select>
            </label>
            <label>
              负责人
              <select
                className="select"
                disabled={!editState.editable}
                value={assigneeId}
                onChange={(event) => setAssigneeId(event.currentTarget.value)}
                onInput={(event) => setAssigneeId(event.currentTarget.value)}
              >
                <option value="">待选择负责人</option>
                {peopleOptions.map((person) => (
                  <option value={person.id} key={person.id}>
                    {person.name} · {person.dept}{person.isActive ? "" : " · 停用"}
                  </option>
                ))}
              </select>
            </label>
            <label>
              开始日期
              <input
                className="search"
                disabled={!editState.editable}
                type="date"
                value={scheduledDate}
                onChange={(event) => setScheduledDate(event.currentTarget.value)}
                onInput={(event) => setScheduledDate(event.currentTarget.value)}
              />
            </label>
          </div>
          <div className="inline-actions left">
            <button className="button primary" disabled={!canSave} onClick={() => void save()} type="button">
              <Check size={15} />
              {saving ? "保存中" : "保存人工确认"}
            </button>
            <button className="button" disabled={!editState.editable || saving} onClick={() => { setAssigneeId(assigneeFormValueForTask(task, people)); setScheduledDate(task.scheduledDate ?? ""); setCheckType(task.checkType); setOnsiteCount(currentOnsiteCount); setOffsiteCount(currentOffsiteCount); setEditingPlacedTask(false); }} type="button">
              取消调整
            </button>
            {/* 禁用的主动作必须说明「做什么才能亮」，否则用户只看到一个灰按钮、无从下手。 */}
            {!canSave && editState.editable && !saving ? (
              <span className="muted small">改动检查形式、负责人或开始日期后可保存</span>
            ) : null}
          </div>
          <div className="manual-disposition-box">
            <div className="decision-head">
              <span>检查次数</span>
              <span className="chip">项目级调整</span>
            </div>
            <p className="muted small">用于小额外部/协同B、内部/协同A或业务确认后的检查次数调整，保存后会同步矩阵、人员负荷和导出报告。</p>
            <div className="form-grid compact-form">
              <label>
                现场次数
                <input
                  className="search"
                  disabled={!editState.editable}
                  min={0}
                  type="number"
                  value={onsiteCount}
                  onChange={(event) => setOnsiteCount(Number(event.currentTarget.value))}
                />
              </label>
              <label>
                非现场次数
                <input
                  className="search"
                  disabled={!editState.editable}
                  min={0}
                  type="number"
                  value={offsiteCount}
                  onChange={(event) => setOffsiteCount(Number(event.currentTarget.value))}
                />
              </label>
            </div>
            <button className="button" disabled={!canSaveTaskCounts} onClick={() => void saveTaskCounts()} type="button">
              保存检查次数
            </button>
            {!canSaveTaskCounts && editState.editable && !saving ? (
              <span className="muted small">改动现场或非现场次数后可保存</span>
            ) : null}
          </div>
        </details>
      ) : null}
      {(needsManualAction || isSkipped || editingPlacedTask) ? (
        <div className="manual-disposition-box">
          <label>
            人工处理原因
            <textarea
              className="search"
              disabled={!editState.editable}
              rows={3}
              value={manualReason}
              onChange={(event) => setManualReason(event.currentTarget.value)}
              placeholder="填写本次人工确认原因"
            />
          </label>
          {isSkipped ? (
            <button className="button" disabled={!editState.editable || saving} onClick={() => void saveDisposition("reopen")} type="button">
              重新处理该任务
            </button>
          ) : (
            <button className="button danger-button" disabled={!editState.editable || saving} onClick={() => void saveDisposition("skip")} type="button">
              本年不安排检查
            </button>
          )}
        </div>
      ) : null}
      {message ? <div className={`action-message ${message.tone}`}>{message.text}</div> : null}
    </div>
  );
}

export function DecisionDrawer({
  run,
  projects,
  people,
  tagLibrary,
  projectId,
  selectedTaskId,
  todo,
  onTaskSelect,
  onNavigate,
  request
}: {
  run: SchedulingRun;
  projects: Project[];
  people: Person[];
  tagLibrary: TagDefinition[];
  projectId: string;
  selectedTaskId: string | null;
  todo: ProjectTodo;
  onTaskSelect: (taskId: string) => void;
  onNavigate: (view: View, params?: RouteState) => void;
  request: WorkspaceRequest;
}) {
  const projectById = useMemo(() => new Map(projects.map((project) => [project.id, project])), [projects]);
  const project = projectById.get(projectId);
  const personById = useMemo(() => new Map(people.map((person) => [person.id, person])), [people]);
  const personByName = useMemo(() => new Map(people.map((person) => [person.name, person])), [people]);
  const projectTagGroups = project ? tagNamesByCategory(project.tagIds ?? [], tagLibrary) : {};
  const tasks = tasksForProject(run, projectId);
  const selectedTask = (selectedTaskId ? tasks.find((task) => task.id === selectedTaskId) : null) ?? tasks.find(isManualTask) ?? tasks[0] ?? null;
  const logs = run.decisionLogs.filter((entry) => entry.projectId === projectId);
  const explanations = project ? createDecisionExplanations({ project, logs, tasks, conflicts: run.conflicts }) : [];
  const drawerExplanations = project
    ? createDrawerDecisionExplanations({ project, explanations, tasks, selectedTask, projectTagGroups })
    : [];
  const onsiteTasks = tasks.filter((task) => task.checkType === "onsite");
  const offsiteTasks = tasks.filter((task) => task.checkType === "offsite");
  const owners = [...new Set(tasks.map((task) => assigneeDisplayNameForTask(task, personById, personByName)))].join("、") || "无需分派";
  const windows = tasks
    .filter((task) => task.scheduledDate)
    .map((task) => `${task.checkType === "onsite" ? "现场" : "非现场"} ${task.scheduledDate}${task.endDate ? ` 至 ${task.endDate}` : ""}`);
  const mostImportant =
    explanations.find((entry) => entry.impact === "blocks_publish") ??
    explanations.find((entry) => entry.impact === "manual_needed") ??
    explanations.find((entry) => entry.result === "warn") ??
    explanations[explanations.length - 1];
  const blockingLog = logs.find((entry) => entry.result === "block");
  const manualTask = tasks.find(isManualTask);
  const allSkipped = tasks.length > 0 && tasks.every((task) => task.status === "exempted");
  const isExcluded = explanations.some((entry) => entry.impact === "excluded");
  const isDataGapBlock = blockingLog?.ruleHit === "P5";
  const conclusionLabel =
    blockingLog
      ? "规则阻断"
      : allSkipped
        ? "人工确认不安排"
        : isExcluded || !tasks.length
          ? "免检"
          : manualTask
            ? "待人工确认"
            : "已排入";
  const conclusionTone =
    blockingLog
      ? "danger"
      : manualTask
        ? "warn"
        : allSkipped || isExcluded || !tasks.length
          ? "neutral"
          : "good";
  const nextAction =
    blockingLog
      ? isDataGapBlock
        ? "回项目维护补齐项目字段后重新生成候选方案。"
        : "到规则维护补充检查口径后重新试算。"
      : manualTask
        // 不再报「缺开始日期」。缺的确实是日期，但这句话把人推去手填日期——
        // 而正确答案是回答「查不查」，日期由系统落位。说缺什么等于指错了路。
        ? "请在下方回答这个客户今年要不要查；确认后由系统排入日期，无需手填。"
        : allSkipped
          ? "已确认本年不安排，导出报告会作为人工确认结果展示。"
          : isExcluded || !tasks.length
            ? "本项目不生成检查任务，无需处理。"
            : "当前任务已排入，如需调整可在任务区进入编辑。";
  const currentTaskTitle = selectedTask ? taskShortTitle(selectedTask) : "无检查任务";
  const keyTagEntries = Object.entries(projectTagGroups).slice(0, 4);
  const allPolicyBasis = drawerExplanations.flatMap((entry) => entry.policyBasis);
  const uniquePolicyBasis = [...new Map(allPolicyBasis.map((basis) => [basis.id, basis])).values()];

  return (
    <aside className="panel drawer">
      <div className={`schedule-conclusion-card ${conclusionTone}`}>
        <div className="schedule-conclusion-head">
          <div>
            <span className="decision-kicker">项目排期结论</span>
            <h3>{conclusionLabel}</h3>
          </div>
          <span className={`chip ${conclusionTone === "danger" ? "danger-chip" : conclusionTone === "warn" ? "warning-chip" : conclusionTone === "good" ? "success-chip" : ""}`}>
            {mostImportant?.operatorMessage ?? "无待处理事项"}
          </span>
        </div>
        <p>{nextAction}</p>
        <div className="schedule-conclusion-metrics">
          <div><span>计划来源</span><strong>{labelMaps.planCycle[run.planCycle ?? "annual"]}</strong></div>
          <div><span>计划窗口</span><strong>{run.planPeriod.windowStart && run.planPeriod.windowEnd ? `${run.planPeriod.windowStart} 至 ${run.planPeriod.windowEnd}` : "全年"}</strong></div>
          <div><span>是否新增</span><strong>{project?.creditStart?.startsWith(`${run.planPeriod.year}-`) ? "当年新增" : "存量项目"}</strong></div>
          <div><span>剩余敞口</span><strong>{project ? `${(project.exposureBalance / 100_000_000).toFixed(2)} 亿` : "-"}</strong></div>
          <div><span>现场次数</span><strong>{onsiteTasks.length} 次</strong></div>
          <div><span>非现场次数</span><strong>{offsiteTasks.length} 次</strong></div>
          <div><span>负责人</span><strong>{owners}</strong></div>
          <div><span>执行窗口</span><strong>{windows.length ? windows.join("；") : tasks.length ? "待人工确认" : "不生成任务"}</strong></div>
        </div>
      </div>

      <section className="schedule-detail-section">
        <div className="schedule-detail-heading">
          <div>
            <span className="decision-kicker">当前任务</span>
            <h3>{currentTaskTitle}</h3>
          </div>
          <span className="chip">{taskArrangementStatus(selectedTask)}</span>
        </div>
        {tasks.length ? (
          <div className="task-switcher">
            {tasks.map((task) => (
              <button className={`task-chip ${selectedTask?.id === task.id ? "active" : ""}`} key={task.id} onClick={() => onTaskSelect(task.id)} type="button">
                {taskShortTitle(task)}
                <span>{taskWindowText(task)}</span>
              </button>
            ))}
          </div>
        ) : (
          <div className="empty compact">本项目不生成检查任务。</div>
        )}
        <TaskResolutionCard run={run} task={selectedTask} people={people} todo={todo} onNavigate={onNavigate} request={request} />
      </section>

      <section className="schedule-detail-section">
        <div className="schedule-detail-heading">
          <div>
            <span className="decision-kicker">为什么这样排</span>
            <h3>五步业务解释</h3>
          </div>
          <ShieldCheck size={16} color="#0f7578" />
        </div>
        <div className="decision-step-rail" aria-label="排期决策步骤">
          {["数据准备", "标签归一", "规则判断", "人员匹配", "时间安排"].map((step) => (
            <span key={step}>{step}</span>
          ))}
        </div>
        <div className="decision-list compact">
          {drawerExplanations.map((entry) => {
            const shouldOpen = entry.impact !== "can_publish";
            return (
              <details className={`decision-item impact-${entry.impact}`} key={entry.id} open={shouldOpen}>
                <summary className="decision-head">
                  <span>{entry.title}</span>
                  <span className="chip">{impactLabel[entry.impact]}</span>
                </summary>
                <div className="decision-question">
                  <strong>{entry.question}</strong>
                  <p>{entry.answer}</p>
                </div>
                {entry.keyFacts.length ? (
                  <div className="fact-pills">
                    {entry.keyFacts.map((fact) => (
                      <span key={`${entry.id}-${fact.label}`}>{fact.label}：{fact.value}</span>
                    ))}
                  </div>
                ) : null}
                {entry.policyBasis.length ? (
                  <details className="policy-basis">
                    <summary>查看制度依据</summary>
                    {entry.policyBasis.map((basis) => (
                      <p key={`${entry.id}-${basis.id}`}>
                        {compactDocName(basis.sourceDocument)} · {citationLabel(basis)}：{basis.sourceExcerpt}
                      </p>
                    ))}
                  </details>
                ) : null}
                <p className="system-action">{entry.systemAction}</p>
              </details>
            );
          })}
        </div>
      </section>

      <section className="schedule-detail-section">
        <div className="schedule-detail-heading">
          <div>
            <span className="decision-kicker">关键业务标签</span>
            <h3>影响规则与人员匹配的标签</h3>
          </div>
        </div>
        <div className="tag-summary-grid compact">
          {keyTagEntries.map(([group, names]) => (
            <div className="tag-field-group" key={group}>
              <span>{group}</span>
              <div className="chips">{names.slice(0, 4).map((name) => <span className="chip" key={name}>{name}</span>)}</div>
            </div>
          ))}
          {!keyTagEntries.length ? <div className="empty compact">暂无可展示标签。</div> : null}
        </div>
        {Object.keys(projectTagGroups).length > keyTagEntries.length ? (
          <details className="schedule-audit-details">
            <summary>查看全部标签</summary>
            <div className="tag-summary-grid compact">
              {Object.entries(projectTagGroups).map(([group, names]) => (
                <div className="tag-field-group" key={`all-${group}`}>
                  <span>{group}</span>
                  <div className="chips">{names.map((name) => <span className="chip" key={`${group}-${name}`}>{name}</span>)}</div>
                </div>
              ))}
            </div>
          </details>
        ) : null}
      </section>

      <details className="schedule-detail-section schedule-audit-details">
        <summary className="schedule-detail-heading">
          <div>
            <span className="decision-kicker">审计追溯</span>
            <h3>制度依据、系统动作与导出口径</h3>
          </div>
          <CalendarDays size={16} color="#667085" />
        </summary>
        <div className="decision-list compact">
          {drawerExplanations.map((entry) => (
            <div className="trace-grid compact" key={`trace-${entry.id}`}>
              <span>{entry.title}</span>
              <strong>{entry.traceRuleLabel}</strong>
              <span>记录状态</span>
              <strong>{entry.traceStatusLabel}</strong>
            </div>
          ))}
        </div>
        {uniquePolicyBasis.length ? (
          <div className="audit-policy-list">
            {uniquePolicyBasis.map((basis) => (
              <p key={`audit-${basis.id}`}>{compactDocName(basis.sourceDocument)} · {citationLabel(basis)}：{basis.sourceExcerpt}</p>
            ))}
          </div>
        ) : null}
        <div className="decision-item">
          <div className="decision-head">
            <span>导出报告口径</span>
            <CalendarDays size={15} />
          </div>
          <p>导出报告会记录项目结论、检查次数、负责人、计划窗口、人工确认结果和规则判断说明。</p>
        </div>
      </details>
    </aside>
  );
}

export function ScheduleTaskDrawer({
  open,
  run,
  projects,
  people,
  tagLibrary,
  projectId,
  selectedTaskId,
  todo,
  onTaskSelect,
  onClose,
  onNavigate,
  request
}: {
  open: boolean;
  run: SchedulingRun;
  projects: Project[];
  people: Person[];
  tagLibrary: TagDefinition[];
  projectId: string;
  selectedTaskId: string | null;
  todo: ProjectTodo;
  onTaskSelect: (taskId: string) => void;
  onClose: () => void;
  onNavigate: (view: View, params?: RouteState) => void;
  request: WorkspaceRequest;
}) {
  const project = projects.find((item) => item.id === projectId);
  const tasks = tasksForProject(run, projectId);
  const selectedTask = (selectedTaskId ? tasks.find((task) => task.id === selectedTaskId) : null) ?? tasks.find(isManualTask) ?? tasks[0] ?? null;
  const editState = runEditState(run);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose, open]);

  if (!open || !project) return null;

  return (
    <div className="schedule-drawer-layer">
      <button className="schedule-drawer-backdrop" aria-label="关闭排期处理抽屉" onClick={onClose} type="button" />
      <aside className="schedule-task-drawer" aria-label={`正在处理：${project.name}`} aria-modal="true" role="dialog">
        <header className="schedule-drawer-header">
          <div>
            <span>排期项目详情</span>
            <h2>{project.id} · {project.name}</h2>
            <p>{selectedTask ? `${taskShortTitle(selectedTask)} · ${taskArrangementStatus(selectedTask)}` : "本项目不生成检查任务"}</p>
          </div>
          <button className="icon-button" aria-label="收起排期处理抽屉" onClick={onClose} type="button">
            <X size={17} />
          </button>
        </header>
        {!editState.editable ? (
          <div className="schedule-drawer-lock">
            <Lock size={15} />
            <span>{editState.reason}</span>
          </div>
        ) : null}
        <div className="schedule-drawer-body">
          <DecisionDrawer
            run={run}
            projects={projects}
            people={people}
            tagLibrary={tagLibrary}
            projectId={projectId}
            selectedTaskId={selectedTask?.id ?? selectedTaskId}
            todo={todo}
            onTaskSelect={onTaskSelect}
            onNavigate={onNavigate}
            request={request}
          />
        </div>
      </aside>
    </div>
  );
}

export function ScheduleView({
  run,
  assetRun,
  projects,
  people,
  tagLibrary,
  issueBoard,
  selectedId,
  routeState,
  onSelect,
  onNavigate,
  request
}: {
  run: SchedulingRun;
  assetRun: SchedulingRun;
  projects: Project[];
  people: Person[];
  tagLibrary: TagDefinition[];
  issueBoard: IssueBoard;
  selectedId: string;
  routeState: RouteState;
  onSelect: (id: string) => void;
  onNavigate: (view: View, params?: RouteState) => void;
  request: WorkspaceRequest;
}) {
  // 与项目维护页共用同一份待办结论：同一个项目在两处必须给出一致的说法和落点。
  const todoIssuesByProject = useMemo(() => issuesByProject(issueBoard), [issueBoard]);
  const todoByProject = useMemo(
    () =>
      new Map(
        projects.map((project) => [
          project.id,
          projectTodoSummary(todoIssuesByProject.get(project.id) ?? [], projectSchedulingReadiness(project))
        ])
      ),
    [projects, todoIssuesByProject]
  );

  const [filterMode, setFilterMode] = useState<ScheduleFilter>(routeState.filter ?? null);
  // 批量确认的待确认清单与原因。原因必填，弹窗里收集后随请求写入每一条留痕。
  const [bulkTasks, setBulkTasks] = useState<Task[]>([]);
  const [bulkReason, setBulkReason] = useState("业务确认：本年不安排检查");
  const [bulkSaving, setBulkSaving] = useState(false);
  const [bulkMessage, setBulkMessage] = useState<string | null>(null);

  // 确认人来自待办本身（制度未量化的口径才有）。系统是共享口令、认不出人，
  // 所以这里只做提示，责任靠留痕里的操作人，不能靠权限强制。
  const bulkConfirmOwner = bulkTasks.length
    ? (todoIssuesByProject.get(bulkTasks[0]!.projectId) ?? [])
        .map((issue) => issue.confirmOwner)
        .find(Boolean)
    : null;
  const bulkConfirmOwnerLabel = bulkConfirmOwner
    ? `${bulkConfirmOwner.roleLabel}${bulkConfirmOwner.personName ? ` · ${bulkConfirmOwner.personName}` : ""}`
    : null;

  const submitBulkSkip = async () => {
    const reason = bulkReason.trim();
    if (!reason) {
      setBulkMessage("请填写原因，原因会写入每一条审计留痕");
      return;
    }
    setBulkSaving(true);
    setBulkMessage(null);
    try {
      await request<SchedulingRun>(`/runs/${run.id}/tasks/bulk-disposition`, {
        method: "POST",
        body: JSON.stringify({ taskIds: bulkTasks.map((task) => task.id), value: "skip", reason })
      });
      setBulkTasks([]);
    } catch (error) {
      setBulkMessage(error instanceof Error ? readableApiError(error.message) : "批量确认失败");
    } finally {
      setBulkSaving(false);
    }
  };

  const [scheduleFilters, setScheduleFilters] = useState<ScheduleFilterState>(() => scheduleFilterStateFromRoute(routeState));
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(routeState.task ?? null);
  const [isTaskDrawerOpen, setIsTaskDrawerOpen] = useState(Boolean(routeState.project || routeState.task));
  const manualQueueRef = useRef<HTMLDivElement | null>(null);
  const matrixRef = useRef<HTMLDivElement | null>(null);
  const editState = runEditState(run);
  const runRoute = useMemo(() => routeState.run ? { run: routeState.run } : {}, [routeState.run]);
  const projectById = useMemo(() => new Map(projects.map((project) => [project.id, project])), [projects]);
  const personById = useMemo(() => new Map(people.map((person) => [person.id, person])), [people]);
  const personByName = useMemo(() => new Map(people.map((person) => [person.name, person])), [people]);
  const algorithmPersonTypeLabels = useMemo(() => schedulePersonTypeLabelsFromTagLibrary(tagLibrary), [tagLibrary]);
  const projectIds = useMemo(() => [...new Set(run.decisionLogs.map((entry) => entry.projectId))], [run.decisionLogs]);
  const allManualTasks = useMemo(() => run.tasks.filter(isManualTask), [run.tasks]);
  const filteredManualTasks = useMemo(
    () =>
      allManualTasks.filter((task) => {
        const project = projectById.get(task.projectId);
        return project ? taskWithProjectMatchesScheduleFilters(project, task, personById, personByName, scheduleFilters, algorithmPersonTypeLabels) : false;
      }),
    [algorithmPersonTypeLabels, allManualTasks, personById, personByName, projectById, scheduleFilters]
  );
  const projectIdsForFilters = (filters: ScheduleFilterState, mode: ScheduleFilter) =>
    projectIds.filter((projectId) => {
      const project = projectById.get(projectId);
      if (!project) return false;
      const tasks = tasksForProject(run, projectId);
      if (!projectMatchesScheduleFilters(project, tasks, personById, personByName, filters, algorithmPersonTypeLabels)) return false;
      if (mode === "manual") return tasks.some((task) => isManualTask(task) && taskWithProjectMatchesScheduleFilters(project, task, personById, personByName, filters, algorithmPersonTypeLabels));
      if (mode === "issues") {
        // 原先只看 projectStatus（决策日志结果），与冲突毫无关系——
        // 首页「时间冲突 N」点进来，有冲突但日志全 pass 的项目根本不会出现。
        const taskIds = new Set(tasks.map((item) => item.id));
        const hasOpenConflict = run.conflicts.some(
          (conflict) => conflict.status === "open" && conflict.taskIds.some((id) => taskIds.has(id))
        );
        if (hasOpenConflict) return true;
        const status = projectStatus(run, projectId);
        return status === "warn" || status === "block";
      }
      return true;
    });
  const filteredProjectIds = useMemo(
    () => projectIdsForFilters(scheduleFilters, filterMode),
    [algorithmPersonTypeLabels, filterMode, personById, personByName, projectById, projectIds, run, scheduleFilters]
  );
  const scheduleFilterOptions = useMemo<ScheduleFilterOptions>(() => {
    const taskPersonTypes = new Set<string>();
    run.tasks.forEach((task) => personTypesForPerson(personForTask(task, personById, personByName), algorithmPersonTypeLabels).forEach((type) => taskPersonTypes.add(type)));
    const projectSet = projectIds.map((id) => projectById.get(id)).filter((project): project is Project => Boolean(project));
    const checkTypeSet = new Set(run.tasks.map((task) => task.checkType));
    const assigneeNames = [...new Set(run.tasks.map((task) => assigneeDisplayNameForTask(task, personById, personByName)).filter((name) => name !== "待人工"))].sort((a, b) => a.localeCompare(b, "zh-CN"));
    return {
      assignees: [
        { value: manualAssigneeFilterValue, label: "待人工" },
        ...assigneeNames.map((name) => ({ value: name, label: name }))
      ],
      personTypes: [...taskPersonTypes].sort((a, b) => a.localeCompare(b, "zh-CN")),
      projectTypes: scheduleProjectTypeFacetsFromTagLibrary(tagLibrary, projectSet),
      checkTypes: (Object.keys(labelMaps.checkType) as Task["checkType"][]).filter((type) => checkTypeSet.has(type))
    };
  }, [algorithmPersonTypeLabels, personById, personByName, projectById, projectIds, run.tasks, tagLibrary]);

  useEffect(() => {
    setFilterMode(routeState.filter ?? null);
    const nextFilters = normalizeScheduleFiltersForPersonTypes(scheduleFilterStateFromRoute(routeState), algorithmPersonTypeLabels);
    setScheduleFilters((current) => sameScheduleFilterState(current, nextFilters) ? current : nextFilters);
    setSelectedTaskId(routeState.task ?? null);
    if (routeState.project) onSelect(routeState.project);
    if (routeState.project || routeState.task) setIsTaskDrawerOpen(true);
  }, [algorithmPersonTypeLabels, routeState.assignee, routeState.bizType, routeState.checkType, routeState.customerType, routeState.filter, routeState.personType, routeState.project, routeState.task, onSelect]);

  useEffect(() => {
    if (routeState.section === "manualQueue") {
      scrollToSectionElement(manualQueueRef.current);
    }
    if (routeState.section === "scheduleMatrix") {
      scrollToSectionElement(matrixRef.current);
    }
  }, [routeState.section]);

  useEffect(() => {
    if (!filteredProjectIds.length) return;
    if (routeState.project && filteredProjectIds.includes(routeState.project)) {
      if (selectedId !== routeState.project) onSelect(routeState.project);
      return;
    }
    if (filteredProjectIds.includes(selectedId)) return;
    const nextProjectId = filteredProjectIds[0]!;
    const nextTask = filterMode === "manual" ? filteredManualTasks.find((task) => task.projectId === nextProjectId) : undefined;
    onSelect(nextProjectId);
    setSelectedTaskId(nextTask?.id ?? null);
  }, [filterMode, filteredManualTasks, filteredProjectIds, onNavigate, onSelect, routeState.project, runRoute, scheduleFilters, selectedId]);

  const navigateWithScheduleFilters = (
    nextFilterMode: ScheduleFilter,
    nextFilters: ScheduleFilterState,
    projectId: string | undefined,
    taskId: string | undefined,
    section: string | undefined
  ) => {
    const nextProjectIds = projectIdsForFilters(nextFilters, nextFilterMode);
    const resolvedProjectId = projectId ?? (nextProjectIds.includes(selectedId) ? selectedId : nextProjectIds[0]);
    const resolvedTask =
      taskId ? run.tasks.find((task) => task.id === taskId) :
      nextFilterMode === "manual" && resolvedProjectId ? run.tasks.find((task) => {
        const project = projectById.get(task.projectId);
        return task.projectId === resolvedProjectId && isManualTask(task) && project ? taskWithProjectMatchesScheduleFilters(project, task, personById, personByName, nextFilters, algorithmPersonTypeLabels) : false;
      }) : undefined;
    onNavigate("schedule", {
      ...runRoute,
      ...scheduleFilterRouteParams(nextFilters),
      filter: nextFilterMode,
      project: resolvedProjectId,
      task: resolvedTask?.id,
      section
    });
  };

  const navigateFilterOnly = (nextFilterMode: ScheduleFilter, nextFilters: ScheduleFilterState, section: string | undefined) => {
    const nextProjectIds = projectIdsForFilters(nextFilters, nextFilterMode);
    if (nextProjectIds.length && !nextProjectIds.includes(selectedId)) {
      const nextProjectId = nextProjectIds[0]!;
      const nextTask = nextFilterMode === "manual" ? run.tasks.find((task) => {
        const project = projectById.get(task.projectId);
        return task.projectId === nextProjectId && isManualTask(task) && project ? taskWithProjectMatchesScheduleFilters(project, task, personById, personByName, nextFilters, algorithmPersonTypeLabels) : false;
      }) : undefined;
      onSelect(nextProjectId);
      setSelectedTaskId(nextTask?.id ?? null);
    }
    onNavigate("schedule", {
      ...runRoute,
      ...scheduleFilterRouteParams(nextFilters),
      filter: nextFilterMode,
      section
    });
  };

  const updateScheduleFilters = (nextFilters: ScheduleFilterState) => {
    const normalizedFilters = normalizeScheduleFiltersForPersonTypes(nextFilters, algorithmPersonTypeLabels);
    setScheduleFilters(normalizedFilters);
    navigateFilterOnly(filterMode, normalizedFilters, filterMode === "manual" ? "manualQueue" : "scheduleMatrix");
  };

  const selectTask = (task: Task) => {
    setFilterMode("manual");
    setSelectedTaskId(task.id);
    setIsTaskDrawerOpen(true);
    onSelect(task.projectId);
    navigateWithScheduleFilters("manual", scheduleFilters, task.projectId, task.id, "manualQueue");
  };

  const selectProject = (projectId: string) => {
    onSelect(projectId);
    const nextTask = filterMode === "manual" ? run.tasks.find((task) => {
      const project = projectById.get(task.projectId);
      return task.projectId === projectId && isManualTask(task) && project ? taskWithProjectMatchesScheduleFilters(project, task, personById, personByName, scheduleFilters, algorithmPersonTypeLabels) : false;
    }) : undefined;
    setSelectedTaskId(nextTask?.id ?? null);
    setIsTaskDrawerOpen(true);
    navigateWithScheduleFilters(filterMode, scheduleFilters, projectId, nextTask?.id, "scheduleMatrix");
  };

  const selectTaskInDrawer = (taskId: string) => {
    setSelectedTaskId(taskId);
    setIsTaskDrawerOpen(true);
    navigateWithScheduleFilters(filterMode, scheduleFilters, selectedId, taskId, "scheduleMatrix");
  };

  const toggleManual = () => {
    const nextFilter: ScheduleFilter = filterMode === "manual" ? null : "manual";
    setFilterMode(nextFilter);
    navigateFilterOnly(nextFilter, scheduleFilters, "scheduleMatrix");
  };

  const toggleIssues = () => {
    const nextFilter: ScheduleFilter = filterMode === "issues" ? null : "issues";
    setFilterMode(nextFilter);
    setSelectedTaskId(null);
    navigateFilterOnly(nextFilter, scheduleFilters, "scheduleMatrix");
  };

  const clearScheduleFilters = () => {
    setFilterMode(null);
    setScheduleFilters(emptyScheduleFilterState);
    setSelectedTaskId(null);
    navigateFilterOnly(null, emptyScheduleFilterState, "scheduleMatrix");
  };

  return (
    <div className="stack">
      <div className={`action-message ${run.reviewStatus === "reviewed" ? "success" : "warn"}`}>
        {labelMaps.planCycle[run.planCycle ?? "annual"]} · {labelMaps.reviewStatus[run.reviewStatus ?? "needs_review"]}
        {run.planPeriod.windowStart && run.planPeriod.windowEnd ? ` · 覆盖 ${run.planPeriod.windowStart} 至 ${run.planPeriod.windowEnd}` : " · 覆盖全年"}
        {run.reviewStatus === "needs_review" ? "。自动生成不等于发布，请审核后按需调整。" : "。已完成业务审核。"}
      </div>
      {routeState.run ? (
        <div className={`action-message ${editState.editable ? "success" : "warn"}`}>
          {editState.editable
            ? `${run.status === "archived" ? "正在查看归档排期" : "已生成正式计划"}，${editState.reason}`
            : editState.reason}
        </div>
      ) : null}
      <AuditStrip run={run} onNavigate={onNavigate} />
      <details className="context-panel schedule-context">
        <summary>查看试算方案对比</summary>
        <WhatIfView run={run} assetRun={assetRun} />
      </details>
      <div className="content-grid schedule-content-grid">
        <div ref={matrixRef}>
          <ProjectMatrix
            run={run}
            projects={projects}
            people={people}
            algorithmPersonTypeLabels={algorithmPersonTypeLabels}
            selectedId={selectedId}
            selectedTaskId={selectedTaskId}
            filterMode={filterMode}
            filters={scheduleFilters}
            todoByProject={todoByProject}
            onNavigate={onNavigate}
            filterBar={
              <ScheduleFilterBar
                filters={scheduleFilters}
                options={scheduleFilterOptions}
                filterMode={filterMode}
                projectCount={filteredProjectIds.length}
                totalProjectCount={projectIds.length}
                manualCount={filteredManualTasks.length}
                totalManualCount={allManualTasks.length}
                onChange={updateScheduleFilters}
                onToggleManual={toggleManual}
                onToggleIssues={toggleIssues}
                onClear={clearScheduleFilters}
              />
            }
            onlyIssues={filterMode === "issues"}
            onSelect={selectProject}
          />
        </div>
      </div>
      <div ref={manualQueueRef}>
        <ManualTaskQueue
          run={run}
          projects={projects}
          people={people}
          algorithmPersonTypeLabels={algorithmPersonTypeLabels}
          selectedTaskId={selectedTaskId}
          filterMode={filterMode}
          filters={scheduleFilters}
          onSelectTask={selectTask}
          onToggleManual={toggleManual}
          onBulkSkip={(tasks) => { setBulkTasks(tasks); setBulkMessage(null); }}
        />
      </div>
      {bulkTasks.length ? (
        <div className="generation-backdrop">
          <section className="generation-dialog" role="dialog" aria-modal="true" aria-label="批量确认本年不安排">
            <div className="generation-head">
              <div>
                <span className="eyebrow">发布前人工确认</span>
                <h3>确认这 {bulkTasks.length} 项本年不安排检查</h3>
              </div>
            </div>
            <p className="muted">
              确认后这些任务将移出待人工队列，并按「人工确认不安排」计入正式方案。每一条都会单独留痕，记录操作人和下面填写的原因。
            </p>
            {bulkConfirmOwnerLabel ? <p className="muted">该类事项的确认人：{bulkConfirmOwnerLabel}</p> : null}
            <div className="bulk-task-names">
              {bulkTasks.slice(0, 12).map((task) => (
                <span className="chip" key={task.id}>{task.projectName}</span>
              ))}
              {bulkTasks.length > 12 ? <span className="chip">+{bulkTasks.length - 12}</span> : null}
            </div>
            <label className="bulk-reason">
              <span>原因（必填）</span>
              <input className="search" onChange={(event) => setBulkReason(event.target.value)} value={bulkReason} />
            </label>
            {bulkMessage ? <div className="action-message error">{bulkMessage}</div> : null}
            <div className="inline-actions">
              <button className="button" disabled={bulkSaving} onClick={() => setBulkTasks([])} type="button">取消</button>
              <button className="button primary" disabled={bulkSaving || !bulkReason.trim()} onClick={() => void submitBulkSkip()} type="button">
                {bulkSaving ? "处理中" : `确认 ${bulkTasks.length} 项本年不安排`}
              </button>
            </div>
          </section>
        </div>
      ) : null}

      <ScheduleTaskDrawer
        open={isTaskDrawerOpen}
        run={run}
        projects={projects}
        people={people}
        tagLibrary={tagLibrary}
        projectId={selectedId}
        selectedTaskId={selectedTaskId}
        todo={todoByProject.get(selectedId) ?? projectTodoSummary([], projectSchedulingReadiness(projects.find((item) => item.id === selectedId) ?? projects[0]!))}
        onTaskSelect={selectTaskInDrawer}
        onClose={() => setIsTaskDrawerOpen(false)}
        onNavigate={onNavigate}
        request={request}
      />
    </div>
  );
}
