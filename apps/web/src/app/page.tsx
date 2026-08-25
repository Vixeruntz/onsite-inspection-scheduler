"use client";

import {
  labelMaps,
  type IssueBoard,
  type PlanCycle,
  type Person,
  type PlanningYearWorkspace,
  type Project,
  type RuleSystemMap,
  type SchedulingRun,
  type TagCoverageSummary
} from "@inspection/domain";
import {
  AlertTriangle,
  Archive,
  ChevronRight,
  ClipboardCheck,
  Database,
  Download,
  FileSpreadsheet,
  FlaskConical,
  ListChecks,
  ListFilter,
  Lock,
  LogOut,
  PanelLeft,
  Route,
  Settings2,
  ShieldCheck,
  Sparkles,
  Table2,
  UserCog,
  X
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  gateTone,
  poolLabels,
  ruleSetBusinessLabel
} from "./labels";
import {
  buildReleaseTodos,
  projectInfoComplete,
  releaseStatus,
  releaseTodoGroups
} from "./plan-status";
import {
  routeStateFromLocation,
  viewFromLocation,
  viewHref,
  viewLabels,
  viewOrder,
  type RouteState,
  type View
} from "./routing";
import {
  readableApiError
} from "./rule-drafts";
import {
  GateBadge,
  MetricAction,
  RuleMapStrip,
  ViewAction,
  scrollToSectionElement
} from "./ui/primitives";
import { ArchiveView, ExportView } from "./views/archive-export-views";
import { TasksView } from "./views/capacity-views";
import { PeopleInputView } from "./views/people-input-view";
import { ProjectInputView } from "./views/project-input-view";
import { RulesInputView } from "./views/rules-input-view";
import { ScheduleView } from "./views/schedule-view";
import {
  GenerationState,
  generationSteps,
  getViewMeta,
  planCycleUi,
  useWorkspaceSummary,
  wait
} from "./workspace-client";


const navIcons: Record<View, React.ComponentType<{ size?: number }>> = {
  readiness: ListChecks,
  projectInput: FileSpreadsheet,
  peopleInput: UserCog,
  rulesInput: Settings2,
  schedule: Table2,
  tasks: ClipboardCheck,
  export: Download,
  archive: Archive
};

const navItems: Array<{ id: View; label: string; icon: React.ComponentType<{ size?: number }> }> = viewOrder.map(
  (id) => ({ id, label: viewLabels[id], icon: navIcons[id] })
);

function ReleaseTodoPanel({
  issueBoard,
  onNavigate
}: {
  issueBoard: IssueBoard;
  onNavigate: (view: View, params?: RouteState) => void;
}) {
  const todos = buildReleaseTodos(issueBoard);
  return (
    <section className="panel">
      <div className="section-title">
        <div>
          <h2>发布前处理中心</h2>
          <span>规则阻断、待人工任务和软提示集中处理，点击后直达对象</span>
        </div>
        <AlertTriangle size={18} color="#b7791f" />
      </div>
      <div className="home-todo-list">
        {releaseTodoGroups.map((group) => {
          const items = todos.filter((todo) => todo.group === group.id);
          if (!items.length) return null;
          return (
            <div className="home-todo-group" key={group.id}>
              <div className="home-todo-group-title">
                <span>{group.label}</span>
                <strong>{items.length}</strong>
              </div>
              {items.map((todo) => (
                <div className={`home-blocker ${todo.group}`} key={todo.id}>
                  <div>
                    <span>{todo.objectLabel}</span>
                    <strong>{todo.title}</strong>
                    <p>{todo.description}</p>
                    <small>{todo.meta}</small>
                  </div>
                  <ViewAction view={todo.target.view} params={todo.target.params} onNavigate={onNavigate}>
                    {todo.actionLabel}
                    <ChevronRight size={15} />
                  </ViewAction>
                </div>
              ))}
            </div>
          );
        })}
        {!todos.length ? <div className="empty compact">发布前待办已清空，可以进入正式发布确认。</div> : null}
      </div>
    </section>
  );
}

