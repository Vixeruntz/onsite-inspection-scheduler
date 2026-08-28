"use client";

/**
 * 首页（年度检查准备）。
 *
 * 从 page.tsx 搬过来的：其他视图都在 views/ 下，page.tsx 本该只是外壳
 * （阶段 6.1 拆分就是为这个）。直接触发是 Next.js 不允许 page.tsx 有额外具名导出——
 * 而首页此前零测试覆盖，要给它加冒烟测试就必须能导出组件。
 */

import { type IssueBoard, type PlanCycle, type PlanningYearWorkspace, type Person, type Project, type RuleSystemMap, type SchedulingRun, type TagCoverageSummary } from "@inspection/domain";
import { AlertTriangle, ChevronRight, Database, FlaskConical, ListFilter, ShieldCheck, Sparkles } from "lucide-react";
import { useEffect, useRef } from "react";
import { buildReleaseTodos, projectInfoComplete, releaseStatus, releaseTodoGroups } from "../plan-status";
import { gateTone, poolLabels, ruleSetBusinessLabel } from "../labels";
import { type RouteState, type View, viewHref } from "../routing";
import { GateBadge, MetricAction, RuleMapStrip, ViewAction, scrollToSectionElement } from "../ui/primitives";
import { planCycleUi, type WorkspaceRequest } from "../workspace-client";

