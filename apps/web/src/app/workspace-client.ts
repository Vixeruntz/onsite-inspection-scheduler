"use client";

import type {
  BusinessRuleOrder,
  IssueBoard,
  Person,
  PlanCycle,
  PlanningYearWorkspace,
  Project,
  RuleDecisionDraft,
  RuleRegistryGroup,
  RuleRegistryItem,
  RuleSimulationResult,
  RuleSuggestionBatch,
  RuleEvidence,
  RuleSystemMap,
  SchedulingRun,
  TagCoverageSummary,
  TagDefinition,
  TagTaxonomyNode
} from "@inspection/domain";
import {
  businessRuleOrders as fallbackBusinessRuleOrders,
  createIssueBoard,
  createRuleSystemMap,
  createTagCoverageSummary,
  createTagTaxonomy,
  evidenceForRule,
  evidenceLibrary as fallbackEvidenceLibrary
} from "@inspection/scheduler";
import { useEffect, useState } from "react";
import { workspace as fallbackWorkspace } from "../lib/demo";
import { runStatusLabel } from "./labels.js";
import { viewMetaBase, type View } from "./routing.js";
import { workspaceLoadFailure } from "./workspace-load.js";

/**
 * 工作区数据接入层：类型、离线兜底数据和取数 hook。
 *
 * 后端不可用时用 fallback 渲染一份只读的演示工作区，页面不会白屏；
 * 这一层把「数据从哪来」和「界面怎么画」分开。
 */

export type WorkspaceSummary = {
  projects: Project[];
  people: Person[];
  currentRun: SchedulingRun;
  publishCandidateRun: SchedulingRun;
  asset7Run: SchedulingRun;
  officialRuns: SchedulingRun[];
  ruleset: unknown;
  planningYear: PlanningYearWorkspace;
  tagLibrary: TagDefinition[];
  businessRuleOrders: BusinessRuleOrder[];
  evidenceLibrary: RuleEvidence[];
  ruleRegistry: RuleRegistryItem[];
  ruleRegistryGroups: RuleRegistryGroup[];
  ruleSystemMap: RuleSystemMap;
  tagTaxonomy: TagTaxonomyNode[];
  ruleDrafts: RuleDecisionDraft[];
  latestRuleSimulation: RuleSimulationResult | null;
  latestRuleSuggestionBatch: RuleSuggestionBatch | null;
  tagCoverageSummary: TagCoverageSummary;
  issueBoard: IssueBoard;
};

export type WorkspaceRequest = <T = unknown>(path: string, options?: RequestInit) => Promise<T>;

export type GenerationState = {
  open: boolean;
  status: "idle" | "running" | "success" | "error";
  step: number;
  planCycle: PlanCycle;
  result: SchedulingRun | null;
  error: string | null;
};

export const generationSteps = ["确认准备状态", "计算排期方案", "生成完成"];
export const planCycleUi: Record<PlanCycle, { title: string; button: string; helper: string }> = {
  annual: {
    title: "年度检查计划",
    button: "生成年度检查计划",
    helper: "每年1月结合上年度项目资料生成，外部/协同B原则上含1次非现场。"
  },
  q1_new: {
    title: "一季度新增项目计划",
    button: "生成一季度新增计划",
    helper: "当年4月生成，覆盖授信开始日在1-3月的新增项目。"
  },
  h1_new: {
    title: "上半年新增项目计划",
    button: "生成上半年新增计划",
    helper: "当年7月生成，覆盖授信开始日在1-6月且未进入一季度计划的新增项目。"
  }
};

export const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

export const fallbackRuleRegistry = (): RuleRegistryItem[] =>
  Array.from(
    new Map(fallbackBusinessRuleOrders.flatMap((order) => order.items).map((item) => [item.technicalRuleId, item])).values()
  )
    .sort((a, b) => a.order - b.order)
    .map((item) => {
      const evidence = evidenceForRule(item.technicalRuleId);
      const isDataGap = item.technicalRuleId === "P5";
      const authorityType: RuleRegistryItem["authorityType"] = item.publishImpact === "can_publish" ? "policy_compiled" : "system_builtin";
      const status: RuleRegistryItem["status"] = item.publishImpact === "can_publish" ? "effective" : isDataGap ? "pending_data" : "pending_action";
      return {
        id: item.id,
        order: item.order,
        technicalRuleId: item.technicalRuleId,
        businessTitle: item.businessTitle,
        businessCondition: item.businessCondition,
        businessOutcome: item.businessOutcome,
        businessOrderGroup: item.businessOrderGroup,
        evidenceLabels: evidence.map((entry) => entry.policyCitation?.citationLabel ?? entry.sourceParagraph),
        authorityType,
        authorityLabel: authorityType === "policy_compiled" ? "制度已编制" : "系统内置",
        authorityDetail: evidence.map((entry) => entry.policyCitation?.citationLabel ?? entry.sourceParagraph).join("；"),
        status,
        statusLabel: status === "effective" ? "已生效" : status === "pending_data" ? "待补数据" : "待补口径",
        affectedProjectCount: 0,
        publishImpact: item.publishImpact,
        impactType: item.impactType,
        onsite: null,
        offsite: null,
        confirmerName: null,
        confirmerNote: null,
        confirmedAt: null,
        rulesetVersion: "1.0.0",
        tagRefs: item.tagRefs
      };
    });

