"use client";

/**
 * 规则维护页：制度条文树、规则登记台、待补口径看板、草稿抽屉与试算面板。
 *
 * 这一页是「制度 → 规则 → 排期结果」链条的可编辑入口，
 * 因此每个规则都要能同时看到条文出处、影响项目数和试算结论。
 */

import { AlertTriangle, Check, ChevronRight, Play, Sparkles } from "lucide-react";
import { GateBadge, IssueList, MetricAction, scrollToSectionElement } from "../ui/primitives";
import { WorkspaceRequest } from "../workspace-client";
import { assignmentPriorityLabel, businessRuleLabel, checkTypeText, citationLabel, compactDocName, impactTypeLabel, shortCitation } from "../labels";
import { businessRuleByTechnicalId, evidenceForRule, policyClauseTree, tagNamesByIds } from "@inspection/scheduler";
import { createDefaultDraft, decisionWorkflowStatusFor, draftActionSignature, frequencyCount, frequencyLabel, frequencyPeriod, isDataGapDecision, isDraftReadyForRuleAction, pendingDecisionTitleFor, processingImpactFor, readableApiError, type RuleImpactResponse, type RuleSubmitResult, valueFromCountPeriod } from "../rule-drafts";
import { labelMaps, type BusinessRuleItem, type BusinessRuleOrder, type FrequencyValue, type IssueBoard, type PendingRuleDecision, type Person, type PlanningYearWorkspace, type Project, type PublishIssue, type RuleDecisionDraft, type RuleEvidence, type RuleRegistryGroup, type RuleRegistryItem, type RuleSimulationResult, type RuleSuggestionBatch, type RuleSupplementSuggestion, type RuleSystemMap, type SchedulingRun, type TagCoverageSummary, type TagDefinition, type TagTaxonomyNode } from "@inspection/domain";
import { relationStatusLabel, relationTypeLabel } from "../tags";
import { releaseTodoFromIssue } from "../plan-status";
import { statusLabel } from "../../lib/demo";
import { type RouteState, viewHref } from "../routing";
import { useEffect, useMemo, useRef, useState } from "react";
import type { RuleUrlPanel } from "../routing";

import { RuleMapStrip } from "../ui/primitives";
import { HolidayCalendarPanel } from "./holiday-calendar-panel";

export type RuleActionPanelMode = RuleUrlPanel | "submit";

export const policyClauseNodeRows = (
  nodes: typeof policyClauseTree.axes[number]["nodes"],
  depth: number,
  impactForRule: (ruleId: string) => number
): React.ReactNode[] =>
  nodes.flatMap((node) => [
    <div key={node.id} className="clause-node" style={{ marginLeft: depth * 18 }}>
      <div className="clause-node-head">
        <span className="clause-marker">{node.marker}</span>
        <strong>{node.title}</strong>
        {node.ruleIds.map((ruleId) => (
          <span key={ruleId} className="chip" title={`本期命中 ${impactForRule(ruleId)} 个项目`}>
            {ruleId}
            {impactForRule(ruleId) ? ` · ${impactForRule(ruleId)}` : ""}
          </span>
        ))}
      </div>
      {node.note ? <div className="muted clause-note">{node.note}</div> : null}
    </div>,
    ...(node.children ? policyClauseNodeRows(node.children, depth + 1, impactForRule) : [])
  ]);

/**
 * 频次规则的优先级来自条文本身的层级，不是产品设计。业务多次误读为
 * 「系统漏了医疗的非现场」，把这棵树画出来，优先级的来源就一目了然。
 */
export function PolicyClauseTreeView({ impactForRule }: { impactForRule: (ruleId: string) => number }) {
  return (
    <div className="clause-tree">
      <p className="muted">
        {policyClauseTree.sourceDocument} · {policyClauseTree.articleNo} {policyClauseTree.articleTitle}
      </p>
      {policyClauseTree.axes.map((axis) => (
        <section key={axis.checkType} className="clause-axis">
          <h4>{axis.title}</h4>
          <p className="muted">{axis.summary}</p>
          {policyClauseNodeRows(axis.nodes, 0, impactForRule)}
        </section>
      ))}
      <p className="muted clause-footnote">
        条文的层级就是规则的优先级：不良类走「（一）」，在此终止，因此永远不会进入「（二）」下的医院分档；
        内部客户和协同A 走「（二）2、3」，同样不适用挂在「1、外部客户及协同B类客户」之下的行业专项。
      </p>
    </div>
  );
}