/** 首页每组待办最多铺开几条。其余折起来——真实数据有 74 条待人工确认。 */
const TODO_PREVIEW_LIMIT = 3;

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
          /*
            每组最多铺开三条，其余折成一行「还有 N 项」。

            此前是全量 items.map：本机 18 条待办就把这个面板撑到 2676px，
            而真实数据有 74 条待人工确认——首页会变成一条走不完的长廊，
            用户反而找不到最要紧的那几件事。
            同类待办的落点是同一个页面，点「查看全部」过去逐条处理即可。
          */
          const shown = items.slice(0, TODO_PREVIEW_LIMIT);
          const restCount = items.length - shown.length;
          return (
            <div className="home-todo-group" key={group.id}>
              <div className="home-todo-group-title">
                <span>{group.label}</span>
                <strong>{items.length}</strong>
              </div>
              {shown.map((todo) => (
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
              {restCount ? (
                <ViewAction
                  view={items[TODO_PREVIEW_LIMIT]!.target.view}
                  params={items[TODO_PREVIEW_LIMIT]!.target.params}
                  onNavigate={onNavigate}
                  className="home-todo-more"
                >
                  还有 {restCount} 项 · 查看全部
                  <ChevronRight size={14} />
                </ViewAction>
              ) : null}
            </div>
          );
        })}
        {!todos.length ? <div className="empty compact">发布前待办已清空，可以生成正式计划。</div> : null}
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

  /*
    卡片按闸门实际条数渲染。原先这里硬编码取 readiness[0][1][2]，
    而闸门在 A2 时已经加到四道——第四道「节假日安排」于是从界面上彻底消失：
    它会挡住发布，却没有任何地方显示它挡着，报错还让人去一个不存在的页面。

    节假日的「维护」落在规则维护页——它是排期的基础数据，和检查口径同属「排期依据」。
  */
  const cardMeta: Record<string, { title: string; view?: View; params?: RouteState; facts: string[]; note?: string }> = {
    projects: {
      title: "项目",
      view: "projectInput",
      facts: [`${planning.projectBatch.dataRows} 条`, `${tagCoverage.projectTagCoverageRate}% 标签`, planning.activeSnapshotId ? "已冻结" : "待冻结"]
    },
    people: {
      title: "人员",
      view: "peopleInput",
      facts: [`${planning.rosterVersion.activePeople}/${planning.rosterVersion.totalPeople} 人`, `${tagCoverage.personRelationshipCoverageRate}% 关系`, poolLabels[planning.rosterVersion.poolMode]]
    },
    rules: {
      title: "规则",
      view: "rulesInput",
      facts: [`${planning.ruleReport.coverageRate}% 覆盖`, `${planning.ruleReport.ruleGap} 待补`, ruleSetBusinessLabel(planning.ruleReport.rulesetVersion)]
    },
    calendar: {
      title: "节假日",
      // 节假日归到规则维护页——它是排期的基础数据，和检查口径同属「排期依据」。
      view: "rulesInput",
      params: { section: "holidayCalendar" } as RouteState,
      facts: [`${planning.year} 年`]
    }
  };
  const cards = planning.readiness.map((gate) => ({ gate, ...(cardMeta[gate.key] ?? { title: gate.label, facts: [] }) }));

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
            {card.view ? (
              <ViewAction view={card.view} params={card.params} onNavigate={onNavigate} className="button compact-button">
                维护
                <ChevronRight size={14} />
              </ViewAction>
            ) : (
              <span className="prep-card-note">{card.note}</span>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

export function ReadinessCenter({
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
  onNavigate,
  request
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
  request: <T = unknown>(path: string, options?: RequestInit) => Promise<T>;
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
          {/* 标题固定。此前直接用 officialStatus.label 当 h2，状态一变标题就变，
              读者失去稳定锚点；而同一句话在顶栏已经有一份了。 */}
          <h2>{`${planning.year} 年度检查准备`}</h2>
          <p>
            <strong className={`hero-state ${officialStatus.className}`}>{officialStatus.label}</strong>
            {planning.periodLabel} · 先清阻断项才能生成正式计划；待人工项可逐条确认，不挡生成。
          </p>
          {/*
            这四个数字曾经并排、同样式，其中只有「待人工」不阻断发布。
            实测下来业务会把它当成阻断原因：看到「待人工 17」和「暂不可发布」，
            自然认为处理完就能发，处理完却发现按钮纹丝不动。
            所以按「挡不挡得住发布」分两组，并把这件事直接写在标题上。
          */}
          <div className="publish-metric-groups">
            <div className="publish-metric-group">
              <span className="publish-metric-group-label">阻断发布</span>
              <div className="publish-metrics">
                {/*
                  这里曾经只有一个「规则阻断」，取自 audit.ruleGap——而它把
                  RULE_GAP（真·口径没量化）和 P*（项目数据缺口）算在一起，
                  链接却统一指向规则维护页。于是 T14 缺「集团旗下存量客户数」
                  这种数据缺口，会显示成「规则阻断」并把人带到规则页，那里无事可做。
                  改用 IssueBoard 的分类：它本来就把两者分开，落点也各自正确。
                */}
                <MetricAction href={viewHref("rulesInput", { section: "ruleIssues" })} label="待补检查口径" onClick={(event) => { event.preventDefault(); onNavigate("rulesInput", { section: "ruleIssues" }); }} tone={issueBoard.summary.rule_gap ? "bad" : "good"} value={issueBoard.summary.rule_gap} />
                <MetricAction href={viewHref("projectInput", { section: "projectTable" })} label="待补客户数据" onClick={(event) => { event.preventDefault(); onNavigate("projectInput", { section: "projectTable" }); }} tone={issueBoard.summary.project_data_gap ? "bad" : "good"} value={issueBoard.summary.project_data_gap} />
                <MetricAction href={viewHref("schedule", { filter: "issues", section: "scheduleMatrix" })} label="时间冲突" onClick={(event) => { event.preventDefault(); onNavigate("schedule", { filter: "issues", section: "scheduleMatrix" }); }} tone={run.audit.hardConflicts ? "bad" : "good"} value={run.audit.hardConflicts} />
                {/* 分母取闸门实际条数。原先写死 3，而闸门早已是 4 道，
                    3/4 通过时会显示成绿色的「3/3」——正是这个假绿灯把人引向了错误的方向。 */}
                <MetricAction href={viewHref("readiness", { section: "prepSummary" })} label="准备项" onClick={(event) => { event.preventDefault(); navigatePrepSummary(); }} tone={passedCount === planning.readiness.length ? "good" : "warn"} value={`${passedCount}/${planning.readiness.length}`} />
              </div>
            </div>
            <div className="publish-metric-group">
              <span className="publish-metric-group-label">不阻断发布</span>
              <div className="publish-metrics">
                <MetricAction href={viewHref("schedule", { filter: "manual", section: "manualQueue" })} label="待人工" title="需要业务人员逐条确认，但不影响正式发布" onClick={(event) => { event.preventDefault(); onNavigate("schedule", { filter: "manual", section: "manualQueue" }); }} tone={run.audit.pendingManual ? "warn" : "good"} value={run.audit.pendingManual} />
              </div>
            </div>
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
          {/* 不可发布时，按钮本身就是去处理的入口——原先它只是个禁用的死按钮，
              说了「准备闸门未通过」却不说是哪一道、也去不了任何地方。 */}
          {/* 这里原先再画一遍发布状态——顶栏已经有一个一模一样的，
              首页于是出现两个同样的元素。状态留在标题下那一行，此处只保留动作。 */}
          {officialStatus.target ? (
            <ViewAction
              view={officialStatus.target.view}
              params={officialStatus.target.params}
              onNavigate={onNavigate}
              className="button"
              title={officialStatus.detail}
            >
              <ShieldCheck size={15} />
              去处理
            </ViewAction>
          ) : null}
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
