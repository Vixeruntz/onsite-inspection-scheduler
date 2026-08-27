"use client";

/**
 * 跨视图复用的展示原子：可点击指标、状态点、闸门徽标、问题清单、审计条、标签选择器。
 *
 * 这些组件不持有业务状态，只负责把「结论 + 去哪儿改」画出来，
 * 因此各个视图可以直接复用，而不必各自复制一套样式与语义。
 */

import { type DecisionResult, type PlanningYearWorkspace, type ReadinessGate, type SchedulingRun, type TagDefinition } from "@inspection/domain";
import { type RuleSystemMap } from "@inspection/domain";
import { AlertTriangle, Check, Lock, X } from "lucide-react";
import { projectStatus, statusLabel } from "../../lib/demo";
import { type RouteState, type View, viewHref } from "../routing";
import { personTagOptions, projectTagOptions, ruleTagOptions } from "../tags";
import type { ProjectTodo } from "../plan-status";

export const statusIcon = {
  pass: Check,
  warn: AlertTriangle,
  block: X,
  excluded: Lock
} as const;


// 规则操作面板的本地状态：URL 里只有四种面板，"submit" 是提交中的过渡态。

export function ViewAction({
  view,
  params,
  onNavigate,
  className = "button",
  title,
  children
}: {
  view: View;
  params?: RouteState;
  onNavigate: (view: View, params?: RouteState) => void;
  className?: string;
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <a
      className={className}
      href={viewHref(view, params)}
      title={title}
      onClick={(event) => {
        event.preventDefault();
        onNavigate(view, params);
      }}
    >
      {children}
    </a>
  );
}

export type MetricTone = "" | "good" | "bad" | "warn";

export function scrollToSectionElement(element: HTMLElement | null | undefined) {
  if (!element || typeof window === "undefined") return;
  window.setTimeout(() => {
    element.scrollIntoView({ block: "start", behavior: "smooth" });
    element.classList.add("section-focus-highlight");
    window.setTimeout(() => element.classList.remove("section-focus-highlight"), 1400);
  }, 0);
}

export function MetricAction({
  label,
  value,
  tone = "",
  active = false,
  title,
  href,
  onClick,
  className = ""
}: {
  label: string;
  value: number | string;
  tone?: MetricTone;
  active?: boolean;
  title?: string;
  href?: string;
  onClick?: (event: React.MouseEvent<HTMLElement>) => void;
  className?: string;
}) {
  const metricClassName = `metric metric-action ${tone} ${active ? "active" : ""} ${className}`.trim();
  const content = (
    <>
      <div className="metric-label">{label}</div>
      <div className="metric-value">{value}</div>
    </>
  );
  if (href) {
    return (
      <a className={metricClassName} href={href} onClick={onClick as ((event: React.MouseEvent<HTMLAnchorElement>) => void) | undefined} title={title}>
        {content}
      </a>
    );
  }
  return (
    <button aria-pressed={active} className={metricClassName} onClick={onClick as ((event: React.MouseEvent<HTMLButtonElement>) => void) | undefined} title={title} type="button">
      {content}
    </button>
  );
}



export function StatusDot({ result }: { result: DecisionResult }) {
  const Icon = statusIcon[result];
  return (
    <span className={`status-dot ${result}`} title={statusLabel[result]}>
      <Icon size={15} />
    </span>
  );
}

export function GateBadge({ gate }: { gate: ReadinessGate }) {
  return (
    <span className={`gate-badge ${gate.status}`}>
      {gate.passed ? <Check size={14} /> : <AlertTriangle size={14} />}
      {gate.status === "ready" ? "已就绪" : gate.status === "blocked" ? "待处理" : gate.status === "not_started" ? "未开始" : "待处理"}
    </span>
  );
}

export function IssueList({ issues, emptyText = "暂无需要处理的问题" }: { issues: PlanningYearWorkspace["ruleReport"]["issues"]; emptyText?: string }) {
  if (!issues.length) {
    return <div className="empty compact">{emptyText}</div>;
  }
  return (
    <div className="issue-list">
      {issues.map((issue) => (
        <div className={`issue-item ${issue.severity}`} key={issue.id}>
          <div className="issue-head">
            <span>{issue.title}</span>
            <span>{issue.severity === "block" ? "待处理" : issue.severity === "warn" ? "提示" : "信息"}</span>
          </div>
          <p>{issue.message}</p>
          <p>{issue.suggestedAction}</p>
        </div>
      ))}
    </div>
  );
}

