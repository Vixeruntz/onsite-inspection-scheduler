"use client";

import type { SchedulingRun } from "@inspection/domain";
import { DEFAULT_ONSITE_PER_WEEK, availableWeeks, diffRuns } from "@inspection/scheduler";
import { BarChart3, Play, RefreshCw, Users } from "lucide-react";
import { peopleCapacity } from "../../lib/demo";
import type { RouteState, View } from "../routing";
import { checkTypeText, isManualTask, scheduleDiffKindLabel, taskStatusLabel } from "../labels";

/**
 * 人员负荷、试算对比、任务执行三个只读视图。
 *
 * 它们不依赖排期页的共享状态，是从 page.tsx 里最先能安全拆出来的一批。
 */

/** 年度现场容量 = 全年可用完整工作周 × 每周可承接的检查数。 */
export const annualOnsiteCapacity = (year = 2026) => availableWeeks(year).length * DEFAULT_ONSITE_PER_WEEK;

export function PeopleView({ run }: { run: SchedulingRun }) {
  const rows = peopleCapacity(run);
  // 此前这里写死按 44 周测算，即假设一次检查独占一个整周。业务确认的口径是
  // 每人每周 2 个，按 44 周算会把负荷显示成实际的两倍。
  const capacity = annualOnsiteCapacity(run.planPeriod.year);

  return (
    <div className="capacity-grid">
      <section className="panel">
        <div className="section-title">
          <div>
            <h2>全队产能条</h2>
            <span>
              现场容量按 {availableWeeks(run.planPeriod.year).length} 个可用整周 × 每周 {DEFAULT_ONSITE_PER_WEEK} 个 ={" "}
              {capacity} 次测算
            </span>
          </div>
          <Users size={18} color="#0f7578" />
        </div>
        <div className="capacity-list">
          {rows.map((row) => {
            const pct = Math.round((row.onsite / capacity) * 100);
            return (
              <div className="capacity-row" key={row.name}>
                <strong>{row.name}</strong>
                <div className="bar">
                  <div
                    className={`bar-fill ${pct >= 100 ? "bad" : pct >= 80 ? "warn" : ""}`}
                    style={{ width: `${Math.min(100, pct)}%` }}
                  />
                </div>
                <span className="muted">{pct}%</span>
              </div>
            );
          })}
        </div>
      </section>
      <section className="panel">
        <div className="section-title">
          <div>
            <h2>月度负荷热力</h2>
            <span>人 × 12 月现场任务数</span>
          </div>
          <BarChart3 size={18} color="#0f7578" />
        </div>
        <div className="heatmap">
          <span className="heat-label">负责人</span>
          {Array.from({ length: 12 }, (_, index) => (
            <span className="heat-cell" key={index}>
              {index + 1}
            </span>
          ))}
          {rows.map((row) => (
            <div style={{ display: "contents" }} key={row.name}>
              <span className="heat-label">{row.name}</span>
              {row.months.map((value, index) => (
                <span
                  className={`heat-cell level-${value >= 4 ? 3 : value >= 2 ? 2 : value >= 1 ? 1 : 0}`}
                  key={index}
                >
                  {value || ""}
                </span>
              ))}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

export function WhatIfView({ run, assetRun }: { run: SchedulingRun; assetRun: SchedulingRun }) {
  const runDiff = diffRuns(run, assetRun);
  return (
    <div className="diff-grid">
      <section className="panel">
        <div className="section-title">
          <div>
            <h2>试算方案对比</h2>
            <span>按样表维护人排期 → 按资产部 7 人池排期</span>
          </div>
          <button className="button primary">
            <Play size={15} />
            试算
          </button>
        </div>
        <div className="audit-grid compact-grid padded">
          <div className="metric">
            <div className="metric-label">当前现场</div>
            <div className="metric-value">{run.audit.onsiteTasks}</div>
          </div>
          <div className="metric">
            <div className="metric-label">试算现场</div>
            <div className="metric-value">{assetRun.audit.onsiteTasks}</div>
          </div>
          <div className={`metric ${assetRun.audit.hardConflicts ? "bad" : "good"}`}>
            <div className="metric-label">阻断冲突</div>
            <div className="metric-value">{assetRun.audit.hardConflicts}</div>
          </div>
          <div className={`metric ${assetRun.audit.ruleGap ? "bad" : "good"}`}>
            <div className="metric-label">待补口径</div>
            <div className="metric-value">{assetRun.audit.ruleGap}</div>
          </div>
        </div>
      </section>
      <section className="panel">
        <div className="section-title">
          <h2>差异项目</h2>
          <span>{runDiff.length} 项</span>
        </div>
        <div className="decision-list">
          {runDiff.slice(0, 8).map((item, index) => (
            <div className="decision-item" key={`${item.projectId}-${index}`}>
              <div className="decision-head">
                <span>{item.projectName}</span>
                <span>{scheduleDiffKindLabel(item.kind)}</span>
              </div>
              <p>{item.reason}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

export function TasksView({ run, onNavigate }: { run: SchedulingRun; onNavigate: (view: View, params?: RouteState) => void }) {
  // 执行追踪是发布后的任务台账。还没确认的任务谈不上「执行」，它们属于排期方案页。
  // 此前这里把它们和已排期任务混在一张只读表里，用户看到「待人工确认」却无处可点。
  const pendingManual = run.tasks.filter(isManualTask);

  return (
    <section className="panel">
      <div className="section-title">
        <div>
          <h2>任务执行</h2>
          <span>{run.tasks.length} 条检查任务</span>
        </div>
        <RefreshCw size={18} color="#0f7578" />
      </div>

      {pendingManual.length ? (
        <button
          className="action-message warn tasks-pending-banner"
          onClick={() => onNavigate("schedule", { filter: "manual", section: "manualQueue" })}
          type="button"
        >
          本方案还有 {pendingManual.length} 项待人工确认，尚未纳入执行。点击去排期方案处理。
        </button>
      ) : null}

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>客户 / 项目</th>
              <th>检查形式</th>
              <th>负责人</th>
              <th>建议时间</th>
              <th>状态</th>
            </tr>
          </thead>
          <tbody>
            {run.tasks.map((task) => {
              const pending = isManualTask(task);
              return (
                <tr
                  className={pending ? "row-actionable" : ""}
                  key={task.id}
                  onClick={pending ? () => onNavigate("schedule", { filter: "manual", project: task.projectId, task: task.id, section: "manualQueue" }) : undefined}
                  title={pending ? "点击去排期方案确认这条任务" : undefined}
                >
                  <td>{task.projectName}</td>
                  <td>{checkTypeText(task.checkType)}</td>
                  <td>{task.assigneeName ?? "待人工确认"}</td>
                  <td>{task.scheduledDate ? `${task.scheduledDate}~${task.endDate?.slice(5)}` : "待人工确认"}</td>
                  <td>
                    <span className={`chip ${pending ? "warning-chip" : ""}`}>
                      {pending ? "待确认 · 未纳入执行" : taskStatusLabel[task.status]}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