function PreparationSummaryPanel({
  planning,
  projects,
  people,
  tagCoverage,
  onNavigate
}: {
  planning: PlanningYearWorkspace;
  projects: Project[];
  people: Person[];
  tagCoverage: TagCoverageSummary;
  onNavigate: (view: View, params?: RouteState) => void;
}) {
  const completeCount = projects.filter(projectInfoComplete).length;
  const ruleGate = planning.readiness[2]!;
  const cards = [
    {
      title: "项目",
      gate: planning.readiness[0]!,
      view: "projectInput" as View,
      facts: [`${planning.projectBatch.dataRows} 条`, `${tagCoverage.projectTagCoverageRate}% 标签`, planning.activeSnapshotId ? "已冻结" : "待冻结"]
    },
    {
      title: "人员",
      gate: planning.readiness[1]!,
      view: "peopleInput" as View,
      facts: [`${planning.rosterVersion.activePeople}/${planning.rosterVersion.totalPeople} 人`, `${tagCoverage.personRelationshipCoverageRate}% 关系`, poolLabels[planning.rosterVersion.poolMode]]
    },
    {
      title: "规则",
      gate: ruleGate,
      view: "rulesInput" as View,
      facts: [`${planning.ruleReport.coverageRate}% 覆盖`, `${planning.ruleReport.ruleGap} 待补`, ruleSetBusinessLabel(planning.ruleReport.rulesetVersion)]
    }
  ];

  return (
    <section className="panel prep-summary">
      <div className="section-title">
        <div>
          <h2>准备状态</h2>
          <span>项目 {completeCount}/{projects.length} · 人员 {planning.rosterVersion.activePeople} · 规则 {planning.ruleReport.ruleGap} 待补</span>
        </div>
        <Database size={18} color="#0f7578" />
      </div>
      <div className="prep-card-grid">
        {cards.map((card) => (
          <div className={`prep-card ${gateTone[card.gate.status]}`} key={card.title}>
            <div>
              <strong>{card.title}</strong>
              <GateBadge gate={card.gate} />
            </div>
            <div className="classification-list">
              {card.facts.map((fact) => <span key={fact}>{fact}</span>)}
            </div>
            <ViewAction view={card.view} onNavigate={onNavigate} className="button compact-button">
              维护
              <ChevronRight size={14} />
            </ViewAction>
          </div>
        ))}
      </div>
    </section>
  );
}

