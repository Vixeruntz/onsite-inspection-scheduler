"use client";

import { labelMaps, type PlanCycle, type SchedulingRun } from "@inspection/domain";
import {
  Archive,
  ClipboardCheck,
  Download,
  FileSpreadsheet,
  ListChecks,
  Lock,
  LogOut,
  PanelLeft,
  Route,
  Settings2,
  ShieldCheck,
  Table2,
  UserCog,
  X
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { releaseStatus } from "./plan-status";
import {
  routeStateFromLocation,
  viewFromLocation,
  viewHref,
  viewLabels,
  viewOrder,
  type RouteState,
  type View
} from "./routing";
import { readableApiError } from "./rule-drafts";
import { ViewAction } from "./ui/primitives";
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
import { ReadinessCenter } from "./views/readiness-view";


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
            <h2>{state.status === "success" ? `${planMeta.title}已生成` : state.status === "error" ? "生成排期失败" : `正在生成${planMeta.title}`}</h2>
            <p>{planMeta.helper}</p>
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
            {/* 生成正式计划就是发布这个动作本身（见 scheduler.ts 的说明），界面上已没有
                「再发布」这一步。此前这里写死「请…再发布」，和紧邻的「审核状态：已人工审核」
                自相矛盾，也把人指向一个不存在的动作。 */}
            <p className="form-hint">
              {run.reviewStatus === "needs_review"
                ? "这是试算草案，不构成正式计划；在排期页审核并按需调整。"
                : `已作为 ${run.planPeriod.year} 年度正式计划留痕${run.reviewedBy ? `，操作人 ${run.reviewedBy}` : ""}。仍可在排期页调整，改动会记入留痕。`}
            </p>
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
  const { data, loading, pending, needsPassword, message, request, refresh, logout, operator, updateOperator } = useWorkspaceSummary();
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
            {/* 在途指示放顶栏：顶栏是 sticky 的，无论用户滚到哪都看得见。
                此前每次写操作都会 await refresh() 重拉整个工作区（线上 2.3–4.2 秒），
                而界面上没有任何迹象——用户以为按钮没反应，就再点一次。 */}
            {pending > 0 ? <span className="pending-indicator" role="status">保存中…</span> : null}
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
            {/* 顶栏这颗按钮每一页都在，是业务最常看到的发布状态。
                不可发布时它必须能直接去处理——原先它是禁用的，只说「准备闸门未通过」，
                看到的人站在排期页，既不知道是哪一道闸门，也无处可去。 */}
            {/* 不可生成时它是「去处理」的入口；可以生成时它只是状态——
                真正的动作是首页那三颗「生成…计划」按钮。此前这里无论如何都画成按钮，
                而可生成时那颗按钮没有 onClick，用户看到它变绿却无事可点。 */}
            {officialStatus.target ? (
              <ViewAction
                view={officialStatus.target.view}
                params={officialStatus.target.params}
                onNavigate={navigateTo}
                className={`button ${officialStatus.className}`}
                title={officialStatus.detail}
              >
                <ShieldCheck size={15} />
                {officialStatus.label}
              </ViewAction>
            ) : (
              <span className={`release-state ${officialStatus.className}`} title={officialStatus.detail}>
                <ShieldCheck size={15} />
                {officialStatus.label}
              </span>
            )}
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
            request={request}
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
