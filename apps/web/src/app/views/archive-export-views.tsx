"use client";

/**
 * 归档与导出两个只读视图。
 *
 * 归档管理正式排期的锁定状态，导出负责把方案落成台账文件；
 * 两者都只消费 run，不参与排期页的共享状态。
 */

import { labelMaps, type SchedulingRun } from "@inspection/domain";
import { AlertTriangle, Archive, Check, Copy, Download, FileDiff, FolderOpen, Table2 } from "lucide-react";
import { useMemo, useState } from "react";
import { projectStatus } from "../../lib/demo";
import { formatBusinessDateTime, officialRunName, runEditState, runStatusLabel } from "../labels";
import { type RouteState, type View, viewHref } from "../routing";
import { readableApiError } from "../rule-drafts";
import { MetricAction } from "../ui/primitives";
import { WorkspaceRequest } from "../workspace-client";

export function ArchiveView({
  runs,
  selectedRunId,
  onNavigate,
  request
}: {
  runs: SchedulingRun[];
  selectedRunId?: string;
  onNavigate: (view: View, params?: RouteState) => void;
  request: WorkspaceRequest;
}) {
  const [archivingId, setArchivingId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "success" | "warn" | "error"; text: string } | null>(null);
  const officialRuns = useMemo(
    () => [...runs].filter((run) => run.runType === "official").sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [runs]
  );
  const archivedCount = officialRuns.filter((run) => run.status === "archived").length;
  const editableCount = officialRuns.filter((run) => runEditState(run).editable).length;
  const lockedCount = officialRuns.length - editableCount;

  const archiveRun = async (run: SchedulingRun) => {
    if (run.status === "archived") {
      setMessage({ tone: "warn", text: "该排期已经归档" });
      return;
    }
    setArchivingId(run.id);
    setMessage(null);
    try {
      await request<SchedulingRun>(`/runs/${run.id}/archive`, { method: "POST" });
      setMessage({ tone: "success", text: "已归档，未超过最晚计划结束日前仍可继续编辑" });
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? readableApiError(error.message) : "归档失败，请稍后重试" });
    } finally {
      setArchivingId(null);
    }
  };

  return (
    <div className="stack">
      <section className="panel archive-hero-panel">
        <div className="section-title">
          <div>
            <h2>正式排期台账</h2>
            <span>只管理正式排期草案和历史方案；试算方案不进入归档</span>
          </div>
          <Archive size={18} color="#0f7578" />
        </div>
        <div className="archive-metrics">
          <div className="metric">
            <div className="metric-label">正式排期</div>
            <div className="metric-value">{officialRuns.length}</div>
          </div>
          <div className="metric">
            <div className="metric-label">已归档</div>
            <div className="metric-value">{archivedCount}</div>
          </div>
          <div className="metric good">
            <div className="metric-label">仍可编辑</div>
            <div className="metric-value">{editableCount}</div>
          </div>
          <div className={`metric ${lockedCount ? "warn" : ""}`}>
            <div className="metric-label">已锁定</div>
            <div className="metric-value">{lockedCount}</div>
          </div>
        </div>
        {message ? <div className={`action-message ${message.tone}`}>{message.text}</div> : null}
      </section>

      <section className="panel archive-list-panel">
        <div className="section-title">
          <div>
            <h2>排期列表</h2>
            <span>超过最晚计划结束日后自动锁定，只允许查看和导出</span>
          </div>
          <Table2 size={18} color="#0f7578" />
        </div>
        {officialRuns.length ? (
          <div className="table-wrap">
            <table className="archive-table">
              <thead>
                <tr>
                  <th>排期名称</th>
                  <th>状态</th>
                  <th>规模</th>
                  <th>待处理</th>
                  <th>最晚计划结束日</th>
                  <th>编辑状态</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {officialRuns.map((run, index) => {
                  const editState = runEditState(run);
                  const name = officialRunName(run, index);
                  return (
                    <tr className={selectedRunId === run.id ? "selected-row" : ""} key={run.id}>
                      <td>
                        <div className="project-name">{name}</div>
                        <div className="muted">生成时间 {formatBusinessDateTime(run.createdAt)}</div>
                      </td>
                      <td>
                        <span className={`chip ${run.status === "archived" ? "" : "success-chip"}`}>{runStatusLabel[run.status]}</span>
                      </td>
                      <td>
                        <div className="archive-cell-stack">
                          <strong>{run.audit.inputProjects} 项目</strong>
                          <span>{run.tasks.length} 任务</span>
                          <span>{labelMaps.planCycle[run.planCycle ?? "annual"]}</span>
                        </div>
                      </td>
                      <td>
                        <div className="archive-cell-stack">
                          <strong>{run.audit.pendingManual} 待人工</strong>
                          <span>{run.audit.hardConflicts} 硬冲突</span>
                          <span>{labelMaps.reviewStatus[run.reviewStatus ?? "needs_review"]}</span>
                        </div>
                      </td>
                      <td>{editState.latestEndDate ?? "无计划结束日"}</td>
                      <td>
                        <span className={`chip ${editState.editable ? "success-chip" : "warning-chip"}`}>
                          {editState.editable ? "可编辑" : "已锁定"}
                        </span>
                        <div className="muted">{editState.reason}</div>
                      </td>
                      <td>
                        <div className="archive-actions">
                          <button className="button" onClick={() => onNavigate("schedule", { run: run.id, section: "scheduleMatrix" })} type="button">
                            查看排期
                          </button>
                          <button className="button" disabled={!editState.editable} onClick={() => onNavigate("schedule", { run: run.id, section: "scheduleMatrix" })} type="button">
                            继续编辑
                          </button>
                          <button className="button" disabled={run.status === "archived" || archivingId === run.id} onClick={() => void archiveRun(run)} type="button">
                            {archivingId === run.id ? "归档中" : run.status === "archived" ? "已归档" : "归档"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty">暂无正式排期。准备完成后，可在首页生成正式排期草案。</div>
        )}
      </section>
    </div>
  );
}

export function ExportView({ run, onNavigate }: { run: SchedulingRun; onNavigate: (view: View, params?: RouteState) => void }) {
  const [exportStatus, setExportStatus] = useState<"idle" | "exporting" | "success" | "error">("idle");
  const [exportMessage, setExportMessage] = useState("按当前发布候选方案导出");
  const [exportFilePath, setExportFilePath] = useState<string | null>(null);
  const [exportFileName, setExportFileName] = useState<string | null>(null);
  const sheets = [
    { name: "发布摘要", note: "项目分类、任务数量、待人工和冲突概览", audience: "管理层", status: "核心" },
    { name: "正式排期", note: "执行主表：项目、检查形式、日期、负责人", audience: "执行团队", status: "核心" },
    { name: "项目规则说明", note: "每个项目的规则来源和处理原因", audience: "业务复核", status: "审计" },
    { name: "人员负荷", note: "负责人年度任务和月度分布", audience: "资源统筹", status: "审计" },
    { name: "异常与待人工", note: "待人工、未排入、冲突和建议动作", audience: "发布处理", status: "风险" },
    { name: "审计留痕", note: "规则判断、人工调整和处理说明", audience: "内控审计", status: "审计" },
    { name: "字段说明", note: "报告字段口径说明", audience: "数据口径", status: "说明" }
  ];
  const exportLabel = exportStatus === "exporting" ? "正在生成报告..." : exportStatus === "success" ? "已保存文件" : "导出 Excel";
  const runRoute = run.runType === "official" ? { run: run.id } : {};
  const exportUrl = `/api/export?runId=${encodeURIComponent(run.id)}`;

  const handleExport = (source = "排期报告包") => {
    if (exportStatus === "exporting") return;
    setExportStatus("exporting");
    setExportFilePath(null);
    setExportFileName(null);
    setExportMessage(`正在生成${source}，将保存到工作区 outputs 文件夹`);
    void (async () => {
      try {
        const response = await fetch(`/api/export/save?runId=${encodeURIComponent(run.id)}`, { method: "POST", cache: "no-store" });
        if (!response.ok) {
          let message = "导出失败，请稍后重试";
          try {
            const payload = await response.clone().json() as { error?: string };
            if (payload.error) message = payload.error;
          } catch {
            const text = await response.text();
            if (text) message = text;
          }
          throw new Error(message);
        }
        const payload = await response.json() as { fileName: string; filePath: string };
        setExportFileName(payload.fileName);
        setExportFilePath(payload.filePath);
        const anchor = document.createElement("a");
        anchor.href = `${exportUrl}&t=${Date.now()}`;
        anchor.download = `现场检查排期报告-${run.planPeriod.year}.xlsx`;
        anchor.rel = "noopener";
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        setExportStatus("success");
        setExportMessage(`已保存${source}，浏览器也已尝试下载`);
      } catch (error) {
        setExportStatus("error");
        setExportMessage(error instanceof Error ? readableApiError(error.message) : "后台数据不可用，无法导出当前方案");
      }
    })();
  };

  const exportFolder = exportFilePath?.split("/").slice(0, -1).join("/") ?? null;

  const copyExportPath = async () => {
    if (!exportFilePath) return;
    try {
      await navigator.clipboard.writeText(exportFilePath);
      setExportMessage("已复制完整文件路径");
    } catch {
      setExportMessage("复制失败，请手动选中路径复制");
    }
  };

  const revealExportFile = async () => {
    if (!exportFilePath) return;
    setExportMessage("正在打开文件所在位置");
    try {
      const response = await fetch("/api/export/reveal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filePath: exportFilePath })
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null) as { error?: string } | null;
        throw new Error(payload?.error ?? "无法打开所在文件夹");
      }
      setExportMessage("已在 Finder 中定位导出文件");
    } catch (error) {
      setExportMessage(error instanceof Error ? readableApiError(error.message) : "无法打开所在文件夹");
    }
  };

  return (
    <div className="export-grid">
      <section className="panel export-package-panel">
        <div className="section-title">
          <div>
            <h2>排期报告包</h2>
            <span>按当前发布候选方案导出：摘要、执行、规则、负荷、异常、留痕</span>
          </div>
          <div className="export-actions">
            <button className="button primary" disabled={exportStatus === "exporting"} onClick={() => handleExport()} type="button">
              {exportStatus === "success" ? <Check size={15} /> : exportStatus === "error" ? <AlertTriangle size={15} /> : <Download size={15} />}
              {exportLabel}
            </button>
            <span className={`export-feedback ${exportStatus}`} aria-live="polite">{exportMessage}</span>
          </div>
        </div>
        {exportFilePath ? (
          <div className="export-result-card" aria-live="polite">
            <div className="export-result-icon">
              <Check size={18} />
            </div>
            <div className="export-result-copy">
              <span>文件已保存到本地</span>
              <strong>{exportFileName ?? exportFilePath.split("/").at(-1)}</strong>
              <div className="export-location-grid">
                <span>保存位置</span>
                <code>{exportFolder}</code>
                <span>完整路径</span>
                <code>{exportFilePath}</code>
              </div>
            </div>
            <div className="export-result-actions">
              <button className="button primary" onClick={() => void revealExportFile()} type="button">
                <FolderOpen size={15} />
                打开所在文件夹
              </button>
              <button className="button" onClick={() => void copyExportPath()} type="button">
                <Copy size={15} />
                复制路径
              </button>
            </div>
          </div>
        ) : null}
        <div className="export-report-list">
          {sheets.map((sheet, index) => (
            <article className="export-report-row" key={sheet.name}>
              <span className="report-index">{String(index + 1).padStart(2, "0")}</span>
              <div className="report-copy">
                <div className="report-head">
                  <strong>{sheet.name}</strong>
                  <span className={`report-status ${sheet.status === "风险" ? "risk" : sheet.status === "核心" ? "core" : ""}`}>{sheet.status}</span>
                </div>
                <p>{sheet.note}</p>
                <div className="report-meta">
                  <span>{sheet.audience}</span>
                  <span>{labelMaps.planCycle[run.planCycle ?? "annual"]}</span>
                  <span>{labelMaps.reviewStatus[run.reviewStatus ?? "needs_review"]}</span>
                </div>
              </div>
              <button
                className="export-report-download"
                disabled={exportStatus === "exporting"}
                onClick={() => handleExport(sheet.name)}
                type="button"
                aria-label={`下载${sheet.name}报告包`}
              >
                <Download size={15} />
                下载
              </button>
            </article>
          ))}
        </div>
      </section>
      <section className="panel export-summary-panel">
        <div className="section-title">
          <h2>摘要口径</h2>
          <span>{labelMaps.planCycle[run.planCycle ?? "annual"]} · {labelMaps.reviewStatus[run.reviewStatus ?? "needs_review"]}</span>
        </div>
        <div className="audit-grid compact-grid padded">
          <MetricAction href={viewHref("projectInput", { projectStatus: "all", section: "projectTable" })} label="项目总数" onClick={(event) => { event.preventDefault(); onNavigate("projectInput", { projectStatus: "all", section: "projectTable" }); }} value={run.audit.inputProjects} />
          <MetricAction href={viewHref("projectInput", { projectStatus: "ready", section: "projectTable" })} label="纳入检查" onClick={(event) => { event.preventDefault(); onNavigate("projectInput", { projectStatus: "ready", section: "projectTable" }); }} tone="good" value={run.audit.inScope} />
          <MetricAction href={viewHref("projectInput", { projectStatus: "excluded", section: "projectTable" })} label="免检/不纳入" onClick={(event) => { event.preventDefault(); onNavigate("projectInput", { projectStatus: "excluded", section: "projectTable" }); }} value={run.audit.excluded} />
          <MetricAction href={viewHref("schedule", { ...runRoute, filter: "manual", section: "manualQueue" })} label="待人工" onClick={(event) => { event.preventDefault(); onNavigate("schedule", { ...runRoute, filter: "manual", section: "manualQueue" }); }} tone={run.audit.pendingManual ? "warn" : "good"} value={run.audit.pendingManual} />
        </div>
        <div className="decision-list">
          <div className="decision-item">
            <div className="decision-head"><span>摘要不写发布结论</span><FileDiff size={15} /></div>
            <p>摘要页只做分类统计和排期概览；发布状态留在产品页处理中心。</p>
          </div>
        </div>
      </section>
    </div>
  );
}