function ReadinessCenter({
  planning,
  run,
  projects,
  people,
  issueBoard,
  systemMap,
  tagCoverage,
  routeState,
  generationBusy,
  onGenerateOfficial,
  onNavigate
}: {
  planning: PlanningYearWorkspace;
  run: SchedulingRun;
  projects: Project[];
  people: Person[];
  issueBoard: IssueBoard;
  systemMap: RuleSystemMap;
  tagCoverage: TagCoverageSummary;
  routeState: RouteState;
  generationBusy: boolean;
  onGenerateOfficial: (planCycle: PlanCycle) => void;
  onNavigate: (view: View, params?: RouteState) => void;
}) {
  const passedCount = planning.readiness.filter((gate) => gate.passed).length;
  const officialStatus = releaseStatus(run, planning);
  const firstTodo = buildReleaseTodos(issueBoard)[0];
  const canGenerateOfficialRun = planning.canGenerateOfficial && run.audit.publishable;
  const canGeneratePlan = (planCycle: PlanCycle) => planCycle === "annual" ? canGenerateOfficialRun : planning.canGenerateSandbox;
  const prepSummaryRef = useRef<HTMLDivElement | null>(null);
  const navigatePrepSummary = () => {
    if (typeof window !== "undefined") {
      window.history.pushState(null, "", viewHref("readiness", { section: "prepSummary" }));
    }
    scrollToSectionElement(prepSummaryRef.current);
  };
  useEffect(() => {
    if (routeState.section === "prepSummary") scrollToSectionElement(prepSummaryRef.current);
  }, [routeState.section]);
  return (
    <div className="readiness-layout">
      <section className="readiness-hero publish-hero">
        <div>
          <h2>{officialStatus.label}</h2>
          <p>{planning.periodLabel} · 先清阻断，再确认待人工，最后生成正式排期。</p>
          <div className="publish-metrics">
            <MetricAction href={viewHref("rulesInput", { section: "ruleIssues" })} label="规则阻断" onClick={(event) => { event.preventDefault(); onNavigate("rulesInput", { section: "ruleIssues" }); }} tone={run.audit.ruleGap ? "bad" : "good"} value={run.audit.ruleGap} />
            <MetricAction href={viewHref("schedule", { filter: "manual", section: "manualQueue" })} label="待人工" onClick={(event) => { event.preventDefault(); onNavigate("schedule", { filter: "manual", section: "manualQueue" }); }} tone={run.audit.pendingManual ? "warn" : "good"} value={run.audit.pendingManual} />
            <MetricAction href={viewHref("schedule", { filter: "issues", section: "scheduleMatrix" })} label="时间冲突" onClick={(event) => { event.preventDefault(); onNavigate("schedule", { filter: "issues", section: "scheduleMatrix" }); }} tone={run.audit.hardConflicts ? "bad" : "good"} value={run.audit.hardConflicts} />
            <MetricAction href={viewHref("readiness", { section: "prepSummary" })} label="准备项" onClick={(event) => { event.preventDefault(); navigatePrepSummary(); }} tone={passedCount === 3 ? "good" : "warn"} value={`${passedCount}/3`} />
          </div>
        </div>
        <div className="hero-actions">
          <div className="generation-entry-list">
            {(Object.keys(planCycleUi) as PlanCycle[]).map((planCycle) => (
              <button
                className={`button ${planCycle === "annual" ? "primary" : ""} generate-cta`}
                disabled={!canGeneratePlan(planCycle) || generationBusy}
                key={planCycle}
                onClick={() => onGenerateOfficial(planCycle)}
                title={planCycleUi[planCycle].helper}
                type="button"
              >
                <Sparkles size={15} />
                {generationBusy ? "正在生成..." : planCycleUi[planCycle].button}
              </button>
            ))}
          </div>
          {firstTodo ? (
            <ViewAction view={firstTodo.target.view} params={firstTodo.target.params} onNavigate={onNavigate}>
              <AlertTriangle size={15} />
              处理首个待办
            </ViewAction>
          ) : null}
          {planning.canGenerateSandbox ? (
            <ViewAction view="schedule" onNavigate={onNavigate}>
              <FlaskConical size={15} />
              查看排期
            </ViewAction>
          ) : (
            <button className="button" disabled type="button">
              <FlaskConical size={15} />
              查看排期
            </button>
          )}
          <button className={`button ${officialStatus.className}`} disabled={officialStatus.disabled}>
            <ShieldCheck size={15} />
            {officialStatus.label}
          </button>
        </div>
      </section>

      <ReleaseTodoPanel issueBoard={issueBoard} onNavigate={onNavigate} />
      <div ref={prepSummaryRef}>
        <PreparationSummaryPanel planning={planning} projects={projects} people={people} tagCoverage={tagCoverage} onNavigate={onNavigate} />
      </div>

      <details className="context-panel">
        <summary>查看标签归一、规则地图和准备流程</summary>
        <div className="context-grid">
          <section className="inset-panel">
            <div className="section-title">
              <div>
                <h2>标签归一</h2>
                <span>输入质量</span>
              </div>
              <ListFilter size={18} color="#0f7578" />
            </div>
            <div className="audit-grid compact-grid padded">
              <div className="metric good"><div className="metric-label">项目标签</div><div className="metric-value">{tagCoverage.projectTagCoverageRate}%</div></div>
              <div className={tagCoverage.personRelationshipCoverageRate < 60 ? "metric warn" : "metric good"}><div className="metric-label">人员关系</div><div className="metric-value">{tagCoverage.personRelationshipCoverageRate}%</div></div>
              <div className={tagCoverage.missingFields.some((item) => item.severity === "block") ? "metric bad" : "metric good"}><div className="metric-label">缺口</div><div className="metric-value">{tagCoverage.missingFields.length}</div></div>
              <div className="metric"><div className="metric-label">配对</div><div className="metric-value">{tagCoverage.relationPairs.length}</div></div>
            </div>
          </section>
          <section className="inset-panel">
            <div className="section-title">
              <div>
                <h2>准备流程</h2>
                <span>输入维护到正式发布</span>
              </div>
              <Database size={18} color="#0f7578" />
            </div>
            <div className="workflow-strip compact">
              {["项目", "差异", "人员", "规则", "排期"].map((step, index) => (
                <div className={`flow-step ${index < passedCount ? "done" : index === passedCount ? "active" : ""}`} key={step}>
                  <span>{index + 1}</span>
                  {step}
                </div>
              ))}
            </div>
          </section>
        </div>
        <RuleMapStrip systemMap={systemMap} compact />
      </details>
    </div>
  );
}