export const ruleRegistryStatusSummary = (items: RuleRegistryItem[]): RuleRegistryGroup["statusSummary"] => ({
  total: items.length,
  effective: items.filter((item) => item.status === "effective").length,
  pendingAction: items.filter((item) => item.status === "pending_action").length,
  pendingData: items.filter((item) => item.status === "pending_data").length,
  draft: items.filter((item) => item.status === "draft").length,
  simulated: items.filter((item) => item.status === "simulated").length,
  manualConfirmed: items.filter((item) => item.status === "manual_confirmed").length
});

export const ruleRegistryGroupPrimaryStatus = (items: RuleRegistryItem[]): RuleRegistryGroup["primaryStatus"] => {
  const summary = ruleRegistryStatusSummary(items);
  if (summary.pendingData > 0) return "needs_data";
  if (summary.draft > 0 || summary.simulated > 0) return "in_progress";
  if (summary.pendingAction > 0) return "needs_action";
  return "ready";
};

export const createFallbackRuleRegistryGroups = (registry = fallbackRuleRegistry()): RuleRegistryGroup[] => {
  const registryByRule = new Map(registry.map((item) => [item.technicalRuleId, item]));
  const assignedRuleIds = new Set<string>();
  return fallbackBusinessRuleOrders.map((group) => {
    const groupRegistryItems = group.items
      .map((item) => registryByRule.get(item.technicalRuleId))
      .filter((item): item is RuleRegistryItem => Boolean(item));
    const isUnquantifiedSummary = group.id === "G7";
    const displayItems = isUnquantifiedSummary
      ? []
      : groupRegistryItems.filter((item) => {
          if (assignedRuleIds.has(item.technicalRuleId)) return false;
          assignedRuleIds.add(item.technicalRuleId);
          return true;
        });
    const summaryItems = isUnquantifiedSummary ? groupRegistryItems : displayItems;
    return {
      id: group.id,
      order: group.order,
      title: group.title,
      description: group.description,
      items: displayItems.sort((a, b) => a.order - b.order),
      statusSummary: ruleRegistryStatusSummary(summaryItems),
      affectedProjectCount: summaryItems.reduce((total, item) => total + item.affectedProjectCount, 0),
      primaryStatus: ruleRegistryGroupPrimaryStatus(summaryItems)
    };
  });
};

export const fallbackSummary: WorkspaceSummary = {
  projects: fallbackWorkspace.projects,
  people: fallbackWorkspace.people,
  currentRun: fallbackWorkspace.currentRun,
  publishCandidateRun: fallbackWorkspace.currentRun,
  asset7Run: fallbackWorkspace.asset7Run,
  officialRuns: [fallbackWorkspace.currentRun],
  ruleset: {},
  planningYear: fallbackWorkspace.planningYear,
  tagLibrary: fallbackWorkspace.tagLibrary,
  businessRuleOrders: fallbackBusinessRuleOrders,
  evidenceLibrary: fallbackEvidenceLibrary,
  ruleRegistry: fallbackRuleRegistry(),
  ruleRegistryGroups: createFallbackRuleRegistryGroups(),
  ruleSystemMap: createRuleSystemMap({
    projects: fallbackWorkspace.projects,
    people: fallbackWorkspace.people,
    run: fallbackWorkspace.currentRun,
    tagLibrary: fallbackWorkspace.tagLibrary
  }),
  tagTaxonomy: createTagTaxonomy({
    projects: fallbackWorkspace.projects,
    people: fallbackWorkspace.people,
    run: fallbackWorkspace.currentRun,
    tagLibrary: fallbackWorkspace.tagLibrary
  }),
  ruleDrafts: [],
  latestRuleSimulation: null,
  latestRuleSuggestionBatch: null,
  tagCoverageSummary: createTagCoverageSummary({
    projects: fallbackWorkspace.projects,
    people: fallbackWorkspace.people,
    run: fallbackWorkspace.currentRun,
    tagLibrary: fallbackWorkspace.tagLibrary
  }),
  issueBoard: createIssueBoard({
    run: fallbackWorkspace.currentRun,
    projects: fallbackWorkspace.projects,
    ruleDrafts: []
  })
};

export const apiBase = process.env.NEXT_PUBLIC_API_BASE_URL ?? "/api/backend";