export function AuditStrip({ run, onNavigate }: { run: SchedulingRun; onNavigate: (view: View, params?: RouteState) => void }) {
  const metrics: Array<{ label: string; value: number; tone: MetricTone; target: { view: View; params?: RouteState } }> = [
    { label: "输入项目", value: run.audit.inputProjects, tone: "", target: { view: "projectInput", params: { projectStatus: "all", section: "projectTable" } } },
    { label: "入池", value: run.audit.inScope, tone: "good", target: { view: "projectInput", params: { projectStatus: "ready", section: "projectTable" } } },
    { label: "排除", value: run.audit.excluded, tone: "", target: { view: "projectInput", params: { projectStatus: "excluded", section: "projectTable" } } },
    { label: "现场任务", value: run.audit.onsiteTasks, tone: "", target: { view: "tasks" } },
    { label: "非现场", value: run.audit.offsiteTasks, tone: "", target: { view: "tasks" } },
    { label: "待补全", value: run.audit.ruleGap, tone: run.audit.ruleGap ? "bad" : "good", target: { view: "rulesInput", params: { section: "ruleIssues" } } },
    { label: "硬冲突", value: run.audit.hardConflicts, tone: run.audit.hardConflicts ? "bad" : "good", target: { view: "schedule", params: { filter: "issues", section: "scheduleMatrix" } } },
    { label: "待人工", value: run.audit.pendingManual, tone: run.audit.pendingManual ? "warn" : "good", target: { view: "schedule", params: { filter: "manual", section: "manualQueue" } } }
  ];
  return (
    <div className="audit-grid">
      {metrics.map((metric) => (
        <MetricAction
          href={viewHref(metric.target.view, metric.target.params)}
          key={metric.label}
          label={metric.label}
          onClick={(event) => {
            event.preventDefault();
            onNavigate(metric.target.view, metric.target.params);
          }}
          tone={metric.tone}
          value={metric.value}
        />
      ))}
    </div>
  );
}

export function TagSelector({
  scope,
  tagLibrary,
  selected,
  onChange,
  hiddenCategories = []
}: {
  scope: "project" | "person" | "rule";
  tagLibrary: TagDefinition[];
  selected: string[];
  onChange: (tagIds: string[]) => void;
  hiddenCategories?: Array<TagDefinition["category"]>;
}) {
  const hiddenCategorySet = new Set(hiddenCategories);
  const options = (scope === "project" ? projectTagOptions(tagLibrary) : scope === "person" ? personTagOptions(tagLibrary) : ruleTagOptions(tagLibrary))
    .filter((tag) => !hiddenCategorySet.has(tag.category));
  const selectedSet = new Set(selected);
  const toggle = (tag: TagDefinition) => {
    const withoutSameGroup = tag.exclusiveGroup
      ? selected.filter((id) => {
          const current = tagLibrary.find((item) => item.id === id);
          return current?.exclusiveGroup !== tag.exclusiveGroup;
        })
      : selected;
    const next = selectedSet.has(tag.id)
      ? selected.filter((id) => id !== tag.id)
      : [...withoutSameGroup, tag.id];
    onChange([...new Set(next)]);
  };

  return (
    <div className="tag-picker">
      {options.map((tag) => (
        <button
          className={`tag-option ${selectedSet.has(tag.id) ? "active" : ""}`}
          key={tag.id}
          type="button"
          onClick={() => toggle(tag)}
        >
          {tag.name}
        </button>
      ))}
    </div>
  );
}

export function RuleMapStrip({ systemMap, compact = false }: { systemMap: RuleSystemMap; compact?: boolean }) {
  return (
    <div className={`rule-map-strip ${compact ? "compact" : ""}`}>
      {systemMap.steps.map((step) => (
        <article className="rule-map-step" key={step.id}>
          <div className="rule-map-step-head">
            <span>{step.order}</span>
            <strong>{step.title}</strong>
          </div>
          <div className="rule-map-columns">
            <div>
              <span>{step.currentStateTitle}</span>
              <p>{step.currentState}</p>
            </div>
            <div>
              <span>{step.judgmentBasisTitle}</span>
              <p>{step.judgmentBasis}</p>
            </div>
            <div>
              <span>{step.decisionResultTitle}</span>
              <p>{step.decisionResult}</p>
            </div>
          </div>
        </article>
      ))}
    </div>
  );
}

/**
 * 「待处理事项」单元格。项目维护页的项目表和排期页的项目矩阵共用同一个，
 * 保证两处对同一个项目给出完全一致的结论和落点。
 */
export function ProjectTodoCell({
  todo,
  onNavigate
}: {
  todo: ProjectTodo;
  onNavigate: (view: View, params?: RouteState) => void;
}) {
  const toneClass =
    todo.tone === "block" ? "danger-chip" : todo.tone === "warn" ? "warning-chip" : todo.tone === "good" ? "success-chip" : "";

  return (
    <div className="project-todo-cell">
      <span className={`chip ${toneClass}`}>{todo.label}</span>
      <span className="muted project-todo-detail">{todo.detail}</span>
      {todo.owner ? <span className="muted project-todo-owner">确认人：{todo.owner}</span> : null}
      {todo.actions.length ? (
        <div className="chips">
          {todo.actions.map((action) => (
            <button
              className="chip chip-button"
              key={action.text}
              onClick={() => onNavigate(action.target.view, action.target.params)}
              type="button"
            >
              {action.text}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