function GenerationProgressOverlay({
  state,
  onClose,
  onViewSchedule,
  onArchive
}: {
  state: GenerationState;
  onClose: () => void;
  onViewSchedule: () => void;
  onArchive: () => void;
}) {
  if (!state.open) return null;
  const run = state.result;
  const planMeta = planCycleUi[state.planCycle];
  return (
    <div className="generation-backdrop" role="presentation">
      <section className="generation-dialog" role="dialog" aria-modal="true" aria-label="生成正式排期">
        <div className="generation-head">
          <div>
            <h2>{state.status === "success" ? `${planMeta.title}草案已生成` : state.status === "error" ? "生成排期失败" : `正在生成${planMeta.title}`}</h2>
            <p>{planMeta.helper} 自动生成后先进入待人工审核。</p>
          </div>
          {state.status !== "running" ? (
            <button className="icon-button" aria-label="关闭生成面板" onClick={onClose} type="button">
              <X size={16} />
            </button>
          ) : null}
        </div>
        <div className="generation-steps">
          {generationSteps.map((step, index) => (
            <div className={`generation-step ${index < state.step ? "done" : index === state.step ? "active" : ""}`} key={step}>
              <span>{index + 1}</span>
              {step}
            </div>
          ))}
        </div>
        {state.status === "running" ? (
          <div className="generation-note">
            <strong>{generationSteps[state.step]}</strong>
            <p>{state.step === 0 ? "正在确认项目、人员、规则准备状态。" : "正在计算计划范围、规则频次、人员匹配和时间约束。"}</p>
          </div>
        ) : null}
        {state.status === "success" && run ? (
          <>
            <div className="generation-result-grid">
              <div><span>项目总数</span><strong>{run.audit.inputProjects}</strong></div>
              <div><span>任务数</span><strong>{run.tasks.length}</strong></div>
              <div><span>审核状态</span><strong>{labelMaps.reviewStatus[run.reviewStatus ?? "needs_review"]}</strong></div>
              <div><span>待人工</span><strong>{run.audit.pendingManual}</strong></div>
              <div><span>硬冲突</span><strong>{run.audit.hardConflicts}</strong></div>
            </div>
            <p className="form-hint">自动生成不等于发布，请在排期页审核并按需调整后再发布。</p>
            {run.audit.pendingManual ? <p className="form-hint">仍有 {run.audit.pendingManual} 项待人工提示，已进入排期待办队列。</p> : null}
            <div className="inline-actions generation-actions">
              <button className="button primary" onClick={onViewSchedule} type="button">
                <Table2 size={15} />
                查看排期
              </button>
              <button className="button" onClick={onArchive} type="button">
                <Archive size={15} />
                归档此排期
              </button>
            </div>
          </>
        ) : null}
        {state.status === "error" ? <div className="action-message error">{state.error ?? "生成失败，请稍后重试。"}</div> : null}
      </section>
    </div>
  );
}

