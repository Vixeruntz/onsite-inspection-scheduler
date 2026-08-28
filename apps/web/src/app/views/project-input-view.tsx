"use client";

/**
 * 项目维护页：年度项目池的导入、差异确认、字段校验与客户视角。
 *
 * 客户才是检查单元（制度第八条），所以这一页按客户聚合展示融资项目，
 * 并把「哪个字段缺了会挡住排期」直接标在行上。
 */

import { labelMaps, type IssueBoard, type Person, type PlanningYearWorkspace, type Project, type PublishIssue, type SchedulingRun, type TagCoverageSummary, type TagDefinition } from "@inspection/domain";
import { buildCustomerIndex, energyExemptionFields, needsEnergyExemptionReview, satisfiesEnergyExemption, syncProjectTags } from "@inspection/scheduler";
import { AlertTriangle, Check, Download, FileDiff, FileSpreadsheet, ListFilter, Search, ShieldCheck, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { projectStatus, statusLabel } from "../../lib/demo";
import { businessFieldLabel, projectChangeStatusLabel, projectChangeTypeLabel } from "../labels";
import { issuesByProject, projectTodoSummary } from "../plan-status";
import { EnergyBulkValue, EnergyFieldKey, EnergyMissingFilter, ProjectFieldRequirement, ProjectFieldSection, ProjectPostSaveNextAction, ProjectSaveState, ProjectSchedulingReadiness, applyEnergyPreviewUpdates, coreProjectFieldSections, emptyEnergyBulkValues, energyBooleanLabel, energyFieldKeys, energyFieldLabels, energyFieldMissing, energyFilterLabels, getProjectFieldRequirements, isEnergyR5ScopeProject, projectIsExempted, projectSavePayload, projectSchedulingReadiness, requirement, validateProjectDraft } from "../readiness";
import { type ProjectReadinessFilter, type RouteState, type View, viewHref } from "../routing";
import { readableApiError } from "../rule-drafts";
import { offsiteChannelOptions, parseNumberList, projectResponsibilityOptions } from "../schedule-model";
import { IssueList, MetricAction, ProjectTodoCell, scrollToSectionElement } from "../ui/primitives";
import { WorkspaceRequest } from "../workspace-client";

export function ProjectHandlingDrawer({
  open,
  project,
  people,
  readiness,
  ruleImpacts,
  activeRequirement,
  activeSection,
  validationMessage,
  saveState,
  postSaveNextAction,
  canFreezeProjectPool,
  missingFieldProjectCount,
  onClose,
  onFreezeProjects,
  onSave,
  onSaveAndValidate,
  onUpdate,
  onFocusRequirement,
  onSectionToggle,
  setFieldRef,
  isSectionOpen,
  isFieldHighlighted,
  sectionRequirement
}: {
  open: boolean;
  project: Project | null;
  people: Person[];
  readiness: ProjectSchedulingReadiness | null;
  ruleImpacts: PublishIssue[];
  activeRequirement: ProjectFieldRequirement | null;
  activeSection: ProjectFieldSection | null;
  validationMessage: string;
  saveState: ProjectSaveState;
  postSaveNextAction: ProjectPostSaveNextAction;
  canFreezeProjectPool: boolean;
  missingFieldProjectCount: number;
  onClose: () => void;
  onFreezeProjects: () => void | Promise<void>;
  onSave: () => void | Promise<void>;
  onSaveAndValidate: () => void | Promise<void>;
  onUpdate: (patch: Partial<Project>) => void;
  onFocusRequirement: (requirement: ProjectFieldRequirement) => void;
  onSectionToggle: (section: ProjectFieldSection, open: boolean) => void;
  setFieldRef: (fieldName: string) => (node: HTMLElement | null) => void;
  isSectionOpen: (section: ProjectFieldSection) => boolean;
  isFieldHighlighted: (fieldName: string) => boolean;
  sectionRequirement: (section: ProjectFieldSection) => ProjectFieldRequirement | null;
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

  if (!open || !project || !readiness) return null;
  const statusClass = readiness.status === "ready" ? "success-chip" : readiness.status === "missing_fields" ? "danger-chip" : "";
  const isSaving = saveState === "saving";
  const messageTone = saveState === "error" ? "error" : postSaveNextAction === "freeze_projects" || isSaving ? "warn" : "success";

  return (
    <div className="project-drawer-layer">
      <button className="project-drawer-backdrop" aria-label="关闭项目维护抽屉" onClick={onClose} type="button" />
      <aside className="project-handling-drawer" aria-label={`正在维护：${project.name || "未命名项目"}`} aria-modal="true" role="dialog">
        <header className="project-drawer-header">
          <div>
            <span>项目维护 · {readiness.statusLabel}</span>
            <h2>{project.name || "未命名项目"}</h2>
            <p>项目编号 {project.id}｜{project.groupName ?? "无归属集团"}｜{project.dept || "业务部门待补"}</p>
          </div>
          <div className="inline-actions">
            <button className="button primary" disabled={isSaving} onClick={onSaveAndValidate} type="button">{isSaving ? "保存中..." : "保存并校验"}</button>
            <button className="button" disabled={isSaving} onClick={onSave} type="button">保存</button>
            <button className="button" disabled={isSaving} onClick={onClose} type="button">收起</button>
          </div>
        </header>
        <div className="project-drawer-summary">
          <span className={`chip ${statusClass}`}>{readiness.statusLabel}</span>
          <span className="chip">字段：{readiness.completenessLabel}</span>
          <span className="chip">频次依据：{readiness.frequencyBasis}</span>
          <span className="chip">现场 {project.onsiteMaintainerName ?? "待维护"} / 非现场 {project.offsiteMaintainerName ?? "待维护"}</span>
        </div>
        <div className="project-drawer-body">
          <div className="project-editor-summary">
            <div className="project-editor-title">
              <span className={`chip ${statusClass}`}>{readiness.statusLabel}</span>
              <strong>{project.name || "未命名项目"}</strong>
              <p>{project.groupName ?? "无归属集团"} · {project.dept || "业务部门待补"} · {labelMaps.customerType[project.customerType]} · {labelMaps.bizType[project.bizType]}</p>
            </div>
            <div className="project-editor-facts">
              <div><span>检查对象</span><strong>{labelMaps.partyType[project.partyType]}</strong></div>
              <div><span>风险敞口</span><strong>{(project.exposureBalance / 100_000_000).toFixed(2)} 亿</strong></div>
              <div><span>频次依据</span><strong>{readiness.frequencyBasis}</strong></div>
              <div><span>责任人</span><strong>现场 {project.onsiteMaintainerName ?? "待维护"} / 非现场 {project.offsiteMaintainerName ?? "待维护"}</strong></div>
            </div>
          </div>
          {validationMessage ? <div className={`action-message ${messageTone}`}>{validationMessage}</div> : null}
          {readiness.missingFields.length ? (
            <div className="requirement-guide">
              <div>
                <strong>本项目还差哪些必要信息</strong>
                <p>{activeRequirement?.reason ?? "按待补内容补齐后即可重新校验。"}</p>
              </div>
              <div className="chips editor-alert-chips">
                {readiness.fieldRequirements.map((item) => (
                  <button className={`chip chip-button danger-chip ${activeRequirement?.key === item.key ? "active" : ""}`} type="button" key={item.key} onClick={() => onFocusRequirement(item)} title={item.reason}>
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="requirement-guide success">
              <div>
                <strong>项目字段完整</strong>
                <p>
                  {postSaveNextAction === "freeze_projects"
                    ? canFreezeProjectPool
                      ? "本项目已经满足排期规则需要的项目字段，下一步请重新冻结项目池。"
                      : `本项目字段已完整，仍有 ${missingFieldProjectCount} 个项目字段待补，处理完后再冻结项目池。`
                    : "本项目已经满足排期规则需要的项目字段。"}
                </p>
              </div>
              {postSaveNextAction === "freeze_projects" ? (
                <button className="button primary" disabled={isSaving || !canFreezeProjectPool} onClick={onFreezeProjects} type="button">冻结项目池</button>
              ) : null}
            </div>
          )}
          {ruleImpacts.length ? (
            <div className="requirement-guide">
              <div>
                <strong>规则影响</strong>
                <p>项目字段完整，后续由规则维护处理。</p>
              </div>
              <div className="chips editor-alert-chips">
                {ruleImpacts.map((issue) => (
                  <a className="chip chip-link warning-chip" href={viewHref("rulesInput", { rule: issue.technicalRuleId ?? undefined, project: project.id, panel: "draft" })} key={issue.id}>
                    命中 {issue.technicalRuleId} · 待规则确认
                  </a>
                ))}
              </div>
            </div>
          ) : null}
          <div className="editor-grid project-editor-grid">
            <div className="policy-editor-stack">
              <details className={`policy-editor-section ${activeSection === "basic" ? "active-requirement-section" : ""}`} open={isSectionOpen("basic")} onToggle={(event) => onSectionToggle("basic", event.currentTarget.open)}>
                <summary className="policy-editor-heading"><span>必要字段</span><strong>基础信息</strong></summary>
                {sectionRequirement("basic") ? <p className="requirement-reason">{sectionRequirement("basic")?.reason}</p> : null}
                <div className="form-grid">
                  <label className={`field-label ${isFieldHighlighted("name") ? "field-label-missing" : ""}`}>客户名称<input ref={setFieldRef("name")} className="search" value={project.customerName ?? project.name} onChange={(event) => onUpdate({ name: event.target.value, customerName: event.target.value })} /></label>
                  <label className="field-label">融资项目名称<input className="search" value={project.projectName ?? ""} placeholder="同一客户多笔融资时填写" onChange={(event) => onUpdate({ projectName: event.target.value || null })} /></label>
                  <label className={`field-label ${isFieldHighlighted("dept") ? "field-label-missing" : ""}`}>业务部门<input ref={setFieldRef("dept")} className="search" value={project.dept} onChange={(event) => onUpdate({ dept: event.target.value })} /></label>
                  <label>归属集团编号<input className="search" value={project.groupId ?? ""} onChange={(event) => onUpdate({ groupId: event.target.value || null })} /></label>
                  <label>归属集团名称<input className="search" value={project.groupName ?? ""} onChange={(event) => onUpdate({ groupName: event.target.value || null })} /></label>
                  <label>检查对象<select className="select" value={project.partyType} onChange={(event) => onUpdate({ partyType: event.target.value as Project["partyType"] })}>{Object.entries(labelMaps.partyType).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
                  <label>业务类型<select className="select" value={project.bizType} onChange={(event) => onUpdate({ bizType: event.target.value as Project["bizType"] })}>{Object.entries(labelMaps.bizType).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
                </div>
              </details>
              <details className={`policy-editor-section ${activeSection === "scope" ? "active-requirement-section" : ""}`} open={isSectionOpen("scope")} onToggle={(event) => onSectionToggle("scope", event.currentTarget.open)}>
                <summary className="policy-editor-heading"><span>规则字段</span><strong>入池判断</strong></summary>
                {sectionRequirement("scope") ? <p className="requirement-reason">{sectionRequirement("scope")?.reason}</p> : null}
                <div className="form-grid">
                  <label>客户类型<select className="select" value={project.customerType} onChange={(event) => onUpdate({ customerType: event.target.value as Project["customerType"] })}>{Object.entries(labelMaps.customerType).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
                  <label>风险分类<select className="select" value={project.riskGrade} onChange={(event) => onUpdate({ riskGrade: event.target.value as Project["riskGrade"], isNpl: ["substandard", "doubtful", "loss"].includes(event.target.value) })}>{Object.entries(labelMaps.riskGrade).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
                  <label className="check-line"><input type="checkbox" checked={project.isOverdue ?? false} onChange={(event) => onUpdate({ isOverdue: event.target.checked })} />是否逾期</label>
                  <label>风险敞口余额<input className="search" type="number" value={project.exposureBalance} onChange={(event) => onUpdate({ exposureBalance: Number(event.target.value) })} /></label>
                  <label className={`field-label ${isFieldHighlighted("creditStart") ? "field-label-missing" : ""}`}>授信开始<input ref={setFieldRef("creditStart")} className="search" type="date" value={project.creditStart} onChange={(event) => onUpdate({ creditStart: event.target.value })} /></label>
                  <label className={`field-label ${isFieldHighlighted("creditEnd") ? "field-label-missing" : ""}`}>授信结束<input ref={setFieldRef("creditEnd")} className="search" type="date" value={project.creditEnd} onChange={(event) => onUpdate({ creditEnd: event.target.value })} /></label>
                  <label className="check-line"><input type="checkbox" checked={project.isSettledThisYear} onChange={(event) => onUpdate({ isSettledThisYear: event.target.checked })} />当年结清</label>
                  <label className="check-line"><input type="checkbox" checked={project.isNewWithin1y} onChange={(event) => onUpdate({ isNewWithin1y: event.target.checked })} />当年新增且期限不超过1年</label>
                  <label className="check-line"><input type="checkbox" checked={project.companySpecialRequirement ?? false} onChange={(event) => onUpdate({ companySpecialRequirement: event.target.checked })} />公司特殊要求</label>
                </div>
              </details>
              <details className={`policy-editor-section ${activeSection === "frequency" ? "active-requirement-section" : ""}`} open={isSectionOpen("frequency")} onToggle={(event) => onSectionToggle("frequency", event.currentTarget.open)}>
                <summary className="policy-editor-heading"><span>规则字段</span><strong>频次判断</strong></summary>
                {sectionRequirement("frequency") ? <p className="requirement-reason">{sectionRequirement("frequency")?.reason}</p> : null}
                <div className="form-grid">
                  <label>行业<select className="select" value={project.industry} onChange={(event) => onUpdate({ industry: event.target.value as Project["industry"] })}>{Object.entries(labelMaps.industry).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
                  <label className={`field-label ${isFieldHighlighted("hospitalType") ? "field-label-missing" : ""}`}>医院类型<select ref={setFieldRef("hospitalType")} className="select" value={project.hospitalType ?? ""} onChange={(event) => onUpdate({ hospitalType: event.target.value ? event.target.value as Project["hospitalType"] : null })}><option value="">非医院/待维护</option><option value="public_hospital">公立医院</option><option value="private_hospital">民营医院</option></select></label>
                  <label>初始敞口<input className="search" type="number" value={project.exposureInit} onChange={(event) => onUpdate({ exposureInit: Number(event.target.value) })} /></label>
                  <label className={`field-label ${isFieldHighlighted("termHalf") ? "field-label-missing" : ""}`}>项目中期<input ref={setFieldRef("termHalf")} className="search" type="date" value={project.termHalf ?? ""} onChange={(event) => onUpdate({ termHalf: event.target.value || null })} /></label>
                  <label className={`field-label ${isFieldHighlighted("memberCount") ? "field-label-missing" : ""}`}>集团旗下存量客户数<input ref={setFieldRef("memberCount")} className="search" min={0} step={1} type="number" value={project.memberCount ?? ""} onChange={(event) => onUpdate({ memberCount: event.target.value === "" ? null : Number(event.target.value) })} /></label>
                  <label className={`field-label ${isFieldHighlighted("relatedPartyStockCount") ? "field-label-missing" : ""}`}>担保人/母公司旗下存量客户数<input ref={setFieldRef("relatedPartyStockCount")} className="search" min={0} step={1} type="number" value={project.relatedPartyStockCount ?? ""} onChange={(event) => onUpdate({ relatedPartyStockCount: event.target.value === "" ? null : Number(event.target.value) })} /></label>
                  <label className={`field-label ${isFieldHighlighted("gridConnected") ? "field-label-missing" : ""}`}>并网情况<select ref={setFieldRef("gridConnected")} className="select" value={project.gridConnected === null ? "" : String(project.gridConnected)} onChange={(event) => onUpdate({ gridConnected: event.target.value === "" ? null : event.target.value === "true" })}><option value="">待维护</option><option value="true">是</option><option value="false">否</option></select></label>
                  <label className={`field-label ${isFieldHighlighted("accountMonitored") ? "field-label-missing" : ""}`}>账户监管<select ref={setFieldRef("accountMonitored")} className="select" value={project.accountMonitored === null ? "" : String(project.accountMonitored)} onChange={(event) => onUpdate({ accountMonitored: event.target.value === "" ? null : event.target.value === "true" })}><option value="">待维护</option><option value="true">是</option><option value="false">否</option></select></label>
                  <label className={`field-label ${isFieldHighlighted("repayClean3y") ? "field-label-missing" : ""}`}>近三年还款正常<select ref={setFieldRef("repayClean3y")} className="select" value={project.repayClean3y === null ? "" : String(project.repayClean3y)} onChange={(event) => onUpdate({ repayClean3y: event.target.value === "" ? null : event.target.value === "true" })}><option value="">待维护</option><option value="true">是</option><option value="false">否</option></select></label>
                  <label className="check-line"><input type="checkbox" checked={project.isWarning} onChange={(event) => onUpdate({ isWarning: event.target.checked })} />预警信号</label>
                  <label className={`field-label ${isFieldHighlighted("warningPlan") ? "field-label-missing" : ""}`}>预警处理方案<input ref={setFieldRef("warningPlan")} className="search" value={project.warningPlan ?? ""} onChange={(event) => onUpdate({ warningPlan: event.target.value || null })} /></label>
                  <label className={`wide-field field-label ${isFieldHighlighted("approvalRequirement") ? "field-label-missing" : ""}`}>批复/决议授信后管理要求<textarea ref={setFieldRef("approvalRequirement")} value={project.approvalRequirement ?? ""} onChange={(event) => onUpdate({ approvalRequirement: event.target.value || null })} /></label>
                </div>
              </details>
              <details className={`policy-editor-section ${activeSection === "owner" ? "active-requirement-section" : ""}`} open={isSectionOpen("owner")} onToggle={(event) => onSectionToggle("owner", event.currentTarget.open)}>
                <summary className="policy-editor-heading"><span>必要字段</span><strong>责任人</strong></summary>
                {sectionRequirement("owner") ? <p className="requirement-reason">{sectionRequirement("owner")?.reason}</p> : null}
                <div className="form-grid">
                  <label className={`field-label ${isFieldHighlighted("primaryResponsibleDept") ? "field-label-missing" : ""}`}>主责口径<select ref={setFieldRef("primaryResponsibleDept")} className="select" value={project.primaryResponsibleDept ?? ""} onChange={(event) => onUpdate({ primaryResponsibleDept: event.target.value ? event.target.value as Project["primaryResponsibleDept"] : undefined })}><option value="">待选择</option>{projectResponsibilityOptions.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}</select></label>
                  <label>现场维护人<select className="select" value={project.onsiteMaintainerId ?? ""} onChange={(event) => {
                    const person = people.find((item) => item.id === event.target.value);
                    onUpdate({ onsiteMaintainerId: event.target.value || null, onsiteMaintainerName: person?.name ?? null });
                  }}><option value="">待维护</option>{people.map((person) => <option value={person.id} key={person.id}>{person.name}</option>)}</select></label>
                  <label>非现场维护人<select className="select" value={project.offsiteMaintainerId ?? ""} onChange={(event) => {
                    const person = people.find((item) => item.id === event.target.value);
                    onUpdate({ offsiteMaintainerId: event.target.value || null, offsiteMaintainerName: person?.name ?? null });
                  }}><option value="">待维护</option>{people.map((person) => <option value={person.id} key={person.id}>{person.name}</option>)}</select></label>
                  <label>配合部门<input className="search" value={project.assistingDept ?? ""} onChange={(event) => onUpdate({ assistingDept: event.target.value || null })} /></label>
                </div>
              </details>
              <details className="policy-editor-section">
                <summary className="policy-editor-heading"><span>可选字段</span><strong>排期约束</strong></summary>
                <div className="form-grid">
                  <label>优先检查月份<input className="search" type="number" min={1} max={12} value={project.preferredInspectionMonth ?? ""} onChange={(event) => onUpdate({ preferredInspectionMonth: event.target.value === "" ? null : Number(event.target.value) })} /></label>
                  <label>不可排月份<input className="search" value={(project.unavailableMonths ?? []).join(",")} onChange={(event) => onUpdate({ unavailableMonths: parseNumberList(event.target.value) })} /></label>
                </div>
                <div className="check-chip-grid">
                  {offsiteChannelOptions.map((channel) => {
                    const selected = project.offsiteInfoChannels?.includes(channel) ?? false;
                    return (
                      <label className="check-line compact" key={channel}>
                        <input type="checkbox" checked={selected} onChange={(event) => {
                          const current = project.offsiteInfoChannels ?? [];
                          onUpdate({ offsiteInfoChannels: event.target.checked ? [...current, channel] : current.filter((item) => item !== channel) });
                        }} />
                        {channel}
                      </label>
                    );
                  })}
                </div>
              </details>
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}

/**
 * 同一客户有多笔融资时，在项目行上标出来：检查按客户算，任务只落在代表项目上，
 * 其余融资不会各自再排一次。不标的话业务会以为漏排了。
 */
export const customerFinancingNote = (customerIndex: ReturnType<typeof buildCustomerIndex>, project: Project) => {
  const customer = customerIndex.byProjectId.get(project.id);
  if (!customer || customer.projectIds.length <= 1) return null;
  const isRepresentative = customer.representativeProjectId === project.id;
  return (
    <div className={`muted ${isRepresentative ? "" : "field-label-missing"}`}>
      {isRepresentative
        ? `同客户 ${customer.projectIds.length} 笔融资，检查合并在本项目上`
        : `同客户 ${customer.projectIds.length} 笔融资，检查已合并到 ${customer.representativeProjectId}`}
    </div>
  );
};

/** 汇总带的筛选口径：待办类型，外加「本年免检」「已就绪」两种无待办状态。 */
type TodoFilter = PublishIssue["kind"] | "all" | "excluded" | "ready";

export function ProjectInputView({
  planning,
  projects,
  people,
  officialRuns,
  tagLibrary,
  tagCoverage,
  issueBoard,
  routeState,
  onNavigate,
  request
}: {
  planning: PlanningYearWorkspace;
  projects: Project[];
  people: Person[];
  officialRuns: SchedulingRun[];
  tagLibrary: TagDefinition[];
  tagCoverage: TagCoverageSummary;
  issueBoard: IssueBoard;
  routeState: RouteState;
  onNavigate: (view: View, params?: RouteState) => void;
  request: WorkspaceRequest;
}) {
  const issues = planning.projectChangeSet.issues;
  // 检查以客户为单位（细则第八条）。同一客户的多笔融资在表格里标出来，
  // 业务才看得出「这个客户今年一共几次」而不是逐笔各看各的。
  const customerIndex = useMemo(() => buildCustomerIndex(projects), [projects]);
  const exemptedProjects = projects.filter(projectIsExempted);
  // 全部类型的待办按项目建索引（口径类是跨项目聚合的，issuesByProject 会按 projectIds 展开）。
  // 「待处理事项」列和上方的规则影响面板共用这一份，不再各建各的。
  const todoIssuesByProject = issuesByProject(issueBoard);
  const readinessByProject = new Map(projects.map((project) => [project.id, projectSchedulingReadiness(project)]));
  const todoByProject = new Map(
    projects.map((project) => [
      project.id,
      projectTodoSummary(
        todoIssuesByProject.get(project.id) ?? [],
        readinessByProject.get(project.id) ?? projectSchedulingReadiness(project)
      )
    ])
  );
  const ruleImpactsByProject = new Map<string, PublishIssue[]>(
    [...todoIssuesByProject].map(([projectId, list]) => [projectId, list.filter((issue) => issue.kind === "rule_gap")])
  );
  // 汇总带按「待处理事项」组织，和表格最后一列同源，点击即筛选下方表格。
  // 原先这里是六个各不相干的口径（规则影响、待补项目字段、主责待维护…），
  // 看完仍然不知道「我现在该做什么」。
  const todoCount = (kind: PublishIssue["kind"]) =>
    projects.filter((project) => (todoIssuesByProject.get(project.id) ?? []).some((issue) => issue.kind === kind)).length;
  const readyCount = projects.filter((project) => {
    const todo = todoByProject.get(project.id);
    return todo?.label === "已就绪";
  }).length;
  const stats: ReadonlyArray<readonly [string, number, string, TodoFilter]> = [
    ["检查对象", projects.length, "", "all"],
    ["待人工确认", todoCount("manual_confirm"), todoCount("manual_confirm") ? "warn" : "good", "manual_confirm"],
    ["待补客户数据", todoCount("project_data_gap"), todoCount("project_data_gap") ? "bad" : "good", "project_data_gap"],
    ["待补检查口径", todoCount("rule_gap"), todoCount("rule_gap") ? "bad" : "good", "rule_gap"],
    ["本年免检", exemptedProjects.length, "", "excluded"],
    ["已就绪", readyCount, "good", "ready"]
  ] as const;
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<ProjectReadinessFilter>("all");
  const [todoFilter, setTodoFilter] = useState<TodoFilter>("all");
  const [draft, setDraft] = useState<Project | null>(null);
  const [isProjectDrawerOpen, setIsProjectDrawerOpen] = useState(false);
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);
  const [isBulkDeleteConfirmOpen, setIsBulkDeleteConfirmOpen] = useState(false);
  const [isEnergyWorkbenchOpen, setIsEnergyWorkbenchOpen] = useState(false);
  const [energyFilter, setEnergyFilter] = useState<EnergyMissingFilter>("any");
  const [selectedEnergyProjectIds, setSelectedEnergyProjectIds] = useState<string[]>([]);
  const [energyBulkValues, setEnergyBulkValues] = useState<Record<EnergyFieldKey, EnergyBulkValue>>(emptyEnergyBulkValues);
  const [activeRequirementKey, setActiveRequirementKey] = useState<string | null>(null);
  const [activeRequirementRevealToken, setActiveRequirementRevealToken] = useState(0);
  const [validationMessage, setValidationMessage] = useState("");
  const [projectSaveState, setProjectSaveState] = useState<ProjectSaveState>("idle");
  const [postSaveNextAction, setPostSaveNextAction] = useState<ProjectPostSaveNextAction>("none");
  const [projectActionMessage, setProjectActionMessage] = useState("");
  const [bulkDeleteMessage, setBulkDeleteMessage] = useState("");
  const [energyBulkMessage, setEnergyBulkMessage] = useState("");
  const [openProjectSections, setOpenProjectSections] = useState<ProjectFieldSection[]>(coreProjectFieldSections);
  const [importMessage, setImportMessage] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const tableSectionRef = useRef<HTMLElement | null>(null);
  const energyWorkbenchRef = useRef<HTMLElement | null>(null);
  const fieldRefs = useRef<Record<string, HTMLElement | null>>({});
  const suppressedProjectRouteRef = useRef<string | null>(null);
  const missingFieldProjects = projects.filter((project) => readinessByProject.get(project.id)?.status === "missing_fields");
  const rows = projects
    .filter((project) => (query ? `${project.id}${project.name}${project.groupName ?? ""}${project.customerType}${project.dept}`.includes(query) : true))
    .filter((project) => (statusFilter === "all" ? true : readinessByProject.get(project.id)?.status === statusFilter))
    .filter((project) => {
      if (todoFilter === "all") return true;
      if (todoFilter === "excluded") return readinessByProject.get(project.id)?.status === "excluded";
      if (todoFilter === "ready") return todoByProject.get(project.id)?.label === "已就绪";
      return (todoIssuesByProject.get(project.id) ?? []).some((issue) => issue.kind === todoFilter);
    });
  const selectedProjectIdSet = new Set(selectedProjectIds);
  const selectedProjects = projects.filter((project) => selectedProjectIdSet.has(project.id));
  const visibleProjectIds = rows.map((project) => project.id);
  const visibleProjectIdSet = new Set(visibleProjectIds);
  const selectedVisibleCount = rows.filter((project) => selectedProjectIdSet.has(project.id)).length;
  const allVisibleSelected = rows.length > 0 && selectedVisibleCount === rows.length;
  const hasOfficialRuns = officialRuns.some((run) => run.runType === "official");
  const selectedReadyCount = selectedProjects.filter((project) => readinessByProject.get(project.id)?.status === "ready").length;
  const selectedMissingFieldCount = selectedProjects.filter((project) => readinessByProject.get(project.id)?.status === "missing_fields").length;
  const selectedRuleImpactCount = selectedProjects.filter((project) => (ruleImpactsByProject.get(project.id) ?? []).length > 0).length;
  const energyScopeProjects = projects.filter(isEnergyR5ScopeProject);
  const energyPendingProjects = energyScopeProjects.filter(needsEnergyExemptionReview);
  const energyRows = energyPendingProjects.filter((project) => (energyFilter === "any" ? true : energyFieldMissing(project, energyFilter)));
  const energyRowIdSet = new Set(energyRows.map((project) => project.id));
  const selectedEnergyIdSet = new Set(selectedEnergyProjectIds);
  const selectedEnergyProjects = projects.filter((project) => selectedEnergyIdSet.has(project.id) && needsEnergyExemptionReview(project));
  const selectedVisibleEnergyCount = energyRows.filter((project) => selectedEnergyIdSet.has(project.id)).length;
  const allVisibleEnergySelected = energyRows.length > 0 && selectedVisibleEnergyCount === energyRows.length;
  const previewEnergyProjects = selectedEnergyProjects.map((project) => applyEnergyPreviewUpdates(project, energyBulkValues));
  const previewResolvedCount = previewEnergyProjects.filter((project) => !needsEnergyExemptionReview(project)).length;
  const previewR5Count = previewEnergyProjects.filter(satisfiesEnergyExemption).length;
  const previewStillPendingCount = previewEnergyProjects.filter(needsEnergyExemptionReview).length;
  const energyUpdates = Object.fromEntries(
    energyFieldKeys
      .filter((field) => energyBulkValues[field] !== "keep")
      .map((field) => [field, energyBulkValues[field] === "true"])
  ) as Partial<Record<EnergyFieldKey, boolean>>;
  const canSubmitEnergyBulk = selectedEnergyProjects.length > 0 && Object.keys(energyUpdates).length > 0;
  const missingEnergyCounts = {
    any: energyPendingProjects.length,
    ...(Object.fromEntries(
      energyExemptionFields.map((field) => [
        field,
        energyPendingProjects.filter((project) => energyFieldMissing(project, field)).length
      ])
    ) as Record<EnergyFieldKey, number>)
  } satisfies Record<EnergyMissingFilter, number>;

  const updateDraft = (patch: Partial<Project>) => {
    if (!draft) return;
    setDraft(syncProjectTags({ ...draft, ...patch }, tagLibrary));
  };
  const setFieldRef = (fieldName: string) => (node: HTMLElement | null) => {
    fieldRefs.current[fieldName] = node;
  };
  const projectRouteKey = (projectId?: string | null, field?: string | null) => `${projectId ?? ""}:${field ?? ""}`;
  const openProjectEditor = (project: Project, requirementKey?: string | null) => {
    suppressedProjectRouteRef.current = null;
    const fieldRequirements = getProjectFieldRequirements(project);
    const targetRequirement = requirementKey
      ? fieldRequirements.find((item) => item.key === requirementKey || item.fieldNames.includes(requirementKey)) ?? null
      : fieldRequirements[0] ?? null;
    setDraft(project);
    setIsProjectDrawerOpen(true);
    setActiveRequirementKey(targetRequirement?.key ?? null);
    setOpenProjectSections(coreProjectFieldSections);
    if (requirementKey && targetRequirement) setActiveRequirementRevealToken((current) => current + 1);
    setValidationMessage("");
    setProjectSaveState("idle");
    setPostSaveNextAction("none");
    if (typeof window !== "undefined") {
      window.history.pushState(null, "", viewHref("projectInput", { project: project.id, field: requirementKey ?? undefined, projectStatus: statusFilter, section: "projectTable" }));
    }
  };
  useEffect(() => {
    if (!routeState.project) return;
    if (suppressedProjectRouteRef.current === projectRouteKey(routeState.project, routeState.field)) return;
    const project = projects.find((item) => item.id === routeState.project);
    if (!project) return;
    openProjectEditor(project, routeState.field ?? null);
  }, [routeState.project, routeState.field, projects]);
  useEffect(() => {
    const projectIds = new Set(projects.map((project) => project.id));
    setSelectedProjectIds((current) => {
      const next = current.filter((id) => projectIds.has(id));
      return next.length === current.length ? current : next;
    });
    setSelectedEnergyProjectIds((current) => {
      const next = current.filter((id) => projectIds.has(id));
      return next.length === current.length ? current : next;
    });
  }, [projects]);
  useEffect(() => {
    if (routeState.projectStatus) {
      setQuery("");
      setStatusFilter(routeState.projectStatus);
    }
    if (routeState.section === "projectTable") {
      scrollToSectionElement(tableSectionRef.current);
    }
  }, [routeState.projectStatus, routeState.section]);
  const handleProjectSectionToggle = (section: ProjectFieldSection, open: boolean) => {
    setOpenProjectSections((current) => {
      if (open) return [...new Set([...current, section])];
      return current.filter((item) => item !== section);
    });
  };
  const focusRequirement = (requirement: ProjectFieldRequirement) => {
    setActiveRequirementKey(requirement.key);
    setOpenProjectSections((current) => [...new Set([...current, requirement.section])]);
    setActiveRequirementRevealToken((current) => current + 1);
  };
  const persistProjectDraft = async () => {
    if (!draft) return null;
    const validationError = validateProjectDraft(draft);
    if (validationError) {
      setProjectSaveState("error");
      setPostSaveNextAction("none");
      setValidationMessage(validationError);
      return null;
    }
    setProjectSaveState("saving");
    setPostSaveNextAction("none");
    setValidationMessage("正在保存并重新校验项目字段...");
    try {
      const saved = await request<Project>(`/projects/${draft.id}`, { method: "PATCH", body: JSON.stringify(projectSavePayload(draft)) });
      suppressedProjectRouteRef.current = projectRouteKey(saved.id, routeState.field ?? activeRequirementKey);
      setProjectSaveState("success");
      return saved;
    } catch (error) {
      setProjectSaveState("error");
      setPostSaveNextAction("none");
      setValidationMessage(error instanceof Error ? error.message : "保存失败，请稍后重试。");
      return null;
    }
  };
  const saveDraft = async () => {
    if (!draft) return;
    const saved = await persistProjectDraft();
    if (!saved) return;
    setProjectActionMessage("项目信息已保存，项目池需重新冻结后再生成或发布排期。");
    closeProjectDrawer();
  };
  const saveDraftAndValidate = async () => {
    if (!draft) return;
    const saved = await persistProjectDraft();
    if (!saved) return;
    const nextReadiness = projectSchedulingReadiness(saved);
    const nextRequirement = nextReadiness.fieldRequirements[0] ?? null;
    setDraft(saved);
    setActiveRequirementKey(nextRequirement?.key ?? null);
    if (nextRequirement) {
      setPostSaveNextAction("continue_fields");
      setOpenProjectSections((current) => [...new Set([...coreProjectFieldSections, ...current, nextRequirement.section])]);
      setActiveRequirementRevealToken((current) => current + 1);
      setValidationMessage(`已保存。仍需补充：${nextReadiness.missingFields.join("、")}`);
    } else {
      setPostSaveNextAction("freeze_projects");
      setOpenProjectSections(coreProjectFieldSections);
      setValidationMessage("项目字段已完整，下一步请重新冻结项目池。");
    }
  };
  const addProject = async () => {
    const project = await request<Project>("/projects", { method: "POST", body: JSON.stringify({ name: "新增项目" }) });
    openProjectEditor(project);
  };
  const importExcel = async (file: File | null) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".xlsx")) {
      setImportMessage("请上传 .xlsx 格式的年度项目表");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    const formData = new FormData();
    formData.append("file", file);
    try {
      const result = await request<{ importedProjects: number; batch: { filename: string } }>(`/planning-years/${planning.year}/projects/import`, {
        method: "POST",
        body: formData
      });
      setImportMessage(`已导入 ${result.importedProjects} 条项目数据，项目池需重新冻结`);
    } catch (error) {
      setImportMessage(error instanceof Error ? error.message : "导入失败，请检查 Excel 文件");
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };
  const freezeProjects = async () => {
    try {
      await request(`/planning-years/${planning.year}/projects/freeze`, { method: "POST" });
      setProjectActionMessage("项目池已重新冻结，发布状态已按最新项目数据校验。");
      if (isProjectDrawerOpen) {
        setProjectSaveState("success");
        setPostSaveNextAction("none");
        setValidationMessage("项目池已重新冻结，发布状态已按最新项目数据校验。");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "冻结项目池失败，请稍后重试。";
      setProjectActionMessage(message);
      if (isProjectDrawerOpen) {
        setProjectSaveState("error");
        setValidationMessage(message);
      }
    }
  };
  const toggleProjectSelection = (projectId: string, checked: boolean) => {
    setSelectedProjectIds((current) => checked ? [...new Set([...current, projectId])] : current.filter((id) => id !== projectId));
  };
  const toggleVisibleSelection = (checked: boolean) => {
    setSelectedProjectIds((current) => checked
      ? [...new Set([...current, ...visibleProjectIds])]
      : current.filter((id) => !visibleProjectIdSet.has(id))
    );
  };
  const bulkDeleteProjects = async () => {
    if (!selectedProjectIds.length) return;
    const idsToDelete = [...selectedProjectIds];
    const idSet = new Set(idsToDelete);
    try {
      const result = await request<{ deletedCount: number; deletedProjectIds: string[]; remainingProjects: number }>("/projects/bulk-delete", {
        method: "POST",
        body: JSON.stringify({ projectIds: idsToDelete })
      });
      setSelectedProjectIds([]);
      setIsBulkDeleteConfirmOpen(false);
      setBulkDeleteMessage(`已移出 ${result.deletedCount} 个项目，项目池需重新冻结`);
      if (draft && idSet.has(draft.id)) {
        setIsProjectDrawerOpen(false);
        setDraft(null);
      }
      if (typeof window !== "undefined" && routeState.project && idSet.has(routeState.project)) {
        window.history.pushState(null, "", viewHref("projectInput", { projectStatus: statusFilter, section: "projectTable" }));
      }
    } catch (error) {
      setBulkDeleteMessage(error instanceof Error ? readableApiError(error.message) : "批量移出失败，请稍后重试");
    }
  };
  const openEnergyWorkbench = (filter: EnergyMissingFilter = "any") => {
    setIsEnergyWorkbenchOpen(true);
    setEnergyFilter(filter);
    setStatusFilter("missing_fields");
    setEnergyBulkMessage("");
    if (typeof window !== "undefined") {
      window.history.pushState(null, "", viewHref("projectInput", { projectStatus: "missing_fields", section: "projectTable" }));
    }
    window.setTimeout(() => scrollToSectionElement(energyWorkbenchRef.current), 0);
  };
  const toggleEnergySelection = (projectId: string, checked: boolean) => {
    setSelectedEnergyProjectIds((current) => checked ? [...new Set([...current, projectId])] : current.filter((id) => id !== projectId));
  };
  const toggleVisibleEnergySelection = (checked: boolean) => {
    setSelectedEnergyProjectIds((current) => checked
      ? [...new Set([...current, ...energyRows.map((project) => project.id)])]
      : current.filter((id) => !energyRowIdSet.has(id))
    );
  };
  const submitEnergyBulkUpdate = async () => {
    if (!canSubmitEnergyBulk) return;
    try {
      const result = await request<{
        updatedCount: number;
        afterSummary: { pendingEnergyProjects: number; r5ExemptedProjects: number };
        r5CandidateProjectIds: string[];
      }>("/projects/bulk-update-energy-fields", {
        method: "POST",
        body: JSON.stringify({
          projectIds: selectedEnergyProjectIds,
          updates: energyUpdates,
          reason: "导入后批量确认能源豁免条件"
        })
      });
      setEnergyBulkMessage(
        `已确认 ${result.updatedCount} 个能源环保项目。当前仍待确认 ${result.afterSummary.pendingEnergyProjects} 个，预计命中 R5 免现场 ${result.afterSummary.r5ExemptedProjects} 个。`
      );
      setSelectedEnergyProjectIds([]);
      setEnergyBulkValues(emptyEnergyBulkValues());
      setBulkDeleteMessage("能源豁免字段已更新，项目池需重新冻结");
    } catch (error) {
      setEnergyBulkMessage(error instanceof Error ? readableApiError(error.message) : "批量确认失败，请稍后重试");
    }
  };

  const statusOptions: Array<{ value: ProjectReadinessFilter; label: string }> = [
    { value: "all", label: "全部" },
    { value: "ready", label: "可排期" },
    { value: "missing_fields", label: "字段待补" },
    { value: "excluded", label: "免检" }
  ];
  const draftReadiness = draft ? projectSchedulingReadiness(draft) : null;
  const draftRuleImpacts = draft ? ruleImpactsByProject.get(draft.id) ?? [] : [];
  const activeRequirement = draftReadiness?.fieldRequirements.find((item) => item.key === activeRequirementKey) ?? draftReadiness?.fieldRequirements[0] ?? null;
  const activeSection = activeRequirement?.section ?? null;
  const isSectionOpen = (section: ProjectFieldSection) => openProjectSections.includes(section);
  const sectionRequirement = (section: ProjectFieldSection) =>
    activeRequirement?.section === section ? activeRequirement : null;
  const isFieldHighlighted = (fieldName: string) => activeRequirement?.fieldNames.includes(fieldName) ?? false;
  const openFirstMissingProject = () => {
    const project = missingFieldProjects[0];
    if (!project) return;
    setStatusFilter("missing_fields");
    openProjectEditor(project);
  };
  const handleTodoCardClick = (filter: TodoFilter) => {
    setQuery("");
    setTodoFilter(filter);
    // 两个筛选口径同时生效会得到一张空表，而界面上看不出是哪一个筛掉的。
    // 点汇总带就以待办口径为准，把状态口径复位。
    setStatusFilter("all");
    scrollToSectionElement(tableSectionRef.current);
  };
  const closeProjectDrawer = () => {
    suppressedProjectRouteRef.current = projectRouteKey(routeState.project ?? draft?.id, routeState.field);
    setIsProjectDrawerOpen(false);
    setDraft(null);
    setValidationMessage("");
    setProjectSaveState("idle");
    setPostSaveNextAction("none");
    if (typeof window !== "undefined") {
      window.history.pushState(null, "", viewHref("projectInput", { projectStatus: statusFilter, section: "projectTable" }));
    }
  };

  useEffect(() => {
    if (!draft || !activeRequirement || !activeRequirementRevealToken) return;
    const targetField = activeRequirement.fieldNames[0];
    if (!targetField) return;
    const timer = window.setTimeout(() => {
      const target = fieldRefs.current[targetField];
      target?.scrollIntoView({ block: "center", behavior: "smooth" });
      if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement) {
        target.focus();
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [activeRequirementRevealToken, draft?.id, activeRequirement?.key]);

  return (
    <div className="stack">
      <section className="panel project-overview-panel">
        <div className="section-title">
          <div>
            <h2>整体概览</h2>
            <span>把待排期项目维护到满足排期规则所需字段的状态。</span>
          </div>
          <div className="inline-actions">
            <input ref={fileInputRef} className="hidden-file-input" type="file" accept=".xlsx" onChange={(event) => void importExcel(event.target.files?.[0] ?? null)} />
            <button className="button" type="button" onClick={() => fileInputRef.current?.click()}>
              <FileSpreadsheet size={15} />
              导入 Excel
            </button>
            <button className="button" type="button" onClick={addProject}>
              <FileSpreadsheet size={15} />
              手动新增
            </button>
            <button className="button" type="button" disabled={!missingFieldProjects.length} onClick={openFirstMissingProject}>
              <AlertTriangle size={15} />
              处理待补项目
            </button>
            <button className="button primary" type="button" disabled={missingFieldProjects.length > 0} onClick={freezeProjects}>
              <ShieldCheck size={15} />
              冻结项目池
            </button>
            {/* 禁用的主动作必须说明「做什么才能亮」。首页「暂不可发布：年度项目池需冻结」
                正指向这里——到了这儿看到一个灰按钮却没有下文，路就又断了。 */}
            {missingFieldProjects.length ? (
              <span className="muted small">先补齐 {missingFieldProjects.length} 个项目的必填字段才能冻结</span>
            ) : null}
            {/* 提示必须紧贴按钮。此前它渲染在面板最底部，中间隔着指标网格和能源卡片，
                点完之后提示出现在屏幕外——用户看到的就是「点了没反应」。 */}
            {projectActionMessage ? (
              <span className={`inline-result ${projectActionMessage.includes("失败") ? "error" : "success"}`}>{projectActionMessage}</span>
            ) : null}
          </div>
        </div>
        <div className="project-overview-body">
          <div className="audit-grid compact-grid">
            {stats.map(([label, value, tone, filter]) => (
              <MetricAction
                active={todoFilter === filter}
                key={label}
                label={label}
                onClick={() => handleTodoCardClick(filter)}
                title={filter === "all" ? "显示全部检查对象" : `只看${label}的项目`}
                tone={tone as "" | "good" | "bad" | "warn"}
                value={value}
              />
            ))}
          </div>
          <div className="detail-grid">
            <div><span>项目池状态</span><strong>{planning.activeSnapshotId ? "已冻结" : "需重新冻结"}</strong></div>
            <div><span>最近导入</span><strong>{planning.projectBatch.filename}</strong></div>
            <div><span>数据行数</span><strong>{planning.projectBatch.dataRows} 条</strong></div>
            <div><span>字段校验</span><strong>{missingFieldProjects.length ? `${missingFieldProjects.length} 个项目待补` : "已满足排期字段"}</strong></div>
          </div>
          {energyScopeProjects.length ? (
            <div className="energy-bulk-card">
              <div className="section-title compact-section-title">
                <div>
                  <h3>能源环保字段待确认</h3>
                  <span>并网情况、账户监管、近三年还款正常会影响 R5 是否免现场检查。</span>
                </div>
                <div className="inline-actions">
                  {/* 这五项事实多半要向客户经理或电站方逐个去问，不可能坐在这个页面上填完。
                      先导出一张表拿去线下收集，收齐了再回来批量录入。
                      导出放在这张卡上而不是工作台里：工作台在没有待确认项时打不开，
                      而这张表恰恰是「还没开始收集」时最需要的东西。 */}
                  <a className="button" href="/api/export?kind=energy-exemption&scope=all" download>
                    <Download size={15} />
                    导出补录表
                  </a>
                  <button className="button primary" type="button" disabled={!energyPendingProjects.length} onClick={() => openEnergyWorkbench("any")}>
                    <Check size={15} />
                    批量确认能源豁免条件
                  </button>
                </div>
              </div>
              <div className="energy-metric-grid">
                {([
                  ["any", "待确认项目数", "查看全部能源环保待确认项目"],
                  ["gridConnected", "并网情况缺失", "只看缺并网情况"],
                  ["accountMonitored", "账户监管缺失", "只看缺账户监管"],
                  ["repayClean3y", "近三年还款正常缺失", "只看缺还款正常"]
                ] as const).map(([filter, label, title]) => (
                  <MetricAction
                    active={isEnergyWorkbenchOpen && energyFilter === filter}
                    href={viewHref("projectInput", { projectStatus: "missing_fields", section: "projectTable" })}
                    key={filter}
                    label={label}
                    onClick={(event) => {
                      event.preventDefault();
                      openEnergyWorkbench(filter);
                    }}
                    tone={missingEnergyCounts[filter] ? "warn" : "good"}
                    title={title}
                    value={missingEnergyCounts[filter]}
                  />
                ))}
                <MetricAction
                  active={false}
                  href={viewHref("projectInput", { projectStatus: "ready", section: "projectTable" })}
                  label="可能影响 R5 豁免"
                  onClick={(event) => {
                    event.preventDefault();
                    openEnergyWorkbench("any");
                  }}
                  tone={missingEnergyCounts.any ? "warn" : "good"}
                  title="字段补齐后由系统按 R5 重新判断是否免现场"
                  value={energyPendingProjects.length}
                />
              </div>
            </div>
          ) : null}
          {importMessage ? <p className="helper-text">{importMessage}</p> : null}
          {bulkDeleteMessage ? <p className="helper-text">{bulkDeleteMessage}</p> : null}
        </div>
      </section>

      {isEnergyWorkbenchOpen ? (
        <section className="panel energy-workbench" ref={energyWorkbenchRef}>
          <div className="section-title">
            <div>
              <h2>能源豁免条件批量确认工作台</h2>
              <span>本次仅确认项目事实字段，不直接人工改写检查频次；系统将按 R5 重新判断是否免现场。</span>
            </div>
            <button className="button" type="button" onClick={() => setIsEnergyWorkbenchOpen(false)}>收起</button>
          </div>
          <div className="energy-filter-row">
            {(Object.keys(energyFilterLabels) as EnergyMissingFilter[]).map((filter) => (
              <button
                className={`chip chip-button ${energyFilter === filter ? "active" : ""}`}
                key={filter}
                onClick={() => setEnergyFilter(filter)}
                type="button"
              >
                {energyFilterLabels[filter]} · {missingEnergyCounts[filter]}
              </button>
            ))}
          </div>
          <div className={`bulk-action-bar ${selectedEnergyProjects.length ? "active" : ""}`}>
            <div>
              <strong>已选择 {selectedEnergyProjects.length} 个能源环保项目</strong>
              <span>{energyRows.length ? `当前筛选结果 ${energyRows.length} 个，已选 ${selectedVisibleEnergyCount} 个` : "当前筛选下暂无待确认项目"}</span>
            </div>
            <div className="inline-actions">
              <button className="button" type="button" disabled={!energyRows.length} onClick={() => toggleVisibleEnergySelection(!allVisibleEnergySelected)}>
                {allVisibleEnergySelected ? "取消当前筛选" : "全选当前筛选"}
              </button>
              <button className="button" type="button" disabled={!selectedEnergyProjects.length} onClick={() => setSelectedEnergyProjectIds([])}>
                清空选择
              </button>
            </div>
          </div>
          <div className="energy-bulk-editor">
            {energyFieldKeys.map((field) => (
              <label key={field}>
                {energyFieldLabels[field]}
                <select
                  className="select"
                  value={energyBulkValues[field]}
                  onChange={(event) => setEnergyBulkValues((current) => ({ ...current, [field]: event.target.value as EnergyBulkValue }))}
                >
                  <option value="keep">保持不变</option>
                  <option value="true">是</option>
                  <option value="false">否</option>
                </select>
              </label>
            ))}
            <div className="energy-preview-card">
              <span>保存前影响预览</span>
              <strong>
                {selectedEnergyProjects.length
                  ? `${previewResolvedCount} 个可完成字段确认，${previewR5Count} 个可能免现场，${previewStillPendingCount} 个仍待确认`
                  : "请选择项目并设置字段后预览"}
              </strong>
              <p>确认并重新校验后，候选排期、项目标签、待办数字和规则判断会同步刷新。</p>
            </div>
            <button className="button primary" type="button" disabled={!canSubmitEnergyBulk} onClick={submitEnergyBulkUpdate}>
              确认并重新校验
            </button>
          </div>
          {energyBulkMessage ? <div className={`action-message ${energyBulkMessage.includes("失败") || energyBulkMessage.includes("仅允许") ? "error" : "success"}`}>{energyBulkMessage}</div> : null}
          <div className="table-wrap">
            <table className="energy-workbench-table">
              <thead>
                <tr>
                  <th className="selection-cell">
                    <input
                      aria-label="选择当前能源环保筛选结果"
                      checked={allVisibleEnergySelected}
                      disabled={!energyRows.length}
                      onChange={(event) => toggleVisibleEnergySelection(event.target.checked)}
                      type="checkbox"
                    />
                  </th>
                  <th>项目</th>
                  <th>集团/客户</th>
                  <th>剩余敞口</th>
                  <th>并网情况</th>
                  <th>账户监管</th>
                  <th>近三年还款正常</th>
                  <th>当前规则判断</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {energyRows.length ? energyRows.map((project) => {
                  const selected = selectedEnergyIdSet.has(project.id);
                  return (
                    <tr className={selected ? "selected-row" : ""} key={project.id}>
                      <td className="selection-cell">
                        <input
                          aria-label={`选择${project.name || project.id}`}
                          checked={selected}
                          onChange={(event) => toggleEnergySelection(project.id, event.target.checked)}
                          type="checkbox"
                        />
                      </td>
                      <td>
                        <div className="project-name">{project.name || "未命名项目"}</div>
                        <div className="muted">{project.id} · {labelMaps.bizType[project.bizType]}</div>
                      </td>
                      <td>
                        <div className="project-name">{project.groupName ?? "无归属集团"}</div>
                        <div className="muted">{labelMaps.customerType[project.customerType]}</div>
                      </td>
                      <td>{(project.exposureBalance / 100_000_000).toFixed(2)} 亿</td>
                      {energyFieldKeys.map((field) => (
                        <td key={field}>
                          <span className={`chip ${energyFieldMissing(project, field) ? "warning-chip" : project[field] ? "success-chip" : ""}`}>
                            {energyFieldLabels[field].replace("情况", "").replace("正常", "")}：{energyBooleanLabel(project[field])}
                          </span>
                        </td>
                      ))}
                      <td>
                        <div className="project-name">{needsEnergyExemptionReview(project) ? "R5 判断字段待确认" : satisfiesEnergyExemption(project) ? "可按 R5 免现场" : "不满足 R5 豁免"}</div>
                        <div className="muted">能源环保 ≤3 亿</div>
                      </td>
                      <td>
                        <button className="button" type="button" onClick={() => openProjectEditor(project, "energyExemption")}>单条维护</button>
                      </td>
                    </tr>
                  );
                }) : (
                  <tr>
                    <td colSpan={9}>
                      <div className="empty-state">
                        <strong>当前筛选下没有能源豁免字段待确认项目</strong>
                        <p>可以切换筛选条件，或回到项目表格查看其他待补字段。</p>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {/*
        下面两块是阶段 6.1 拆分 page.tsx 时掉队的，2026-08-26 补回。
        它们不是被别的东西取代了——全站找不到第二个入口，而后端数据一直都在。
        页面上有「冻结项目池」这个动作，却看不到冻的是哪些变化、有没有阻断问题，
        等于让人闭着眼睛签字。
      */}
      {issues.length ? (
        <section className="panel">
          <div className="section-title">
            <div>
              <h2>数据质量</h2>
              <span>冻结项目池之前，阻断项必须先修正</span>
            </div>
            <AlertTriangle size={18} color="#b7791f" />
          </div>
          <IssueList issues={issues} emptyText="项目字段已通过冻结校验" />
        </section>
      ) : null}

      {planning.projectChangeSet.items.length ? (
        <section className="panel">
          <div className="section-title">
            <div>
              <h2>年度差异确认</h2>
              <span>本年项目池相对上一份快照的增减与字段变化，共 {planning.projectChangeSet.items.length} 条</span>
            </div>
            <FileDiff size={18} color="#0f7578" />
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>客户 / 项目</th>
                  <th>变化</th>
                  <th>业务字段</th>
                  <th>原值</th>
                  <th>新值</th>
                  <th>状态</th>
                </tr>
              </thead>
              <tbody>
                {planning.projectChangeSet.items.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <div className="project-name">{item.projectName}</div>
                      <div className="muted">{item.projectId}</div>
                    </td>
                    <td>{projectChangeTypeLabel(item.type)}</td>
                    <td>{businessFieldLabel(item.field)}</td>
                    <td>{item.before ?? "无"}</td>
                    <td>{item.after ?? "已纳入年度池"}</td>
                    <td><span className="chip">{projectChangeStatusLabel(item.status)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <section className="panel" ref={tableSectionRef}>
        <div className="section-title">
          <div>
            <h2>项目表格</h2>
            <span>通过 Excel 导入或手动新增维护年度项目池。</span>
          </div>
          <ListFilter size={18} color="#0f7578" />
        </div>
        <div className="filters">
          <label>
            <Search size={14} />
          </label>
          <input className="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索项目编号、名称、集团或业务部门" />
          <select className="select" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as ProjectReadinessFilter)}>
            {statusOptions.map((option) => (
              <option value={option.value} key={option.value}>{option.label}</option>
            ))}
          </select>
        </div>
        <div className={`bulk-action-bar ${selectedProjects.length ? "active" : ""}`}>
          <div>
            <strong>已选择 {selectedProjects.length} 个项目</strong>
            <span>{selectedVisibleCount ? `当前筛选结果中已选 ${selectedVisibleCount} 个` : "可从表格左侧勾选项目"}</span>
          </div>
          <div className="inline-actions">
            <button className="button" type="button" disabled={!rows.length} onClick={() => toggleVisibleSelection(!allVisibleSelected)}>
              {allVisibleSelected ? "取消当前筛选" : "全选当前筛选"}
            </button>
            <button className="button danger" type="button" disabled={!selectedProjects.length} onClick={() => setIsBulkDeleteConfirmOpen(true)}>
              <Trash2 size={15} />
              批量移出项目池
            </button>
            <button className="button" type="button" disabled={!selectedProjects.length} onClick={() => setSelectedProjectIds([])}>
              清空选择
            </button>
          </div>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th className="selection-cell">
                  <input
                    aria-label="选择当前筛选结果"
                    checked={allVisibleSelected}
                    disabled={!rows.length}
                    onChange={(event) => toggleVisibleSelection(event.target.checked)}
                    type="checkbox"
                  />
                </th>
                <th>客户名称</th>
                <th>融资项目名称</th>
                <th>客户类型</th>
                <th>行业</th>
                <th>剩余风险敞口</th>
                <th>规则判断</th>
                <th>维护人</th>
                <th>待处理事项</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((project) => {
                const readiness = readinessByProject.get(project.id) ?? projectSchedulingReadiness(project);
                const ruleImpacts = ruleImpactsByProject.get(project.id) ?? [];
                const actionLabel = readiness.status === "missing_fields" ? "补充信息" : "编辑";
                const statusClass = readiness.status === "ready" ? "success-chip" : readiness.status === "missing_fields" ? "danger-chip" : "";
                const isSelected = selectedProjectIdSet.has(project.id);
                return (
                  <tr className={isSelected ? "selected-row" : ""} key={project.id}>
                    <td className="selection-cell">
                      <input
                        aria-label={`选择${project.name || project.id}`}
                        checked={isSelected}
                        onChange={(event) => toggleProjectSelection(project.id, event.target.checked)}
                        type="checkbox"
                      />
                    </td>
                    <td>
                      <div className="project-name">{project.customerName || project.name || "未命名客户"}</div>
                      <div className="muted">{project.groupName ?? `项目编号 ${project.id}`}</div>
                    </td>
                    <td>
                      <div className="project-name">{project.projectName || project.name || "未命名项目"}</div>
                      <div className="muted">{project.dept || "业务部门待补"}</div>
                    </td>
                    <td>{labelMaps.customerType[project.customerType]}</td>
                    <td>
                      <div className="project-name">{labelMaps.industry[project.industry]}</div>
                      <div className="muted">{labelMaps.bizType[project.bizType]}</div>
                    </td>
                    <td>
                      <div className="project-name">{(project.exposureBalance / 100_000_000).toFixed(2)} 亿</div>
                      <div className="muted">{labelMaps.riskGrade[project.riskGrade]}</div>
                    </td>
                    <td>{readiness.frequencyBasis}</td>
                    <td>
                      <div className="project-name">{project.primaryResponsibleDept ? labelMaps.primaryResponsibleDept[project.primaryResponsibleDept] : "待维护"}</div>
                      <div className="muted">现场 {project.onsiteMaintainerName ?? "待维护"} / 非现场 {project.offsiteMaintainerName ?? "待维护"}</div>
                    </td>
                    <td>
                      <ProjectTodoCell todo={todoByProject.get(project.id) ?? projectTodoSummary([], readiness)} onNavigate={onNavigate} />
                      <div className="chips">
                        {readiness.fieldRequirements.slice(0, 4).map((item) => (
                          <button
                            className="chip chip-button danger-chip"
                            key={item.key}
                            type="button"
                            onClick={() => item.key === "energyExemption" ? openEnergyWorkbench("any") : openProjectEditor(project, item.key)}
                            title={item.reason}
                          >
                            {item.label}
                          </button>
                        ))}
                      </div>
                    </td>
                    <td>
                      <div className="inline-actions">
                        <button className="button" type="button" onClick={() => openProjectEditor(project)}>{actionLabel}</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {isBulkDeleteConfirmOpen ? (
        <div className="generation-backdrop">
          <section className="generation-dialog project-delete-dialog" role="dialog" aria-modal="true" aria-label="确认移出项目池">
            <div className="generation-head">
              <div>
                <span className="eyebrow">项目池维护</span>
                <h2>确认移出所选项目？</h2>
                <p>移出后这些项目不会参与后续候选排期；如需恢复，请重新导入或手动新增。</p>
              </div>
              <button className="button icon-button" type="button" aria-label="关闭确认面板" onClick={() => setIsBulkDeleteConfirmOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="project-delete-summary">
              <div><span>移出项目</span><strong>{selectedProjects.length} 个</strong></div>
              <div><span>可排期项目</span><strong>{selectedReadyCount} 个</strong></div>
              <div><span>规则影响项目</span><strong>{selectedRuleImpactCount} 个</strong></div>
              <div><span>字段待补项目</span><strong>{selectedMissingFieldCount} 个</strong></div>
            </div>
            {hasOfficialRuns ? (
              <div className="action-message warn">
                已有正式排期不会被自动改写。本次仅影响当前项目池和后续候选方案。
              </div>
            ) : null}
            {selectedProjects.length === projects.length ? (
              <div className="action-message error">
                你正在移出全部项目，确认后当前候选排期将清空。
              </div>
            ) : null}
            <div className="project-delete-list">
              {selectedProjects.slice(0, 5).map((project) => (
                <div key={project.id}>
                  <strong>{project.name || project.id}</strong>
                  <span>{(project.groupName ?? project.dept) || "无归属集团"}</span>
                </div>
              ))}
              {selectedProjects.length > 5 ? <p className="muted">另有 {selectedProjects.length - 5} 个项目将一并移出。</p> : null}
            </div>
            <div className="inline-actions right">
              <button className="button" type="button" onClick={() => setIsBulkDeleteConfirmOpen(false)}>取消</button>
              <button className="button danger" type="button" onClick={bulkDeleteProjects}>
                <Trash2 size={15} />
                确认移出项目池
              </button>
            </div>
          </section>
        </div>
      ) : null}

      <ProjectHandlingDrawer
        activeRequirement={activeRequirement}
        activeSection={activeSection}
        canFreezeProjectPool={missingFieldProjects.length === 0}
        isFieldHighlighted={isFieldHighlighted}
        isSectionOpen={isSectionOpen}
        missingFieldProjectCount={missingFieldProjects.length}
        onClose={closeProjectDrawer}
        onFreezeProjects={freezeProjects}
        onFocusRequirement={focusRequirement}
        onSave={saveDraft}
        onSaveAndValidate={saveDraftAndValidate}
        onSectionToggle={handleProjectSectionToggle}
        onUpdate={updateDraft}
        open={isProjectDrawerOpen}
        people={people}
        project={draft}
        readiness={draftReadiness}
        ruleImpacts={draftRuleImpacts}
        sectionRequirement={sectionRequirement}
        setFieldRef={setFieldRef}
        saveState={projectSaveState}
        postSaveNextAction={postSaveNextAction}
        validationMessage={validationMessage}
      />

    </div>
  );
}