export const workspaceUrl = (path: string) => `${apiBase}${path}`;

export const getViewMeta = (view: View, run: SchedulingRun) =>
  view === "schedule"
    ? {
        title: run.status === "archived" ? "排期方案 · 归档方案" : run.runType === "official" ? "排期方案 · 正式草案" : "排期方案 · 当前草案",
        subtitle: `${run.planPeriod.year} 年度检查安排｜${runStatusLabel[run.status] ?? "草案待确认"}`
      }
    : viewMetaBase[view];

export const useWorkspaceSummary = () => {
  const [data, setData] = useState<WorkspaceSummary>(fallbackSummary);
  // 操作人标识：归属而非鉴权。共享口令认不出人，这一栏让审计留痕至少记下是谁做的。
  // 接入企业身份后把来源换成登录态即可，链路不变。
  const [operator, setOperator] = useState("");
  useEffect(() => {
    if (typeof window === "undefined") return;
    setOperator(window.localStorage.getItem("inspection.operator") ?? "");
  }, []);
  const updateOperator = (next: string) => {
    setOperator(next);
    if (typeof window !== "undefined") window.localStorage.setItem("inspection.operator", next);
  };
  const [loading, setLoading] = useState(true);
  const [needsPassword, setNeedsPassword] = useState(false);
  const [message, setMessage] = useState("正在连接后台业务数据");

  const refresh = async () => {
    try {
      const response = await fetch(workspaceUrl("/workspace"), { cache: "no-store" });
      if (!response.ok) {
        if (workspaceLoadFailure(response.status) === "needsPassword") {
          setNeedsPassword(true);
          setMessage("需要输入共享口令后才能查看工作区");
          return;
        }
        throw new Error(`workspace ${response.status}`);
      }
      setNeedsPassword(false);
      const next = (await response.json()) as WorkspaceSummary;
      setData({
        ...next,
        publishCandidateRun: next.publishCandidateRun ?? next.currentRun,
        asset7Run: next.asset7Run ?? next.currentRun,
        officialRuns: next.officialRuns ?? [next.currentRun],
        tagLibrary: next.tagLibrary ?? fallbackSummary.tagLibrary,
        businessRuleOrders: next.businessRuleOrders ?? fallbackBusinessRuleOrders,
        evidenceLibrary: next.evidenceLibrary ?? fallbackEvidenceLibrary,
        ruleRegistry: next.ruleRegistry ?? fallbackRuleRegistry(),
        ruleRegistryGroups: next.ruleRegistryGroups ?? createFallbackRuleRegistryGroups(next.ruleRegistry ?? fallbackRuleRegistry()),
        ruleSystemMap: next.ruleSystemMap ?? fallbackSummary.ruleSystemMap,
        tagTaxonomy: next.tagTaxonomy ?? fallbackSummary.tagTaxonomy,
        ruleDrafts: next.ruleDrafts ?? [],
        latestRuleSimulation: next.latestRuleSimulation ?? null,
        latestRuleSuggestionBatch: next.latestRuleSuggestionBatch ?? null,
        tagCoverageSummary: next.tagCoverageSummary ?? fallbackSummary.tagCoverageSummary,
        issueBoard: next.issueBoard ?? createIssueBoard({
          run: next.publishCandidateRun ?? next.currentRun,
          projects: next.projects ?? fallbackSummary.projects,
          ruleDrafts: next.ruleDrafts ?? []
        })
      });
      setMessage("已连接最新业务数据");
    } catch {
      setNeedsPassword(false);
      setData(fallbackSummary);
      setMessage("后台数据暂不可用，当前显示内置测试数据");
    } finally {
      setLoading(false);
    }
  };

  const logout = async () => {
    await fetch("/api/session", { method: "DELETE" });
    setNeedsPassword(true);
    setMessage("已登出，请重新输入共享口令");
  };

  const request = async <T = unknown,>(path: string, options: RequestInit = {}) => {
    const isFormData = typeof FormData !== "undefined" && options.body instanceof FormData;
    const headers = new Headers(options.headers as HeadersInit | undefined);
    if (!isFormData && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    // HTTP 头按 latin-1 传输，中文姓名直接写入会变成乱码，因此百分号编码。服务端解回来。
    if (operator) headers.set("x-operator", encodeURIComponent(operator));
    const response = await fetch(workspaceUrl(path), { ...options, headers });
    if (!response.ok) {
      if (workspaceLoadFailure(response.status) === "needsPassword") setNeedsPassword(true);
      const text = await response.text();
      throw new Error(text || `请求失败 ${response.status}`);
    }
    const text = await response.text();
    const payload = text ? JSON.parse(text) as T : undefined as T;
    await refresh();
    return payload;
  };

  useEffect(() => {
    void refresh();
  }, []);

  return { data, loading, needsPassword, message, refresh, request, logout, operator, updateOperator };
};