function PasswordGate({
  onUnlocked,
  onLogout
}: {
  onUnlocked: () => Promise<void>;
  onLogout: () => Promise<void>;
}) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password })
      });
      setPassword("");
      if (response.status === 404 || response.status === 400) {
        setError("口令门未启用");
        return;
      }
      if (!response.ok) {
        setError("口令不正确");
        return;
      }
      await onUnlocked();
    } catch {
      setError("登录失败，请稍后重试");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="password-gate">
      <section className="password-gate-card">
        <div className="brand">
          <div className="brand-mark">
            <Lock size={18} />
          </div>
          <div className="brand-copy">
            <div className="brand-title">现场检查调度</div>
            <div className="brand-subtitle">输入共享口令后进入工作区</div>
          </div>
        </div>
        <p className="form-hint">
          这是组内共用的一个口令，不识别个人身份。排期里的制定人仍是占位，审批人不会写入。
        </p>
        <form className="password-gate-form" onSubmit={(event) => void submit(event)}>
          <label className="password-gate-field">
            <span>共享口令</span>
            <input
              autoComplete="current-password"
              autoFocus
              className="search"
              disabled={busy}
              onChange={(event) => setPassword(event.target.value)}
              type="password"
              value={password}
            />
          </label>
          {error ? <div className="action-message error">{error}</div> : null}
          <div className="password-gate-actions">
            <button className="button primary" disabled={busy} type="submit">
              <Lock size={15} />
              {busy ? "正在验证..." : "进入工作区"}
            </button>
            <button
              className="button"
              disabled={busy}
              onClick={() => void onLogout()}
              type="button"
            >
              <LogOut size={15} />
              登出
            </button>
          </div>
        </form>
      </section>
      <footer className="app-credit">Created by Hank Zhao</footer>
    </div>
  );
}

function LoadingShell() {
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <Route size={18} />
          </div>
          <div className="brand-copy">
            <div className="brand-title">现场检查调度</div>
            <div className="brand-subtitle">输入维护优先</div>
          </div>
        </div>
        <nav className="nav">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button className="nav-button" disabled key={item.id} type="button">
                <Icon size={17} />
                <span className="nav-label">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </aside>
      <main className="main">
        <div className="topbar">
          <div className="top-title">
            <h1>现场检查调度</h1>
            <p>正在加载工作区</p>
          </div>
        </div>
        <footer className="app-credit">Created by Hank Zhao</footer>
      </main>
    </div>
  );
}