export function RulesInputView({
  planning,
  run,
  orders,
  evidence,
  ruleRegistry,
  ruleRegistryGroups,
  tagLibrary,
  systemMap,
  tagTaxonomy,
  ruleDrafts,
  latestRuleSimulation,
  latestRuleSuggestionBatch,
  tagCoverage,
  issueBoard,
  projects,
  people,
  routeState,
  request
}: {
  planning: PlanningYearWorkspace;
  run: SchedulingRun;
  orders: BusinessRuleOrder[];
  evidence: RuleEvidence[];
  ruleRegistry: RuleRegistryItem[];
  ruleRegistryGroups: RuleRegistryGroup[];
  tagLibrary: TagDefinition[];
  systemMap: RuleSystemMap;
  tagTaxonomy: TagTaxonomyNode[];
  ruleDrafts: RuleDecisionDraft[];
  latestRuleSimulation: RuleSimulationResult | null;
  latestRuleSuggestionBatch: RuleSuggestionBatch | null;
  tagCoverage: TagCoverageSummary;
  issueBoard: IssueBoard;
  projects: Project[];
  people: Person[];
  routeState: RouteState;
  request: WorkspaceRequest;
}) {
  const rules = run.audit.ruleHitDistribution;
  const rows = Object.entries(rules).sort(([a], [b]) => a.localeCompare(b));
  const currentRuleIssueIds = new Set(issueBoard.issues.filter((issue) => issue.kind === "rule_gap" && issue.technicalRuleId).map((issue) => issue.technicalRuleId!));
  const currentPendingDecisions = systemMap.pendingDecisions.filter((decision) => currentRuleIssueIds.has(decision.technicalRuleId));
  const currentProjectDataIssues = issueBoard.issues.filter((issue) => issue.kind === "project_data_gap");
  const currentManualIssues = issueBoard.issues.filter((issue) => issue.kind === "manual_confirm");
  const currentConflictIssues = issueBoard.issues.filter((issue) => issue.kind === "time_conflict" || issue.kind === "hint");
  const [layer, setLayer] = useState<"business" | "evidence" | "clauses" | "tags" | "system">("business");
  const [selectedPending, setSelectedPending] = useState<PendingRuleDecision | null>(currentPendingDecisions[0] ?? null);
  const [highlightEvidenceIds, setHighlightEvidenceIds] = useState<string[]>([]);
  const [activeRulePanel, setActiveRulePanel] = useState<RuleActionPanelMode | null>(null);
  const [isRuleDrawerOpen, setIsRuleDrawerOpen] = useState(false);
  const [impact, setImpact] = useState<RuleImpactResponse | null>(null);
  const [draftEditor, setDraftEditor] = useState<RuleDecisionDraft | null>(null);
  const [simulation, setSimulation] = useState<RuleSimulationResult | null>(latestRuleSimulation);
  const [suggestionBatch, setSuggestionBatch] = useState<RuleSuggestionBatch | null>(latestRuleSuggestionBatch);
  const [submitResult, setSubmitResult] = useState<RuleSubmitResult | null>(null);
  const [actionMessage, setActionMessage] = useState<{ tone: "success" | "warn" | "error"; text: string } | null>(null);
  const [generatingSuggestions, setGeneratingSuggestions] = useState(false);
  const routeAppliedKey = useRef("");
  const nonRuleIssuesRef = useRef<HTMLDivElement | null>(null);
  const ruleIssuesRef = useRef<HTMLDivElement | null>(null);
  const registryRef = useRef<HTMLDetailsElement | null>(null);
  const coverageRef = useRef<HTMLDetailsElement | null>(null);
  const holidayRef = useRef<HTMLDetailsElement | null>(null);
  const impactedCount = (item: BusinessRuleItem) => rules[item.technicalRuleId] ?? 0;
  const draftByRule = useMemo(() => new Map(ruleDrafts.map((draft) => [draft.technicalRuleId, draft])), [ruleDrafts]);
  const suggestionByRule = useMemo(
    () => new Map((suggestionBatch?.ruleSuggestions ?? []).map((suggestion) => [suggestion.technicalRuleId, suggestion])),
    [suggestionBatch]
  );

  useEffect(() => {
    if (!currentPendingDecisions.length) {
      if (!routeState.rule) setSelectedPending(null);
      return;
    }
    if (selectedPending && currentRuleIssueIds.has(selectedPending.technicalRuleId)) return;
    setSelectedPending(currentPendingDecisions[0] ?? null);
  }, [currentPendingDecisions, currentRuleIssueIds, routeState.rule, selectedPending?.technicalRuleId]);

  useEffect(() => {
    setSimulation(latestRuleSimulation);
  }, [latestRuleSimulation]);

  useEffect(() => {
    setSuggestionBatch(latestRuleSuggestionBatch);
  }, [latestRuleSuggestionBatch]);

  useEffect(() => {
    if (!selectedPending || activeRulePanel !== "draft") return;
    const existing = draftByRule.get(selectedPending.technicalRuleId);
    if (!existing) return;
    setDraftEditor((current) => {
      if (!current || current.technicalRuleId !== existing.technicalRuleId) return existing;
      if (current.updatedAt === existing.updatedAt && current.status === existing.status) return current;
      return existing;
    });
  }, [activeRulePanel, draftByRule, selectedPending?.technicalRuleId]);

  useEffect(() => {
    if (!selectedPending) {
      setImpact(null);
      return;
    }
    let cancelled = false;
    request<RuleImpactResponse>(`/rules/${selectedPending.technicalRuleId}/impact`)
      .then((result) => {
        if (!cancelled) setImpact(result);
      })
      .catch(() => {
        if (!cancelled) setImpact(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedPending?.technicalRuleId]);

  const ensureSelected = () => {
    if (!selectedPending) throw new Error("请先选择一个待补口径工单");
    return selectedPending;
  };

  const openEvidence = (decision: PendingRuleDecision) => {
    setSelectedPending(decision);
    setHighlightEvidenceIds(decision.evidenceRefs);
    setLayer("evidence");
    setActiveRulePanel("evidence");
    setIsRuleDrawerOpen(true);
    setActionMessage({ tone: "success", text: `已定位到 ${decision.title} 的制度依据` });
  };

  const openImpact = async (decision: PendingRuleDecision) => {
    setSelectedPending(decision);
    const result = await request<RuleImpactResponse>(`/rules/${decision.technicalRuleId}/impact`);
    setImpact(result);
    setActiveRulePanel("impact");
    setIsRuleDrawerOpen(true);
    setActionMessage({ tone: "success", text: `已打开 ${decision.title} 的影响分析` });
  };

  const openDraft = (decision: PendingRuleDecision) => {
    setSelectedPending(decision);
    const existing = draftByRule.get(decision.technicalRuleId);
    setDraftEditor(existing ?? createDefaultDraft(decision));
    setActiveRulePanel("draft");
    setIsRuleDrawerOpen(true);
    setActionMessage({ tone: "warn", text: "请先确认或补充口径。试算不会影响正式排期，确认纳入后才会刷新候选方案。" });
  };

  const saveDraft = async (draft: RuleDecisionDraft, successText = "口径草稿已保存，可进行试算") => {
    const decision = ensureSelected();
    const saved = await request<RuleDecisionDraft>(`/rules/pending-decisions/${decision.id}/draft`, {
      method: "PATCH",
      body: JSON.stringify(draft)
    });
    setDraftEditor(saved);
    setActionMessage({ tone: "success", text: successText });
    return saved;
  };

  const generateSuggestions = async () => {
    setGeneratingSuggestions(true);
    try {
      const batch = await request<RuleSuggestionBatch>("/rules/suggestions/generate", {
        method: "POST",
        body: JSON.stringify({ scope: "current_run", apply: true })
      });
      setSuggestionBatch(batch);
      setActionMessage({
        tone: batch.summary.generatedDrafts ? "success" : "warn",
        text: `已生成 ${batch.summary.generatedDrafts} 条规则草稿建议、${batch.summary.manualSuggestions} 条人工确认建议`
      });
      const first = batch.ruleSuggestions[0];
      if (first) {
        const decision = currentPendingDecisions.find((item) => item.technicalRuleId === first.technicalRuleId)
          ?? systemMap.pendingDecisions.find((item) => item.technicalRuleId === first.technicalRuleId);
        if (decision) {
          setSelectedPending(decision);
          setDraftEditor({
            ...createDefaultDraft(decision),
            id: first.draftId,
            onsite: first.onsite,
            offsite: first.offsite,
            businessNote: first.businessNote,
            confirmerNote: first.confirmerNote,
            suggestionMeta: {
              batchId: batch.id,
              source: "system_template",
              confidence: first.confidence,
              reviewStatus: "needs_review",
              generatedAt: batch.createdAt
            }
          });
          setActiveRulePanel("draft");
          setIsRuleDrawerOpen(true);
        }
      }
    } catch (error) {
      setActionMessage({ tone: "error", text: error instanceof Error ? readableApiError(error.message) : "生成补充建议失败" });
    } finally {
      setGeneratingSuggestions(false);
    }
  };

  const simulateDraft = async (decision = selectedPending) => {
    if (!decision) return;
    try {
      await runSimulation(decision, "试算已完成，可查看发布前问题变化");
    } catch (error) {
      setSelectedPending(decision);
      setActiveRulePanel("draft");
      setIsRuleDrawerOpen(true);
      setDraftEditor(draftByRule.get(decision.technicalRuleId) ?? createDefaultDraft(decision));
      setActionMessage({ tone: "error", text: error instanceof Error ? readableApiError(error.message) : "试算失败" });
    }
  };

  const runSimulation = async (decision: PendingRuleDecision, successText: string) => {
    const result = await request<RuleSimulationResult>(`/rules/pending-decisions/${decision.id}/what-if`, { method: "POST" });
    setSelectedPending(decision);
    setSimulation(result);
    setActiveRulePanel("simulation");
    setIsRuleDrawerOpen(true);
    setActionMessage({ tone: "success", text: successText });
    return result;
  };

  const saveAndSimulateDraft = async () => {
    if (!draftEditor || !selectedPending) return;
    try {
      await saveDraft(draftEditor, "口径草稿已保存，正在试算对排期的影响");
      const result = await request<RuleSimulationResult>(`/rules/pending-decisions/${selectedPending.id}/what-if`, { method: "POST" });
      setSimulation(result);
      setActiveRulePanel("draft");
      setIsRuleDrawerOpen(true);
      setActionMessage({ tone: "success", text: "试算已完成，请确认影响后再纳入正式排期规则" });
    } catch (error) {
      setActionMessage({ tone: "error", text: error instanceof Error ? readableApiError(error.message) : "试算影响失败" });
    }
  };

  const acceptSuggestionAndSimulate = async () => {
    if (!draftEditor?.suggestionMeta) return;
    const accepted: RuleDecisionDraft = {
      ...draftEditor,
      suggestionMeta: { ...draftEditor.suggestionMeta, reviewStatus: "accepted" }
    };
    await saveDraft(accepted, "已采纳补充建议，正在进行试算");
    if (selectedPending) {
      const result = await request<RuleSimulationResult>(`/rules/pending-decisions/${selectedPending.id}/what-if`, { method: "POST" });
      setSimulation(result);
      setActiveRulePanel("draft");
      setIsRuleDrawerOpen(true);
      setActionMessage({ tone: "success", text: "已使用系统建议并完成试算，请确认影响后再纳入正式排期规则" });
    }
  };

  const submitDraft = async (decision = selectedPending) => {
    if (!decision) return;
    try {
      if (draftEditor?.technicalRuleId === decision.technicalRuleId) {
        await saveDraft(draftEditor, "口径已保存，正在纳入正式排期规则");
      }
      const result = await request<RuleSubmitResult>(`/rules/pending-decisions/${decision.id}/submit`, { method: "POST" });
      setSelectedPending(decision);
      setSubmitResult(result);
      setDraftEditor(result.draft);
      setSimulation(result.simulation);
      setActiveRulePanel("submit");
      setIsRuleDrawerOpen(true);
      setActionMessage({
        tone: result.publishable ? "success" : "warn",
        text: result.publishable ? "已纳入正式排期规则，当前规则闸门已通过" : `已纳入正式排期规则，但仍有 ${result.blockers.length} 项待处理`
      });
    } catch (error) {
      setSelectedPending(decision);
      setActiveRulePanel("draft");
      setIsRuleDrawerOpen(true);
      setDraftEditor(draftByRule.get(decision.technicalRuleId) ?? createDefaultDraft(decision));
      setActionMessage({ tone: "error", text: error instanceof Error ? readableApiError(error.message) : "纳入正式排期规则失败" });
    }
  };

  useEffect(() => {
    if (!routeState.rule) {
      routeAppliedKey.current = "";
      return;
    }
    const target = currentPendingDecisions.find((decision) => decision.technicalRuleId === routeState.rule || decision.id === routeState.rule)
      ?? systemMap.pendingDecisions.find((decision) => decision.technicalRuleId === routeState.rule || decision.id === routeState.rule);
    if (!target) return;
    const panel = routeState.panel ?? "draft";
    const routeKey = `${target.id}:${panel}`;
    if (routeAppliedKey.current === routeKey) return;
    routeAppliedKey.current = routeKey;
    if (panel === "evidence") {
      openEvidence(target);
      return;
    }
    if (panel === "impact") {
      void openImpact(target);
      return;
    }
    if (panel === "simulation") {
      setSelectedPending(target);
      setActiveRulePanel("simulation");
      setIsRuleDrawerOpen(true);
      setActionMessage({ tone: "success", text: `已定位到 ${target.title} 的试算结果区` });
      return;
    }
    openDraft(target);
  }, [routeState.rule, routeState.panel, currentPendingDecisions, systemMap.pendingDecisions]);

  const scrollRulesSection = (section: string) => {
    if (section === "ruleCoverage") setLayer("system");
    const target =
      section === "ruleIssues"
        ? ruleIssuesRef.current
        : section === "ruleCoverage"
          ? coverageRef.current
          : section === "ruleRegistry"
            ? registryRef.current
            : nonRuleIssuesRef.current;
    scrollToSectionElement(target);
  };

  const navigateRulesSection = (section: string) => {
    if (typeof window !== "undefined") {
      window.history.pushState(null, "", viewHref("rulesInput", { section }));
    }
    scrollRulesSection(section);
  };

  useEffect(() => {
    if (!routeState.section) return;
    scrollRulesSection(routeState.section);
  }, [routeState.section]);

  const unpassedGates = planning.readiness.filter((gate) => !gate.passed).map((gate) => gate.label);
  const ruleDiagnosis = run.audit.ruleGap
    ? `${run.audit.ruleGap} 个规则阻断需要补充口径`
    : run.audit.hardConflicts
      ? `${run.audit.hardConflicts} 个硬冲突需要处理`
      : unpassedGates.length
        ? `规则侧已通过，当前不可发布来自${unpassedGates.join("、")}`
        : run.audit.pendingManual
          ? "规则侧已通过，发布前仍有待人工确认"
          : "规则侧已通过，可进入正式发布";

  return (
    <div className="stack">
      <section className="panel rule-command-bar">
        <div className="section-title compact-title">
          <div>
            <h2>当前发布诊断</h2>
            <span>{ruleDiagnosis}</span>
          </div>
          <GateBadge gate={planning.readiness[2]!} />
        </div>
        <div className="audit-grid compact-grid padded">
          <MetricAction href={viewHref("rulesInput", { section: "ruleIssues" })} label="规则阻断" onClick={(event) => { event.preventDefault(); navigateRulesSection("ruleIssues"); }} tone={issueBoard.summary.rule_gap ? "bad" : "good"} value={issueBoard.summary.rule_gap} />
          <MetricAction href={viewHref("rulesInput", { section: "projectData" })} label="待补数据" onClick={(event) => { event.preventDefault(); navigateRulesSection("projectData"); }} tone={issueBoard.summary.project_data_gap ? "bad" : "good"} value={issueBoard.summary.project_data_gap} />
          <MetricAction href={viewHref("rulesInput", { section: "manualConfirm" })} label="待人工" onClick={(event) => { event.preventDefault(); navigateRulesSection("manualConfirm"); }} tone={issueBoard.summary.manual_confirm ? "warn" : "good"} value={issueBoard.summary.manual_confirm} />
          <MetricAction href={viewHref("rulesInput", { section: "timeConflict" })} label="硬冲突" onClick={(event) => { event.preventDefault(); navigateRulesSection("timeConflict"); }} tone={issueBoard.summary.time_conflict ? "bad" : "good"} value={issueBoard.summary.time_conflict} />
          <MetricAction href={viewHref("rulesInput", { section: "ruleCoverage" })} label="规则库覆盖率" onClick={(event) => { event.preventDefault(); navigateRulesSection("ruleCoverage"); }} tone="good" value={`${planning.ruleReport.coverageRate}%`} />
        </div>
        <details className="inline-disclosure">
          <summary>{planning.ruleReport.issues.length ? `待处理说明 ${planning.ruleReport.issues.length}` : "无待处理说明"}</summary>
          <IssueList issues={planning.ruleReport.issues} />
        </details>
      </section>

      <div ref={nonRuleIssuesRef}>
        <CurrentIssueBoardPanel issues={[...currentProjectDataIssues, ...currentManualIssues, ...currentConflictIssues]} />
      </div>

      <div ref={ruleIssuesRef}>
        <PendingDecisionBoard
          decisions={currentPendingDecisions}
          selected={selectedPending}
          evidence={evidence}
          tagLibrary={tagLibrary}
          draftByRule={draftByRule}
          suggestionBatch={suggestionBatch}
          generatingSuggestions={generatingSuggestions}
          actionMessage={actionMessage}
          onGenerateSuggestions={() => void generateSuggestions()}
          onSelect={setSelectedPending}
          onOpenDraft={openDraft}
        />
      </div>

      <details className="context-panel" open={routeState.section === "ruleRegistry" ? true : undefined} ref={registryRef}>
        <summary>制度规则库观察区</summary>
        <RuleRegistryBoard
          registry={ruleRegistry}
          groups={ruleRegistryGroups}
          draftByRule={draftByRule}
          onSelect={(technicalRuleId) => {
            const decision = systemMap.pendingDecisions.find((item) => item.technicalRuleId === technicalRuleId);
            if (decision) {
              setSelectedPending(decision);
              if (draftByRule.get(technicalRuleId)?.status !== "submitted") openDraft(decision);
            }
          }}
        />
      </details>

      <RuleHandlingDrawer
        open={isRuleDrawerOpen}
        active={activeRulePanel}
        selected={selectedPending}
        draft={draftEditor}
        actionMessage={actionMessage}
        onClose={() => setIsRuleDrawerOpen(false)}
      >
        <RuleActionPanel
          active={activeRulePanel}
          selected={selectedPending}
          impact={impact}
          draft={draftEditor}
          simulation={simulation}
          submitResult={submitResult}
          suggestion={selectedPending ? suggestionByRule.get(selectedPending.technicalRuleId) ?? null : null}
          tagLibrary={tagLibrary}
          evidenceEntries={evidence}
          onDraftChange={setDraftEditor}
          onSaveDraft={saveDraft}
          onSaveAndSimulate={saveAndSimulateDraft}
          onAcceptSuggestion={acceptSuggestionAndSimulate}
          onSubmit={async () => { await submitDraft(); }}
          onClose={() => setIsRuleDrawerOpen(false)}
        />
      </RuleHandlingDrawer>

      {/*
        法定节假日归到规则维护页：它是排期的基础数据（决定哪些周可用），
        和检查口径同属「排期依据」。此前放在首页展开着，占了 23% 篇幅，
        而它一年只在做年度计划时用一次。
      */}
      <details className="context-panel" open={routeState.section === "holidayCalendar" ? true : undefined} ref={holidayRef}>
        <summary>法定节假日与调休安排</summary>
        <HolidayCalendarPanel planningYear={planning.year} request={request} />
      </details>

      <details className="context-panel" open={routeState.section === "ruleCoverage" ? true : undefined} ref={coverageRef}>
        <summary>规则地图、制度依据、标签体系和覆盖统计</summary>
        <div className="segmented rule-tabs">
          <button className={layer === "business" ? "active" : ""} onClick={() => setLayer("business")}>
            规则地图
          </button>
          <button className={layer === "evidence" ? "active" : ""} onClick={() => setLayer("evidence")}>
            制度依据
          </button>
          <button className={layer === "clauses" ? "active" : ""} onClick={() => setLayer("clauses")}>
            条文层级
          </button>
          <button className={layer === "tags" ? "active" : ""} onClick={() => setLayer("tags")}>
            标签体系
          </button>
          <button className={layer === "system" ? "active" : ""} onClick={() => setLayer("system")}>
            覆盖统计
          </button>
        </div>

        {layer === "business" ? <BusinessRuleOrdering systemMap={systemMap} orders={orders} tagLibrary={tagLibrary} impactForRule={impactedCount} /> : null}
        {layer === "evidence" ? <EvidenceLibraryView evidence={evidence} orders={orders} impactForRule={impactedCount} highlightIds={highlightEvidenceIds} /> : null}
        {layer === "clauses" ? <PolicyClauseTreeView impactForRule={(ruleId) => rules[ruleId] ?? 0} /> : null}
        {layer === "tags" ? <TagLibraryView tagLibrary={tagLibrary} taxonomy={tagTaxonomy} orders={orders} projects={projects} people={people} tagCoverage={tagCoverage} /> : null}
        {layer === "system" ? (
          <div className="rules-grid">
            <section className="inset-panel">
              <div className="section-title">
                <div>
                  <h2>规则命中统计</h2>
                  <span>按业务规则统计当前项目池命中情况</span>
                </div>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>业务规则</th>
                      <th>命中数</th>
                      <th>发布影响</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(([rule, count]) => {
                      const businessRule = businessRuleByTechnicalId(rule);
                      return (
                        <tr key={rule}>
                          <td>{businessRule?.businessTitle ?? (rule === "RULE_GAP" ? "待业务规则补全" : "排期约束")}</td>
                          <td>{count}</td>
                          <td>{rule.startsWith("P") || rule === "RULE_GAP" ? "阻断" : "可发布"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
            <section className="inset-panel">
              <div className="section-title">
                <div>
                  <h2>规则口径示例</h2>
                  <span>用于说明制度如何转成检查安排</span>
                </div>
                <button className="button" disabled>
                  <Play size={15} />
                  试算
                </button>
              </div>
              <div className="decision-list">
                <div className="decision-item">
                  <div className="decision-head">
                    <span>外部/协同B客户，剩余敞口大于 3 亿元</span>
                    <span className="chip">可执行</span>
                  </div>
                  <p>安排每年 2 次现场检查，并保留年度非现场检查。</p>
                </div>
                <div className="decision-item">
                  <div className="decision-head">
                    <span>外部/协同B小额客户</span>
                    <span className="chip">待补口径</span>
                  </div>
                  <p>制度写明以资产管理部要求为准，正式发布前需要补充检查频次。</p>
                </div>
              </div>
            </section>
          </div>
        ) : null}
      </details>
    </div>
  );
}

export const suggestionReviewLabel = {
  needs_review: "补充建议待审核",
  accepted: "已采纳建议",
  edited: "员工已编辑"
} as const;

export function SuggestionBatchSummary({ batch }: { batch: RuleSuggestionBatch }) {
  const generatedText = `已生成 ${batch.summary.generatedDrafts} 条规则草稿，${batch.summary.manualSuggestions} 条仅供人工确认，${batch.summary.skipped} 条未生成。`;
  return (
    <div className="suggestion-batch" aria-live="polite">
      <div className="suggestion-batch-head">
        <div>
          <strong>一键建议生成结果</strong>
          <span>{generatedText}生成时间 {batch.createdAt.slice(0, 19).replace("T", " ")}</span>
        </div>
        <div className="chips">
          <span className="chip success-chip">自动草稿 {batch.summary.generatedDrafts}</span>
          <span className="chip warning-chip">需人工确认 {batch.summary.manualSuggestions}</span>
          <span className={batch.summary.skipped ? "chip danger-chip" : "chip"}>未生成 {batch.summary.skipped}</span>
        </div>
      </div>
      <div className="suggestion-result-sections">
        <section className="suggestion-result-section">
          <div className="suggestion-result-title">
            <span>自动生成规则草稿</span>
            <strong>{batch.ruleSuggestions.length}</strong>
            <em>需员工审核、试算后才能提交规则</em>
          </div>
          <div className="suggestion-batch-grid">
            {batch.ruleSuggestions.map((suggestion) => (
              <div className="suggestion-mini" key={suggestion.id}>
                <span>{suggestion.status === "draft_refreshed" ? "已刷新草稿" : "已生成草稿"} · {suggestion.technicalRuleId} · 置信度 {Math.round(suggestion.confidence * 100)}%</span>
                <strong>{suggestion.title}</strong>
                <p>建议：现场 {frequencyLabel(suggestion.onsite)} / 非现场 {frequencyLabel(suggestion.offsite)}。</p>
                <p>影响项目：{suggestion.affectedProjectNames.join("、") || "当前未列出项目"}。</p>
                <small>员工动作：打开对应工单，先确认口径，再试算影响，最后确认纳入正式排期规则。</small>
                <a className="button compact-button" href={viewHref("rulesInput", { rule: suggestion.technicalRuleId, panel: "draft", section: "ruleIssues" })}>
                  打开工单
                  <ChevronRight size={14} />
                </a>
              </div>
            ))}
            {!batch.ruleSuggestions.length ? <div className="empty compact">本次没有可自动生成的规则草稿。</div> : null}
          </div>
        </section>

        <section className="suggestion-result-section">
          <div className="suggestion-result-title">
            <span>仅生成处理建议</span>
            <strong>{batch.manualSuggestions.length}</strong>
            <em>不自动改负责人或日期，需到排期页确认</em>
          </div>
          <div className="suggestion-batch-grid">
            {batch.manualSuggestions.map((suggestion) => (
              <div className="suggestion-mini manual" key={suggestion.taskId}>
                <span>{suggestion.projectId} · {checkTypeText(suggestion.checkType)} · 任务 {suggestion.taskId}</span>
                <strong>{suggestion.projectName}</strong>
                <p>待确认：{suggestion.missingItems.join("、")}。</p>
                <p>{suggestion.recommendation}</p>
                <small>员工动作：到排期方案确认任务信息，并保留“发布前人工确认”原因。</small>
                <a className="button compact-button" href={viewHref("schedule", { filter: "manual", project: suggestion.projectId, task: suggestion.taskId, section: "manualQueue" })}>
                  去排期确认
                  <ChevronRight size={14} />
                </a>
              </div>
            ))}
            {!batch.manualSuggestions.length ? <div className="empty compact">本次没有需要人工确认的任务建议。</div> : null}
          </div>
        </section>

        {batch.skippedItems.length ? (
          <section className="suggestion-result-section">
            <div className="suggestion-result-title">
              <span>未生成建议</span>
              <strong>{batch.skippedItems.length}</strong>
              <em>通常因为口径冲突、已提交或员工已编辑</em>
            </div>
            <div className="suggestion-batch-grid">
              {batch.skippedItems.map((item) => (
                <div className="suggestion-mini skipped" key={`${item.technicalRuleId ?? item.projectId ?? item.title}-${item.reason}`}>
                  <span>{item.technicalRuleId ?? item.projectId ?? "未匹配对象"}</span>
                  <strong>{item.title}</strong>
                  <p>{item.reason}</p>
                  {item.technicalRuleId ? (
                    <a className="button compact-button" href={viewHref("rulesInput", { rule: item.technicalRuleId, panel: "draft", section: "ruleIssues" })}>
                      追溯工单
                      <ChevronRight size={14} />
                    </a>
                  ) : item.projectId ? (
                    <a className="button compact-button" href={viewHref("projectInput", { project: item.projectId, section: "projectTable" })}>
                      查看项目
                      <ChevronRight size={14} />
                    </a>
                  ) : null}
                </div>
              ))}
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}

export function RuleRegistryBoard({
  registry,
  groups,
  draftByRule,
  onSelect
}: {
  registry: RuleRegistryItem[];
  groups: RuleRegistryGroup[];
  draftByRule: Map<string, RuleDecisionDraft>;
  onSelect: (technicalRuleId: string) => void;
}) {
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const totalPending = registry.filter((item) => item.status === "pending_action" || item.status === "pending_data" || item.status === "draft" || item.status === "simulated").length;
  const summary = {
    manual: registry.filter((item) => item.authorityType === "manual_confirmed").length,
    data: registry.filter((item) => item.status === "pending_data").length,
    effective: registry.filter((item) => item.status === "effective").length
  };
  const toggleGroup = (groupId: string, defaultExpanded: boolean) => {
    setExpandedGroups((current) => ({ ...current, [groupId]: !(current[groupId] ?? defaultExpanded) }));
  };

  return (
    <section className="panel rule-registry-panel">
      <div className="section-title">
        <div>
          <h2>整体排期规则列表</h2>
          <span>按排期主线分级查看：先看规则段落，再展开具体口径</span>
        </div>
        <div className="chips">
          <span className="chip">规则 {registry.length}</span>
          <span className={totalPending ? "chip danger-chip" : "chip success-chip"}>待处理 {totalPending}</span>
          <span className={summary.data ? "chip warning-chip" : "chip success-chip"}>待补数据 {summary.data}</span>
          <span className="chip success-chip">人工确认 {summary.manual}</span>
          <span className="chip">已生效 {summary.effective}</span>
        </div>
      </div>

      <div className="rule-registry-groups">
        {groups.map((group) => {
          const attentionCount = group.statusSummary.pendingAction + group.statusSummary.pendingData + group.statusSummary.draft + group.statusSummary.simulated;
          const defaultExpanded = attentionCount > 0;
          const expanded = expandedGroups[group.id] ?? defaultExpanded;
          const authorityLabels = Array.from(new Set(group.items.map((item) => item.authorityLabel)));
          const isSummaryGroup = group.id === "G7" && group.items.length === 0;
          return (
            <article className={`rule-registry-group ${group.primaryStatus}`} key={group.id}>
              <button
                className="rule-registry-group-head"
                onClick={() => toggleGroup(group.id, defaultExpanded)}
                type="button"
                aria-expanded={expanded}
              >
                <div className="rule-group-title">
                  <span>第 {group.order} 段</span>
                  <strong>{group.title}</strong>
                  <p>{group.description}</p>
                </div>
                <div className="rule-group-summary">
                  <span className={`registry-status group-${group.primaryStatus}`}>{ruleGroupStatusLabel[group.primaryStatus]}</span>
                  <span>{isSummaryGroup ? `汇总 ${group.statusSummary.total}` : `规则 ${group.items.length}`}</span>
                  <span>待处理 {attentionCount}</span>
                  <span>影响 {group.affectedProjectCount} 个项目</span>
                  <span>{authorityLabels.join("、") || "待补口径汇总"}</span>
                  <ChevronRight className={expanded ? "chevron open" : "chevron"} size={18} />
                </div>
              </button>

              {expanded ? (
                <div className="rule-registry-group-body">
                  {isSummaryGroup ? (
                    <div className="rule-registry-summary-note">
                      <strong>待补口径汇总</strong>
                      <p>这些事项已在对应业务主线中标记为待处理；下方“待处理事项”会给出具体补充路径，不在这里重复列出规则。</p>
                      <div className="chips">
                        <span className="chip">待补口径 {group.statusSummary.pendingAction + group.statusSummary.draft + group.statusSummary.simulated}</span>
                        <span className="chip warning-chip">待补数据 {group.statusSummary.pendingData}</span>
                        <span className="chip success-chip">已纳入 {group.statusSummary.manualConfirmed}</span>
                      </div>
                    </div>
                  ) : (
                    group.items.map((item) => <RuleRegistryBoardRow item={item} draft={draftByRule.get(item.technicalRuleId)} key={item.id} onSelect={onSelect} />)
                  )}
                </div>
              ) : null}
            </article>
          );
        })}
      </div>
    </section>
  );
}

export function CurrentIssueBoardPanel({ issues }: { issues: PublishIssue[] }) {
  const groups: Array<{ kind: PublishIssue["kind"]; label: string; helper: string; empty: string }> = [
    { kind: "project_data_gap", label: "补项目字段", helper: "规则判断缺少项目字段，回项目维护页补齐。", empty: "当前没有需要回项目页补充的数据。" },
    { kind: "manual_confirm", label: "确认人工排期", helper: "系统已有排期建议，但负责人、日期或原因需员工确认留痕。", empty: "当前没有规则侧人工确认事项。" },
    { kind: "time_conflict", label: "处理硬冲突", helper: "当前方案存在正式发布阻断，回排期方案处理。", empty: "当前没有硬冲突。" },
    { kind: "hint", label: "确认软提示", helper: "不阻断发布，但建议在发布前完成业务确认。", empty: "当前没有软提示。" }
  ];
  const hasIssues = issues.length > 0;
  return (
    <section className="panel">
      <div className="section-title">
        <div>
          <h2>项目数据与排期确认</h2>
          <span>这里不是补规则口径：缺字段回项目维护，人工和冲突回排期方案处理</span>
        </div>
        <div className="chips">
          <span className={hasIssues ? "chip warning-chip" : "chip success-chip"}>{hasIssues ? `非规则待办 ${issues.length}` : "已清零"}</span>
        </div>
      </div>
      <div className="home-todo-list">
        {groups.map((group) => {
          const items = issues.filter((issue) => issue.kind === group.kind);
          if (!items.length) return null;
          return (
            <div className="home-todo-group" key={group.kind}>
              <div className="home-todo-group-title">
                <div>
                  <span>{group.label}</span>
                  <small>{group.helper}</small>
                </div>
                <strong>{items.length}</strong>
              </div>
              {items.map((issue) => {
                const todo = releaseTodoFromIssue(issue);
                return (
                  <div className={`home-blocker ${todo.group}`} key={issue.id}>
                    <div>
                      <span>{issue.objectLabel}</span>
                      <strong>{issue.title}</strong>
                      <p>{issue.description}</p>
                      <small>{issue.requiredAction}</small>
                    </div>
                    <a className="button compact-button" href={viewHref(todo.target.view, todo.target.params)}>
                      {todo.actionLabel}
                      <ChevronRight size={15} />
                    </a>
                  </div>
                );
              })}
            </div>
          );
        })}
        {!hasIssues ? <div className="empty compact">项目数据、人工确认和冲突待办已清零。</div> : null}
      </div>
    </section>
  );
}

export const ruleGroupStatusLabel: Record<RuleRegistryGroup["primaryStatus"], string> = {
  ready: "已就绪",
  needs_action: "待处理",
  needs_data: "待补数据",
  in_progress: "处理中"
};

export function RuleRegistryBoardRow({
  item,
  draft,
  onSelect
}: {
  item: RuleRegistryItem;
  draft?: RuleDecisionDraft;
  onSelect: (technicalRuleId: string) => void;
}) {
  const canHandle = item.status !== "effective" && item.status !== "manual_confirmed" && item.status !== "pending_data";
  const basis = item.authorityType === "manual_confirmed" ? item.authorityDetail : item.evidenceLabels.join("；") || item.authorityDetail || "待补充依据";
  return (
    <div className={`rule-registry-row ${item.status}`}>
      <div className="rule-registry-row-head">
        <div>
          <span className="technical-rule-chip">{item.technicalRuleId}</span>
          <strong>{item.businessTitle}</strong>
        </div>
        <span className={`registry-status ${item.status}`}>{item.statusLabel}</span>
      </div>
      <div className="rule-registry-logic">
        <div>
          <span>当前状况</span>
          <p>{item.businessCondition}</p>
        </div>
        <div>
          <span>判断依据</span>
          <p>{basis}</p>
          <span className={`authority-chip ${item.authorityType}`}>{item.authorityLabel}</span>
        </div>
        <div>
          <span>判断结果</span>
          <p>{item.businessOutcome}</p>
          {item.onsite && item.offsite ? (
            <div className="chips registry-frequency">
              <span className="chip">现场 {frequencyLabel(item.onsite)}</span>
              <span className="chip">非现场 {frequencyLabel(item.offsite)}</span>
            </div>
          ) : null}
        </div>
      </div>
      <div className="rule-registry-row-foot">
        <span className="muted">影响 {item.affectedProjectCount} 个项目</span>
        {item.status === "pending_data" ? (
          <a className="button compact-button" href="/?view=projectInput">去项目维护</a>
        ) : canHandle ? (
          <button className="button compact-button" onClick={() => onSelect(item.technicalRuleId)} type="button">
            {draft?.status === "simulated" ? "纳入规则" : "处理"}
          </button>
        ) : (
          <span className="muted">{item.status === "manual_confirmed" ? "已纳入" : "已生效"}</span>
        )}
      </div>
    </div>
  );
}

export function PendingDecisionBoard({
  decisions,
  selected,
  evidence,
  tagLibrary,
  draftByRule,
  suggestionBatch,
  generatingSuggestions,
  actionMessage,
  onGenerateSuggestions,
  onSelect,
  onOpenDraft
}: {
  decisions: PendingRuleDecision[];
  selected: PendingRuleDecision | null;
  evidence: RuleEvidence[];
  tagLibrary: TagDefinition[];
  draftByRule: Map<string, RuleDecisionDraft>;
  suggestionBatch: RuleSuggestionBatch | null;
  generatingSuggestions: boolean;
  actionMessage: { tone: "success" | "warn" | "error"; text: string } | null;
  onGenerateSuggestions: () => void;
  onSelect: (decision: PendingRuleDecision) => void;
  onOpenDraft: (decision: PendingRuleDecision) => void;
}) {
  const [filter, setFilter] = useState<"active" | "impacted" | "suggested" | "submitted">("active");
  const evidenceById = new Map(evidence.map((entry) => [entry.id, entry]));
  const selectedEvidence = selected?.evidenceRefs.map((id) => evidenceById.get(id)).filter((entry): entry is RuleEvidence => Boolean(entry)) ?? [];
  const suggestionRuleIds = new Set((suggestionBatch?.ruleSuggestions ?? []).map((item) => item.technicalRuleId));
  const filteredDecisions = decisions.filter((decision) => {
    const draft = draftByRule.get(decision.technicalRuleId);
    const isSubmitted = draft?.status === "submitted";
    if (filter === "submitted") return isSubmitted;
    if (filter === "impacted") return !isSubmitted && decision.affectedProjectCount > 0;
    if (filter === "suggested") return !isSubmitted && (suggestionRuleIds.has(decision.technicalRuleId) || Boolean(draft?.suggestionMeta));
    return !isSubmitted;
  });
  const selectedTags = selected ? tagNamesByIds(selected.tagRefs, tagLibrary) : [];
  const selectedTitleModel = selected ? pendingDecisionTitleFor(selected) : null;
  const selectedDraft = selected ? draftByRule.get(selected.technicalRuleId) : undefined;
  const selectedWorkflowStatus = decisionWorkflowStatusFor(selectedDraft, selected);
  return (
    <section className="panel">
      <div className="section-title">
        <div>
          <h2>规则口径阻断处理</h2>
          <span>只处理当前方案真实命中的 P 类规则阻断：生成建议、审核草稿、试算并提交</span>
        </div>
        <div className="inline-actions rule-suggestion-action">
          <button className="button primary" disabled={generatingSuggestions} onClick={onGenerateSuggestions} type="button">
            <Sparkles size={15} />
            {generatingSuggestions ? "生成中" : "一键生成补充建议"}
          </button>
          <small>只生成待审核草稿，不自动发布规则</small>
        </div>
      </div>
      {suggestionBatch ? <SuggestionBatchSummary batch={suggestionBatch} /> : null}
      <div className="segmented compact-filter">
        <button className={filter === "active" ? "active" : ""} onClick={() => setFilter("active")}>待处理</button>
        <button className={filter === "impacted" ? "active" : ""} onClick={() => setFilter("impacted")}>有影响项目</button>
        <button className={filter === "suggested" ? "active" : ""} onClick={() => setFilter("suggested")}>已有建议</button>
        <button className={filter === "submitted" ? "active" : ""} onClick={() => setFilter("submitted")}>已纳入规则</button>
      </div>
      <div className="pending-workbench">
        <div className="pending-list">
          {filteredDecisions.map((decision) => {
            const draft = draftByRule.get(decision.technicalRuleId);
            const reviewStatus = draft?.suggestionMeta?.reviewStatus;
            const titleModel = pendingDecisionTitleFor(decision);
            const impactSummary = decision.affectedProjectCount ? `影响 ${decision.affectedProjectCount} 个项目` : "当前项目池未命中";
            const workflowStatus = decisionWorkflowStatusFor(draft, decision);
            return (
              <button
                className={`pending-card ${selected?.id === decision.id ? "active" : ""} ${decision.publishImpact} ${workflowStatus.className}`}
                key={decision.id}
                onClick={() => {
                  onSelect(decision);
                  if (reviewStatus && workflowStatus.className !== "submitted") onOpenDraft(decision);
                }}
                type="button"
              >
                <span className={`pending-card-status ${workflowStatus.className}`}>{workflowStatus.label}</span>
                <strong className="pending-card-title">
                  <span className="pending-rule-code">{decision.technicalRuleId}</span>
                  <span className="pending-title-type">{titleModel.problemType}</span>
                  <span className="pending-title-divider">｜</span>
                  <span className="pending-title-subject">{titleModel.subject}</span>
                </strong>
                <small>{workflowStatus.className === "submitted" ? "已确认" : workflowStatus.className === "data" ? "待补数据" : "待确认"}：{titleModel.confirmationTarget} · {impactSummary} · {workflowStatus.className === "submitted" ? "已纳入正式排期规则" : workflowStatus.className === "data" ? "补齐数据后重新校验" : processingImpactFor(decision)}</small>
                <em className={`processing-impact ${workflowStatus.className}`}>{workflowStatus.detail}</em>
                {reviewStatus ? <em className={`suggestion-status ${reviewStatus}`}>{suggestionReviewLabel[reviewStatus]}</em> : null}
              </button>
            );
          })}
          {!filteredDecisions.length ? <div className="empty compact">{filter === "submitted" ? "当前还没有已纳入正式排期规则的口径。" : "当前没有规则口径阻断。"}</div> : null}
        </div>
        <div className="pending-detail">
          {selected ? (
            <>
              <div className="pending-detail-head">
                <div>
                  <span>{selectedWorkflowStatus.detail} · {selected.technicalRuleId} · {selectedTitleModel?.problemType}</span>
                  <h3>{selected.technicalRuleId} · {selectedTitleModel?.subject}</h3>
                </div>
                <div className="chips">
                  <span className={`chip ${selectedWorkflowStatus.className === "submitted" ? "success-chip" : ""}`}>{selectedWorkflowStatus.label}</span>
                  <span className="chip pending-confirmation-chip">{selectedWorkflowStatus.className === "submitted" ? "已确认" : selectedWorkflowStatus.className === "data" ? "待补数据" : "待确认"}：{selectedTitleModel?.confirmationTarget}</span>
                </div>
              </div>
              <div className="decision-fields">
                <div>
                  <span>当前状况</span>
                  <p>{selected.businessQuestion}</p>
                </div>
                <div>
                  <span>判断依据</span>
                  <p>{selectedEvidence.map(citationLabel).join("；") || "待补充依据"}</p>
                </div>
                <div>
                  <span>影响范围</span>
                  <p>
                    {selected.affectedProjectCount ? `影响 ${selected.affectedProjectCount} 个项目` : "当前项目池未命中"}
                    {selectedTags.length ? `；关联标签：${selectedTags.slice(0, 3).join("、")}` : ""}
                  </p>
                </div>
                <div>
                  <span>需要处理</span>
                  <p>{selected.requiredInput}；{selected.suggestedAction}</p>
                </div>
              </div>
              <details className="inline-disclosure compact-info">
                <summary>依据与影响摘要</summary>
                <div className="rule-info-grid">
                  <div>
                    <h4>制度依据</h4>
                    <p>{selectedEvidence.map(citationLabel).join("；") || "待补充依据"}</p>
                  </div>
                  <div>
                    <h4>项目影响</h4>
                    <p>{selected.affectedProjectCount ? `当前项目池命中 ${selected.affectedProjectCount} 个项目` : "当前项目池未命中该事项"}；{processingImpactFor(selected)}</p>
                  </div>
                  <div>
                    <h4>关联标签</h4>
                    <div className="chips">
                      {(selectedTags.length ? selectedTags : ["暂无关联标签"]).map((tagName) => (
                        <span className="chip" key={`${selected.id}-${tagName}`}>{tagName}</span>
                      ))}
                    </div>
                  </div>
                  <details className="technical-detail">
                    <summary>系统追溯</summary>
                    <span>{selected.technicalRuleId} · {selected.publishImpact}</span>
                  </details>
                </div>
              </details>
              <div className="inline-actions primary-only">
                <button className="button primary" onClick={() => onOpenDraft(selected)}>{isDataGapDecision(selected) ? "补项目数据" : "补充规则口径"}</button>
              </div>
              {actionMessage ? <div className={`action-message ${actionMessage.tone}`}>{actionMessage.text}</div> : null}
            </>
          ) : (
            <div className="empty compact">当前没有待处理事项。</div>
          )}
        </div>
      </div>
    </section>
  );
}

export function RuleHandlingDrawer({
  open,
  active,
  selected,
  draft,
  actionMessage,
  onClose,
  children
}: {
  open: boolean;
  active: RuleActionPanelMode | null;
  selected: PendingRuleDecision | null;
  draft: RuleDecisionDraft | null;
  actionMessage: { tone: "success" | "warn" | "error"; text: string } | null;
  onClose: () => void;
  children: React.ReactNode;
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

  if (!open || !selected || !active) return null;
  const titleModel = pendingDecisionTitleFor(selected);
  const workflowStatus = decisionWorkflowStatusFor(draft ?? undefined, selected);
  const modeLabel: Record<RuleActionPanelMode, string> = {
    draft: "补充规则口径",
    impact: "影响摘要",
    evidence: "制度依据",
    simulation: "试算结果",
    submit: "纳入结果"
  };
  const drawerStatusText = active === "draft" && workflowStatus.className !== "submitted"
    ? "等待业务确认"
    : workflowStatus.detail;

  return (
    <div className="rule-drawer-layer">
      <button className="rule-drawer-backdrop" aria-label="关闭规则处理抽屉" onClick={onClose} type="button" />
      <aside className="rule-handling-drawer" aria-label={`正在处理：${selected.technicalRuleId} ${titleModel.subject}`} aria-modal="true" role="dialog">
        <header className="rule-drawer-header">
          <div>
            <span>{modeLabel[active]} · {drawerStatusText}</span>
            <h2>正在处理：{selected.technicalRuleId} {titleModel.subject}</h2>
          </div>
          <button className="button" onClick={onClose} type="button">
            收起
          </button>
        </header>
        <div className="rule-drawer-summary">
          <span className={`chip ${workflowStatus.className === "submitted" ? "success-chip" : workflowStatus.className === "data" ? "warning-chip" : ""}`}>{workflowStatus.label}</span>
          <span className="chip pending-confirmation-chip">待确认：{titleModel.confirmationTarget}</span>
          <span className="chip">{selected.affectedProjectCount ? `影响 ${selected.affectedProjectCount} 个项目` : "当前项目池未命中"}</span>
        </div>
        {actionMessage ? <div className={`action-message ${actionMessage.tone}`}>{actionMessage.text}</div> : null}
        <div className="rule-drawer-body">{children}</div>
      </aside>
    </div>
  );
}

export function RuleActionProgress({
  step,
  stale
}: {
  step: "draft" | "simulation" | "submit";
  stale: boolean;
}) {
  const order = ["draft", "simulation", "submit"] as const;
  const labels: Record<typeof order[number], string> = {
    draft: "补口径",
    simulation: "看影响",
    submit: "纳入规则"
  };
  const activeIndex = order.indexOf(step);
  return (
    <div className="rule-action-progress" aria-label="规则口径处理步骤">
      {order.map((item, index) => (
        <span
          className={`${index < activeIndex ? "done" : index === activeIndex ? "active" : ""} ${item === "simulation" && stale ? "stale" : ""}`}
          key={item}
        >
          <i>{index + 1}</i>
          {labels[item]}
        </span>
      ))}
    </div>
  );
}

export function RuleActionFooter({
  helperText,
  stale,
  onSaveDraft,
  onSecondary,
  secondaryLabel,
  primaryLabel,
  primaryDisabled,
  onPrimary
}: {
  helperText: string;
  stale: boolean;
  onSaveDraft: () => void;
  onSecondary?: () => void;
  secondaryLabel?: string;
  primaryLabel: string;
  primaryDisabled?: boolean;
  onPrimary: () => void;
}) {
  return (
    <div className="rule-action-footer">
      <div>
        <span>{stale ? "口径已调整，需要重新试算" : "当前动作影响"}</span>
        <p>{helperText}</p>
      </div>
      <div className="rule-action-buttons">
        <button className="button" onClick={onSaveDraft} type="button">保存草稿</button>
        {onSecondary && secondaryLabel ? <button className="button" onClick={onSecondary} type="button">{secondaryLabel}</button> : null}
        <button className="button primary" disabled={primaryDisabled} onClick={onPrimary} type="button">{primaryLabel}</button>
      </div>
    </div>
  );
}

export function RuleActionPanel({
  active,
  selected,
  impact,
  draft,
  simulation,
  submitResult,
  suggestion,
  tagLibrary,
  evidenceEntries,
  onDraftChange,
  onSaveDraft,
  onSaveAndSimulate,
  onAcceptSuggestion,
  onSubmit,
  onClose
}: {
  active: RuleActionPanelMode | null;
  selected: PendingRuleDecision | null;
  impact: RuleImpactResponse | null;
  draft: RuleDecisionDraft | null;
  simulation: RuleSimulationResult | null;
  submitResult: RuleSubmitResult | null;
  suggestion: RuleSupplementSuggestion | null;
  tagLibrary: TagDefinition[];
  evidenceEntries: RuleEvidence[];
  onDraftChange: (draft: RuleDecisionDraft) => void;
  onSaveDraft: (draft: RuleDecisionDraft) => Promise<RuleDecisionDraft>;
  onSaveAndSimulate: () => Promise<void>;
  onAcceptSuggestion: () => Promise<void>;
  onSubmit: () => Promise<void>;
  onClose: () => void;
}) {
  const [reviewMode, setReviewMode] = useState<"suggestion" | "editing">("suggestion");
  const [simulatedDraftSignature, setSimulatedDraftSignature] = useState<string | null>(null);
  const onsiteFrequencyRef = useRef<HTMLInputElement | null>(null);
  const isManualOnly = selected?.publishImpact === "manual_needed";
  const isDataGapOnly = selected ? isDataGapDecision(selected) : false;
  const isAlreadySubmitted = draft?.status === "submitted";
  const canRunRuleActions = Boolean(selected && selected.publishImpact === "blocks_publish" && !isDataGapOnly && isDraftReadyForRuleAction(draft));
  const canSubmitManual = isManualOnly && Boolean(draft?.businessNote.trim() && draft.confirmerNote.trim());
  const selectedEvidence = selected ? selected.evidenceRefs.map((id) => evidenceEntries.find((entry) => entry.id === id)).filter((entry): entry is RuleEvidence => Boolean(entry)) : [];
  const currentDraftSignature = draftActionSignature(draft);
  const simulationMatchesRule = Boolean(selected && simulation?.technicalRuleId === selected.technicalRuleId);
  const simulationReady =
    !isManualOnly &&
    Boolean(
      simulationMatchesRule &&
        ((draft?.status === "simulated" && draft.simulationRunId === simulation?.runId) || simulatedDraftSignature === currentDraftSignature)
    );
  const simulationStale =
    !isManualOnly &&
    Boolean(simulationMatchesRule && !simulationReady && draft?.simulationRunId === simulation?.runId && isDraftReadyForRuleAction(draft));
  const actionStep = isAlreadySubmitted || active === "submit" ? "submit" : simulationReady ? "simulation" : "draft";

  useEffect(() => {
    setReviewMode(draft?.suggestionMeta && suggestion && draft.suggestionMeta.reviewStatus !== "edited" ? "suggestion" : "editing");
    setSimulatedDraftSignature(null);
  }, [selected?.technicalRuleId, draft?.id, suggestion?.technicalRuleId]);

  useEffect(() => {
    if (draft?.status === "simulated" && simulationMatchesRule && draft.simulationRunId === simulation?.runId) {
      setSimulatedDraftSignature(draftActionSignature(draft));
    }
  }, [draft?.status, draft?.simulationRunId, simulation?.runId, simulationMatchesRule]);

  const updateDraft = (draft: RuleDecisionDraft, next: Partial<RuleDecisionDraft>) => {
    const suggestionMeta = draft.suggestionMeta
      ? { ...draft.suggestionMeta, reviewStatus: "edited" as const }
      : undefined;
    onDraftChange({
      ...draft,
      ...next,
      status: draft.status === "submitted" ? "submitted" : "draft",
      ...(suggestionMeta ? { suggestionMeta } : {})
    });
  };
  const handleManualAdjust = () => {
    setReviewMode("editing");
    setSimulatedDraftSignature(null);
    if (draft) updateDraft(draft, {});
    window.setTimeout(() => onsiteFrequencyRef.current?.focus(), 0);
  };
  const saveDraftOnly = async () => {
    if (!draft) return;
    await onSaveDraft(draft);
  };
  const acceptSuggestion = async () => {
    await onAcceptSuggestion();
    setSimulatedDraftSignature(currentDraftSignature);
  };
  const simulateCurrentDraft = async () => {
    await onSaveAndSimulate();
    setSimulatedDraftSignature(currentDraftSignature);
  };
  const primaryLabel = isManualOnly
    ? "确认纳入正式排期规则"
    : simulationReady
      ? "确认纳入正式排期规则"
      : reviewMode === "suggestion" && draft?.suggestionMeta && suggestion
        ? "使用系统建议并试算"
        : "试算对排期的影响";
  const primaryDisabled = isManualOnly ? !canSubmitManual : !canRunRuleActions;
  const primaryAction = () => {
    if (isManualOnly || simulationReady) {
      void onSubmit();
      return;
    }
    if (reviewMode === "suggestion" && draft?.suggestionMeta && suggestion) {
      void acceptSuggestion();
      return;
    }
    void simulateCurrentDraft();
  };
  const footerHelperText = isManualOnly
    ? "保存后会进入规则版本，用于后续排期待办解释；具体负责人和日期仍在排期页确认。"
    : simulationReady
      ? "确认后会刷新首页、排期页和导出报告的候选方案。"
      : "试算只用于查看影响，不会改变正式排期；确认纳入后才会生效。";
  if (!active || !selected) return null;
  return (
    <section className={`rule-action-panel ${active}`}>
      <div className="section-title">
        <div>
          <h2>{active === "impact" ? "影响摘要" : active === "draft" ? "补充规则口径" : active === "evidence" ? "制度依据" : active === "simulation" ? "试算结果" : "纳入规则结果"}</h2>
          <span>{selected.title}</span>
        </div>
        <button className="button" onClick={onClose}>收起</button>
      </div>

      {active === "evidence" ? (
        <div className="rule-panel-body">
          <div className="detail-grid mini">
            <div><span>工单编号</span><strong>{selected.technicalRuleId}</strong></div>
            <div><span>影响范围</span><strong>{selected.affectedProjectCount ? `影响 ${selected.affectedProjectCount} 个项目` : "当前项目池未命中"}</strong></div>
            <div><span>发布影响</span><strong>{processingImpactFor(selected)}</strong></div>
            <div><span>待确认事项</span><strong>{selected.requiredInput}</strong></div>
          </div>
          <div className="evidence-library drawer-evidence-list">
            {selectedEvidence.map((entry) => (
              <article className="evidence-card highlight" key={entry.id}>
                <div className="evidence-card-head">
                  <div>
                    <h3>{citationLabel(entry)}</h3>
                    <p>{entry.sourceParagraph}</p>
                  </div>
                  <span>{entry.policyCitation?.articleNo ?? "制度依据"}</span>
                </div>
                <blockquote>{entry.sourceExcerpt}</blockquote>
                <p>{entry.interpretation}</p>
              </article>
            ))}
            {!selectedEvidence.length ? (
              <div className="empty compact">当前工单没有可展示的制度依据。</div>
            ) : null}
          </div>
        </div>
      ) : null}

      {active === "impact" && impact ? (
        <div className="rule-panel-body">
          <div className="detail-grid mini">
            <div><span>影响项目</span><strong>{impact.affectedProjectCount}</strong></div>
            <div><span>影响人员</span><strong>{impact.affectedPersonCount}</strong></div>
            <div><span>影响步骤</span><strong>{impact.affectedSchedulerStep}</strong></div>
            <div><span>处理影响</span><strong>{processingImpactFor(selected)}</strong></div>
          </div>
          <div className="rule-panel-grid">
            <div>
              <h3>关联标签</h3>
              <div className="chips">
                {(impact.tags.length ? impact.tags.map((tag) => tag.name) : tagNamesByIds(selected.tagRefs, tagLibrary)).map((tag) => (
                  <span className="chip" key={tag}>{tag}</span>
                ))}
              </div>
            </div>
            <div>
              <h3>规则如何影响排期</h3>
              {impact.influences.map((item) => <p key={`${item.target}-${item.description}`}>{item.description}</p>)}
            </div>
          </div>
          <div className="table-wrap compact-table">
            <table>
              <thead>
                <tr>
                  <th>项目</th>
                  <th>客户类型</th>
                  <th>风险</th>
                  <th>敞口</th>
                </tr>
              </thead>
              <tbody>
                {(impact.affectedProjects.length ? impact.affectedProjects : []).map((project) => (
                  <tr key={project.id}>
                    <td>{project.name}</td>
                    <td>{labelMaps.customerType[project.customerType]}</td>
                    <td>{labelMaps.riskGrade[project.riskGrade]}</td>
                    <td>{(project.exposureBalance / 100_000_000).toFixed(2)} 亿</td>
                  </tr>
                ))}
                {!impact.affectedProjects.length ? (
                  <tr><td colSpan={4}>当前项目池未命中该规则。</td></tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {active === "draft" && draft ? (
        <div className="rule-panel-body">
          {!isDataGapOnly ? <RuleActionProgress step={actionStep} stale={simulationStale} /> : null}
          {isAlreadySubmitted ? (
            <div className="submit-result success">
              <strong>已纳入正式排期规则</strong>
              <p>后续生成排期将使用该口径；当前页面仅保留结果查看，不再展示编辑按钮。</p>
              {draft.confirmerNote ? <p>{draft.confirmerNote}</p> : null}
            </div>
          ) : null}
          {!isAlreadySubmitted && isDataGapOnly ? (
            <div className="data-gap-action">
              <div>
                <span>需要先补项目数据</span>
                <strong>{selected.requiredInput}</strong>
                <p>{selected.currentGap}</p>
                <p>{selected.suggestedAction}</p>
              </div>
              <a className="button primary" href="/?view=projectInput">去项目维护补充数据</a>
            </div>
          ) : null}
          {!isAlreadySubmitted && !isDataGapOnly && draft.suggestionMeta && suggestion && reviewMode === "suggestion" ? (
            <div className="suggestion-review-card">
              <div className="suggestion-review-head">
                <div>
                  <span>{suggestionReviewLabel[draft.suggestionMeta.reviewStatus]}</span>
                  <strong>建议依据 · 置信度 {Math.round(suggestion.confidence * 100)}%</strong>
                </div>
                <Sparkles size={17} />
              </div>
              <div className="detail-grid mini">
                <div><span>建议现场</span><strong>{frequencyLabel(suggestion.onsite)}</strong></div>
                <div><span>建议非现场</span><strong>{frequencyLabel(suggestion.offsite)}</strong></div>
                <div><span>影响项目</span><strong>{suggestion.affectedProjectNames.join("、") || "当前项目池"}</strong></div>
                <div><span>来源</span><strong>内置模板</strong></div>
              </div>
              <p>{suggestion.reason}</p>
              <div className="chips">
                {suggestion.evidenceLabels.map((label) => <span className="chip" key={label}>{label}</span>)}
              </div>
            </div>
          ) : null}
          {!isAlreadySubmitted && !isDataGapOnly && draft.suggestionMeta && suggestion && reviewMode === "editing" ? (
            <div className="suggestion-summary-strip">
              <Sparkles size={15} />
              <span>系统建议已收起，当前为人工调整中。可修改频次和说明后重新试算。</span>
            </div>
          ) : null}
          {!isAlreadySubmitted && !isDataGapOnly && isManualOnly ? (
            <div className="draft-grid manual-draft-grid">
              <label className="wide-field">
                处理说明
                <textarea value={draft.businessNote} onChange={(event) => updateDraft(draft, { businessNote: event.target.value })} />
              </label>
              <label className="wide-field">
                责任人/确认说明
                <textarea value={draft.confirmerNote} onChange={(event) => updateDraft(draft, { confirmerNote: event.target.value })} />
              </label>
              <div className="manual-next-action">
                <span>后续动作</span>
                <p>{selected.suggestedAction}</p>
              </div>
            </div>
          ) : !isAlreadySubmitted && !isDataGapOnly ? (
            <div className="draft-grid">
              <FrequencyEditor
                title="现场检查"
                value={draft.onsite}
                inputRef={onsiteFrequencyRef}
                onChange={(value) => updateDraft(draft, { onsite: value })}
              />
              <FrequencyEditor
                title="非现场检查"
                value={draft.offsite}
                onChange={(value) => updateDraft(draft, { offsite: value })}
              />
              <label className="wide-field">
                业务说明
                <textarea value={draft.businessNote} onChange={(event) => updateDraft(draft, { businessNote: event.target.value })} />
              </label>
              <label className="wide-field">
                确认人说明
                <textarea value={draft.confirmerNote} onChange={(event) => updateDraft(draft, { confirmerNote: event.target.value })} />
              </label>
            </div>
          ) : null}
          {!isAlreadySubmitted && !isDataGapOnly ? (
            <RuleActionFooter
              helperText={footerHelperText}
              stale={simulationStale}
              onSaveDraft={() => void saveDraftOnly()}
              onSecondary={reviewMode === "suggestion" && draft.suggestionMeta && suggestion ? handleManualAdjust : undefined}
              secondaryLabel={reviewMode === "suggestion" && draft.suggestionMeta && suggestion ? "我要调整口径" : undefined}
              primaryLabel={primaryLabel}
              primaryDisabled={primaryDisabled}
              onPrimary={primaryAction}
            />
          ) : null}
          {!isAlreadySubmitted && simulation?.technicalRuleId === selected.technicalRuleId ? (
            <div className="draft-simulation-preview">
              <SimulationSummary simulation={simulation} />
            </div>
          ) : null}
        </div>
      ) : null}

      {active === "simulation" && simulation ? (
        <SimulationSummary simulation={simulation} />
      ) : null}

      {active === "submit" && submitResult ? (
        <div className="rule-panel-body">
          <div className={`submit-result ${submitResult.publishable ? "success" : "warn"}`}>
            <strong>{submitResult.publishable ? "已纳入正式排期规则，规则闸门已通过" : "已纳入正式排期规则，但仍有事项需处理"}</strong>
            <p>本次口径已纳入规则版本，后续生成排期将按新的业务口径判断。</p>
            {submitResult.blockers.length ? <p>{submitResult.blockers.join("；")}</p> : null}
          </div>
          <SimulationSummary simulation={submitResult.simulation} />
        </div>
      ) : null}
    </section>
  );
}

export function FrequencyEditor({
  title,
  value,
  inputRef,
  onChange
}: {
  title: string;
  value: FrequencyValue;
  inputRef?: { current: HTMLInputElement | null };
  onChange: (value: FrequencyValue) => void;
}) {
  const [count, setCount] = useState(frequencyCount(value));
  const [period, setPeriod] = useState<FrequencyValue["period"]>(frequencyPeriod(value));
  useEffect(() => {
    setCount(frequencyCount(value));
    setPeriod(frequencyPeriod(value));
  }, [value]);
  const commit = (nextCount = count, nextPeriod = period) => onChange(valueFromCountPeriod(nextCount, nextPeriod));
  return (
    <div className="frequency-editor">
      <span>{title}</span>
      <input
        className="search"
        min={0}
        ref={inputRef}
        type="number"
        value={count}
        onChange={(event) => {
          setCount(event.target.value);
          commit(event.target.value, period);
        }}
      />
      <select
        className="select"
        value={period}
        onChange={(event) => {
          const next = event.target.value as FrequencyValue["period"];
          setPeriod(next);
          commit(count, next);
        }}
      >
        <option value="year">每年</option>
        <option value="two_years">每两年</option>
      </select>
    </div>
  );
}

export function SimulationSummary({ simulation }: { simulation: RuleSimulationResult }) {
  const deltas = [
    ["待补口径", simulation.before.ruleGap, simulation.after.ruleGap, simulation.delta.ruleGap],
    ["现场任务", simulation.before.onsiteTasks, simulation.after.onsiteTasks, simulation.delta.onsiteTasks],
    ["非现场任务", simulation.before.offsiteTasks, simulation.after.offsiteTasks, simulation.delta.offsiteTasks],
    ["硬冲突", simulation.before.hardConflicts, simulation.after.hardConflicts, simulation.delta.hardConflicts],
    ["待人工", simulation.before.pendingManual, simulation.after.pendingManual, simulation.delta.pendingManual]
  ] as const;
  return (
    <div className="rule-panel-body">
      <div className="simulation-head">
        <strong>{simulation.publishable ? "试算结果可发布" : "试算仍存在发布前问题"}</strong>
        <span>{simulation.createdAt.slice(0, 19).replace("T", " ")}</span>
      </div>
      <div className="simulation-grid">
        {deltas.map(([label, before, after, delta]) => (
          <div className="simulation-metric" key={label}>
            <span>{label}</span>
            <strong>{before} → {after}</strong>
            <small>{delta > 0 ? `+${delta}` : delta}</small>
          </div>
        ))}
      </div>
      {simulation.blockers.length ? (
        <div className="issue-item warn">
          <div className="issue-head"><span>仍需处理</span><span>提示</span></div>
          <p>{simulation.blockers.join("；")}</p>
        </div>
      ) : null}
    </div>
  );
}

export function ImpactBadge({ item, count }: { item: BusinessRuleItem; count: number }) {
  const tone = item.publishImpact === "blocks_publish" ? "blocked" : item.publishImpact === "manual_needed" ? "needs_attention" : "ready";
  return (
    <span className={`gate-badge ${tone}`}>
      {item.publishImpact === "blocks_publish" ? <AlertTriangle size={14} /> : <Check size={14} />}
      {item.publishImpact === "blocks_publish" ? "阻断发布" : item.publishImpact === "manual_needed" ? "待人工" : "可发布"}
      {count ? ` · 命中${count}` : ""}
    </span>
  );
}

export function BusinessRuleOrdering({
  systemMap,
  orders,
  tagLibrary,
  impactForRule
}: {
  systemMap: RuleSystemMap;
  orders: BusinessRuleOrder[];
  tagLibrary: TagDefinition[];
  impactForRule: (item: BusinessRuleItem) => number;
}) {
  return (
    <div className="business-rule-list rule-map-business">
      <RuleMapStrip systemMap={systemMap} />
      {orders.map((order) => (
        <section className="business-rule-group" key={order.id}>
          <div className="business-group-head">
            <span>{order.order}</span>
            <div>
              <h3>{order.title}</h3>
              <p>{order.description}</p>
            </div>
          </div>
          <div className="business-rule-cards">
            {order.items.map((item) => {
              const evidence = evidenceForRule(item.technicalRuleId)[0];
              return (
                <article className={`business-rule-card ${item.publishImpact}`} key={`${order.id}-${item.id}`}>
                  <div className="business-rule-top">
                    <div>
                      <h4>{item.businessTitle}</h4>
                      <p>业务判断以制度依据、适用对象和排期影响为主。</p>
                    </div>
                    <ImpactBadge item={item} count={impactForRule(item)} />
                  </div>
                  <div className="rule-card-columns">
                    <div>
                      <span>当前状况</span>
                      <p>{item.businessCondition}</p>
                    </div>
                    <div>
                      <span>适用标签/字段</span>
                      <p>{(item.tagRefs?.length ? tagNamesByIds(item.tagRefs, tagLibrary) : ["未绑定标签"]).join(" / ")}</p>
                    </div>
                    <div>
                      <span>判断依据</span>
                      <p>{citationLabel(evidence)}</p>
                    </div>
                    <div>
                      <span>判断结果</span>
                      <p>{item.businessOutcome}</p>
                    </div>
                    <div>
                      <span>发布影响</span>
                      <p>{impactTypeLabel[item.impactType]} · {item.publishImpact === "blocks_publish" ? "阻断正式发布" : item.publishImpact === "manual_needed" ? "进入发布前待办" : "可执行"}</p>
                    </div>
                  </div>
                  <div className="rule-tags">
                    <span className="chip">{impactTypeLabel[item.impactType]}</span>
                    {(item.assignmentPriority ?? []).map((priority) => (
                      <span className="chip" key={`${item.id}-${priority}`}>{assignmentPriorityLabel[priority] ?? priority}</span>
                    ))}
                    {(item.tagRefs?.length ? tagNamesByIds(item.tagRefs, tagLibrary) : ["未绑定标签"]).map((tagName) => (
                      <span className="chip" key={tagName}>{tagName}</span>
                    ))}
                  </div>
                  <div className="rule-evidence-inline">
                    <strong>依据</strong>
                    <span>{evidence ? `${compactDocName(evidence.sourceDocument)} · ${shortCitation(evidence)}` : "待补充依据"}</span>
                  </div>
                  <details className="technical-detail">
                    <summary>查看业务审计说明</summary>
                    <span>{businessRuleLabel(item.technicalRuleId)}</span>
                  </details>
                </article>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

export function EvidenceLibraryView({
  evidence,
  orders,
  impactForRule,
  highlightIds = []
}: {
  evidence: RuleEvidence[];
  orders: BusinessRuleOrder[];
  impactForRule: (item: BusinessRuleItem) => number;
  highlightIds?: string[];
}) {
  const byEvidence = evidence.map((entry) => ({
    evidence: entry,
    rules: orders.flatMap((order) => order.items).filter((item) => item.evidenceRefs.includes(entry.id))
  }));
  return (
    <div className="evidence-library">
      {byEvidence.map(({ evidence: entry, rules }) => (
        <article className={`evidence-card ${highlightIds.includes(entry.id) ? "highlight" : ""}`} key={entry.id}>
          <div className="evidence-card-head">
            <div>
              <h3>{citationLabel(entry)}</h3>
              <p>{entry.sourceDocument}</p>
            </div>
            <span>{rules.length} 条规则引用</span>
          </div>
          <blockquote>{entry.sourceExcerpt}</blockquote>
          <p>{entry.interpretation}</p>
          <div className="chips">
            {rules.map((item) => (
              <span className={`chip ${item.publishImpact === "blocks_publish" ? "danger-chip" : ""}`} key={`${entry.id}-${item.id}`}>
                {item.businessTitle}
                {impactForRule(item) ? ` · ${impactForRule(item)}` : ""}
              </span>
            ))}
          </div>
        </article>
      ))}
    </div>
  );
}

export function TagLibraryView({
  tagLibrary,
  taxonomy,
  orders,
  projects,
  people,
  tagCoverage
}: {
  tagLibrary: TagDefinition[];
  taxonomy: TagTaxonomyNode[];
  orders: BusinessRuleOrder[];
  projects: Project[];
  people: Person[];
  tagCoverage: TagCoverageSummary;
}) {
  const ruleItems = orders.flatMap((order) => order.items);
  const tagById = new Map(tagLibrary.map((tag) => [tag.id, tag]));
  return (
    <div className="tag-taxonomy">
      <section className="tag-taxonomy-root">
        <div className="tag-taxonomy-head">
          <div>
            <h3>对象值关系标签配对</h3>
            <p>项目侧需求标签和人员侧供给标签围绕同一个业务对象闭合，供规则和排期解释使用。</p>
          </div>
          <span>项目覆盖 {tagCoverage.projectTagCoverageRate}% · 人员关系 {tagCoverage.personRelationshipCoverageRate}%</span>
        </div>
        <div className="relation-pair-list wide">
          {tagCoverage.relationPairs.slice(0, 18).map((pair) => (
            <div className={`relation-pair ${pair.status}`} key={`${pair.type}-${pair.objectId}`}>
              <span>{relationTypeLabel[pair.type]}{pair.type === "group" ? "（项目集团 ↔ 长期负责集团）" : ""}</span>
              <strong>{pair.objectName}</strong>
              <small>{relationStatusLabel[pair.status]} · 项目 {pair.projectCount} / 人员 {pair.personCount}</small>
              <p>{pair.projectTagCode ? "项目侧已维护" : "缺项目侧"} ↔ {pair.personTagCode ? "人员侧已维护" : "缺人员侧"}</p>
            </div>
          ))}
        </div>
      </section>
      {taxonomy.map((root) => (
        <section className="tag-taxonomy-root" key={root.id}>
          <div className="tag-taxonomy-head">
            <div>
              <h3>{root.title}</h3>
              <p>{root.description}</p>
            </div>
            <span>规则 {root.impact.ruleCount} · 项目 {root.impact.projectCount} · 人员 {root.impact.personCount}</span>
          </div>
          <div className="tag-category-grid">
            {root.children.map((category) => (
              <article className="tag-category-card" key={category.id}>
                <div className="tag-card-head">
                  <div>
                    <h3>{category.title}</h3>
                    <p>{category.description}</p>
                  </div>
                  <span>{category.impact.schedulerSteps.join(" / ") || "维护输入"}</span>
                </div>
                <div className="detail-grid mini">
                  <div><span>影响项目</span><strong>{category.impact.projectCount}</strong></div>
                  <div><span>影响人员</span><strong>{category.impact.personCount}</strong></div>
                  <div><span>关联规则</span><strong>{category.impact.ruleCount}</strong></div>
                  <div><span>标签项</span><strong>{category.tagIds.length}</strong></div>
                </div>
                <div className="tag-leaf-list">
                  {category.children.map((leaf) => {
                    const tag = tagById.get(leaf.tagIds[0]!);
                    const rules = ruleItems.filter((item) => item.tagRefs?.some((id) => leaf.tagIds.includes(id)));
                    return (
                      <div className="tag-leaf" key={leaf.id}>
                        <div>
                          <strong>{leaf.title}</strong>
                          <p>{tag?.description ?? "用于业务分类和排期判断"}</p>
                        </div>
                        <span>{leaf.impact.projectCount || leaf.impact.personCount || leaf.impact.ruleCount}</span>
                        <div className="tag-rule-popover">
                          <span>关联业务规则</span>
                          {(rules.length ? rules : []).slice(0, 4).map((rule) => (
                            <p key={`${leaf.id}-${rule.id}`}>{rule.businessTitle}</p>
                          ))}
                          {!rules.length ? <p>暂无规则引用，作为维护分类保留。</p> : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </article>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