export default function Home() {
  const { data, loading, needsPassword, message, request, refresh, logout, operator, updateOperator } = useWorkspaceSummary();
  const [view, setView] = useState<View>("readiness");
  const [sessionUnlocked, setSessionUnlocked] = useState(false);
  const [routeState, setRouteState] = useState<RouteState>({});
  const [selectedProjectId, setSelectedProjectId] = useState("P001");
  const [hydrated, setHydrated] = useState(false);
  const [generation, setGeneration] = useState<GenerationState>({ open: false, status: "idle", step: 0, planCycle: "annual", result: null, error: null });
  const navigateTo = (nextView: View, params: RouteState = {}) => {
    const shouldScroll = nextView !== view;
    setView(nextView);
    setRouteState(params);
    if (params.project) setSelectedProjectId(params.project);
    if (typeof window === "undefined") return;
    window.history.pushState(null, "", viewHref(nextView, params));
    if (shouldScroll) window.scrollTo({ top: 0, left: 0, behavior: "smooth" });
  };

  useEffect(() => {
    setHydrated(true);
    setView(viewFromLocation());
    const nextRouteState = routeStateFromLocation();
    setRouteState(nextRouteState);
    if (nextRouteState.project) setSelectedProjectId(nextRouteState.project);
    const handlePopState = () => {
      setView(viewFromLocation());
      const next = routeStateFromLocation();
      setRouteState(next);
      if (next.project) setSelectedProjectId(next.project);
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  if (!hydrated) return <LoadingShell />;
  if (needsPassword) {
    return (
      <PasswordGate
        onLogout={logout}
        onUnlocked={async () => {
          await refresh();
          setSessionUnlocked(true);
        }}
      />
    );
  }

  const run = data.publishCandidateRun ?? data.currentRun;
  const selectedOfficialRun = routeState.run ? data.officialRuns.find((item) => item.id === routeState.run) : undefined;
  const displayRun = selectedOfficialRun ?? run;
  const assetRun = data.asset7Run ?? run;
  const planning = data.planningYear;
  const meta = getViewMeta(view, ["schedule", "tasks", "export"].includes(view) ? displayRun : run);
  const officialStatus = releaseStatus(run, planning);
  const generationBusy = generation.open && generation.status === "running";

  const generateOfficialRun = async (planCycle: PlanCycle = "annual") => {
    if (generationBusy) return;
    setGeneration({ open: true, status: "running", step: 0, planCycle, result: null, error: null });
    try {
      await wait(400);
      setGeneration((current) => ({ ...current, step: 1 }));
      const generated = await request<SchedulingRun>(`/planning-years/${planning.year}/runs/generate`, {
        method: "POST",
        body: JSON.stringify({ runType: "official", assigneePoolMode: planning.rosterVersion.poolMode, planCycle })
      });
      setGeneration({ open: true, status: "running", step: 2, planCycle, result: generated, error: null });
      await wait(550);
      setGeneration({ open: true, status: "success", step: 2, planCycle, result: generated, error: null });
      navigateTo("schedule", { run: generated.id, section: "scheduleMatrix" });
    } catch (error) {
      setGeneration({
        open: true,
        status: "error",
        step: 1,
        planCycle,
        result: null,
        error: error instanceof Error ? readableApiError(error.message) : "生成正式排期失败"
      });
    }
  };

  const closeGeneration = () => setGeneration((current) => ({ ...current, open: false }));
  const viewGeneratedSchedule = () => {
    if (generation.result) navigateTo("schedule", { run: generation.result.id, section: "scheduleMatrix" });
    closeGeneration();
  };
  const archiveGeneratedRun = async () => {
    if (!generation.result) return;
    try {
      await request<SchedulingRun>(`/runs/${generation.result.id}/archive`, { method: "POST" });
      closeGeneration();
      navigateTo("archive", { run: generation.result.id });
    } catch (error) {
      setGeneration((current) => ({
        ...current,
        status: "error",
        error: error instanceof Error ? readableApiError(error.message) : "归档失败，请稍后重试"
      }));
    }
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <Route size={18} />
          </div>
          <div className="brand-copy">
            <div className="brand-title">现场检查调度</div>
            <div className="brand-subtitle">输入维护优先</div>
          </div>
        </div>
        <nav className="nav">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button className={`nav-button ${view === item.id ? "active" : ""}`} key={item.id} onClick={() => navigateTo(item.id)} type="button">
                <Icon size={17} />
                <span className="nav-label">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </aside>
      <main className="main">
        <div className="topbar">
          <div className="top-title">
            <h1>{meta.title}</h1>
            <p>{meta.subtitle}｜{loading ? "正在加载" : message}</p>
          </div>
          <div className="toolbar">
            <label className="operator-field">
              <span>操作人</span>
              <input
                aria-label="操作人标识，用于审计留痕"
                list="operator-suggestions"
                onChange={(event) => updateOperator(event.target.value)}
                placeholder="填写姓名或工号"
                title="仅用于审计留痕记录是谁做的，不做权限校验"
                value={operator}
              />
              <datalist id="operator-suggestions">
                {data.people.map((person) => (
                  <option key={person.id} value={person.name} />
                ))}
              </datalist>
            </label>
            {sessionUnlocked ? (
              <button
                className="button"
                onClick={() => {
                  setSessionUnlocked(false);
                  void logout();
                }}
                type="button"
              >
                <LogOut size={15} />
                登出
              </button>
            ) : null}
            <button className="button" onClick={() => navigateTo("schedule")} type="button">
              <PanelLeft size={15} />
              查看方案
            </button>
            <button className={`button ${officialStatus.className}`} disabled={officialStatus.disabled}>
              <ShieldCheck size={15} />
              {officialStatus.label}
            </button>
          </div>
        </div>

        {view === "readiness" ? (
          <ReadinessCenter
            planning={planning}
            run={run}
            projects={data.projects}
            people={data.people}
            issueBoard={data.issueBoard}
            systemMap={data.ruleSystemMap}
            tagCoverage={data.tagCoverageSummary}
            routeState={routeState}
            generationBusy={generationBusy}
            onGenerateOfficial={generateOfficialRun}
            onNavigate={navigateTo}
          />
        ) : null}
        {view === "projectInput" ? (
          <ProjectInputView
            onNavigate={navigateTo}
            planning={planning}
            projects={data.projects}
            people={data.people}
            officialRuns={data.officialRuns}
            tagLibrary={data.tagLibrary}
            tagCoverage={data.tagCoverageSummary}
            issueBoard={data.issueBoard}
            routeState={routeState}
            request={request}
          />
        ) : null}
        {view === "peopleInput" ? (
          <PeopleInputView planning={planning} run={run} people={data.people} projects={data.projects} tagLibrary={data.tagLibrary} routeState={routeState} request={request} />
        ) : null}
        {view === "rulesInput" ? (
          <RulesInputView
            planning={planning}
            run={run}
            orders={data.businessRuleOrders}
            evidence={data.evidenceLibrary}
            ruleRegistry={data.ruleRegistry}
            tagLibrary={data.tagLibrary}
            systemMap={data.ruleSystemMap}
            tagTaxonomy={data.tagTaxonomy}
            ruleDrafts={data.ruleDrafts}
            ruleRegistryGroups={data.ruleRegistryGroups}
            latestRuleSimulation={data.latestRuleSimulation}
            latestRuleSuggestionBatch={data.latestRuleSuggestionBatch}
            tagCoverage={data.tagCoverageSummary}
            issueBoard={data.issueBoard}
            projects={data.projects}
            people={data.people}
            routeState={routeState}
            request={request}
          />
        ) : null}
        {view === "schedule" ? (
          <ScheduleView
            issueBoard={data.issueBoard}
            run={displayRun}
            assetRun={assetRun}
            projects={data.projects}
            people={data.people}
            tagLibrary={data.tagLibrary}
            selectedId={selectedProjectId}
            routeState={routeState}
            onSelect={setSelectedProjectId}
            onNavigate={navigateTo}
            request={request}
          />
        ) : null}
        {view === "tasks" ? <TasksView run={displayRun} onNavigate={navigateTo} /> : null}
        {view === "export" ? <ExportView run={displayRun} onNavigate={navigateTo} /> : null}
        {view === "archive" ? <ArchiveView runs={data.officialRuns} selectedRunId={routeState.run} onNavigate={navigateTo} request={request} /> : null}
        <GenerationProgressOverlay state={generation} onClose={closeGeneration} onViewSchedule={viewGeneratedSchedule} onArchive={archiveGeneratedRun} />
        <footer className="app-credit">Created by Hank Zhao</footer>
      </main>
    </div>
  );
}
