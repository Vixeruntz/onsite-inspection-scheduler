import { createFiftyProjectWorkspace, createIssueBoard, createRuleSystemMap, createTagCoverageSummary } from "@inspection/scheduler";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProjectInputView } from "./project-input-view";
import { ScheduleView } from "./schedule-view";
import { TasksView } from "./capacity-views";
import { ReadinessCenter } from "./readiness-view";

/**
 * 各主视图能不能渲染出来。
 *
 * 加这组测试是因为踩过一次：项目维护页里一个 const 在 .map() 回调里引用了后面才
 * 定义的另一个 const，TypeScript 静态分析看不出回调里的时序，于是 typecheck、
 * 单测、build、对账、verify:runtime 全部通过，页面却整页白屏。
 *
 * verify:runtime 的 web-home 只验服务端返回的 HTML，拦不住这类在组件执行时才炸的
 * 问题。这里直接把组件渲染一遍——同一个错误会立刻抛出来。
 *
 * 断言刻意很浅：只要求「渲染不抛错、且渲染出了内容」。视觉与交互仍然要人看，
 * 这组测试守的是「整页崩掉」这一条底线。
 */

const workspace = createFiftyProjectWorkspace();
const run = workspace.currentRun;
// 这个夹具只给基础数据，看板与标签覆盖要现算——视图需要它们才能渲染。
const issueBoard = createIssueBoard({ run, projects: workspace.projects, ruleDrafts: [] });
const tagCoverage = createTagCoverageSummary({ projects: workspace.projects, people: workspace.people, run, tagLibrary: workspace.tagLibrary });
// 待人工卡片只在选中的项目确实有待人工任务时才渲染，所以这里必须挑一个有的，
// 否则断言等于什么都没验。
const manualTask = run.tasks.find((task) => task.status === "manual_needed");
const manualProjectId = manualTask?.projectId ?? workspace.projects[0]!.id;
const noop = () => undefined;
const request = (async () => undefined) as never;

describe("主视图渲染冒烟", () => {
  it("项目维护页", () => {
    const html = renderToString(
      <ProjectInputView
        planning={workspace.planningYear}
        projects={workspace.projects}
        people={workspace.people}
        officialRuns={[]}
        tagLibrary={workspace.tagLibrary}
        tagCoverage={tagCoverage}
        issueBoard={issueBoard}
        routeState={{}}
        onNavigate={noop}
        request={request}
      />
    );
    expect(html).toContain("待处理事项");
    // 「冻结项目池」这个动作必须能看到有没有阻断问题，否则等于闭眼签字——
    // 守住这件事的是「数据质量」，它列的是真实的阻断项。
    expect(html).toContain("数据质量");
    /*
      「年度差异确认」曾经放在这里承担同样的职责，但它展示的是编出来的数据：
      取前 6 个项目、前 4 个一律标新增、后 2 个的原值写成「当前敞口 × 0.94」，
      而系统里根本没有上一份快照（baseSnapshotId 恒为 null）。
      它没有回答「冻的是什么变化」，是给了一个假答案，所以整块移除。
      真做快照比对时从 planning.ts 的 buildProjectChanges 产出真实 diff 再放回来。
    */
    expect(html).not.toContain("年度差异确认");
    // 补录表入口必须在「能源环保字段待确认」卡片上，而不是工作台里——
    // 工作台在没有待确认项时打不开，那时这个入口就跟着一起消失了。
    expect(html).toContain("导出补录表");
    expect(html).toContain("kind=energy-exemption");
  });

  it("排期方案页", () => {
    const html = renderToString(
      <ScheduleView
        run={run}
        assetRun={workspace.asset7Run}
        projects={workspace.projects}
        people={workspace.people}
        tagLibrary={workspace.tagLibrary}
        issueBoard={issueBoard}
        selectedId={manualProjectId}
        routeState={{ project: manualProjectId, task: manualTask?.id }}
        onSelect={noop}
        onNavigate={noop}
        request={request}
      />
    );
    expect(html).toContain("待处理事项");
    // 待人工卡片上必须同时有这两个真按钮。这个位置曾经是两个 <span> 假动作，
    // 看着像开关却点不动，业务因此完全找不到确认在哪。
    expect(html).toContain("确认安排检查");
    expect(html).toContain("本年不安排");
    expect(html).toContain("这个客户今年要不要查？");
  });

  it("执行追踪页", () => {
    const html = renderToString(<TasksView run={run} onNavigate={noop} />);
    expect(html).toContain("任务执行");
  });
});

describe("首页渲染冒烟", () => {
  /**
   * 首页此前零测试覆盖，而它是最常看的页面。
   * 这里盯住两条刚修掉的毛病，避免回潮。
   */
  const html = renderToString(
    <ReadinessCenter
      planning={workspace.planningYear}
      run={run}
      projects={workspace.projects}
      people={workspace.people}
      issueBoard={issueBoard}
      systemMap={createRuleSystemMap()}
      tagCoverage={tagCoverage}
      routeState={{}}
      generationBusy={false}
      onGenerateOfficial={noop}
      onNavigate={noop}
      request={request}
    />
  );

  it("渲染得出来，且带上准备状态", () => {
    expect(html).toContain("准备状态");
  });

  it("标题是固定的年度标题，不再拿状态文字当标题", () => {
    expect(html).toContain(`${workspace.planningYear.year} 年度检查准备`);
  });

  it("节假日录入区已移出首页——它一年只用一次，却占了 23% 篇幅", () => {
    expect(html).not.toContain("调休补班");
    expect(html).not.toContain("一行一个日期");
  });

  it("待办每组最多铺三条，其余折起来——真实数据有 74 条待人工确认", () => {
    const cards = html.split('class="home-blocker').length - 1;
    expect(cards).toBeLessThanOrEqual(3 * 3);
    expect(html).toContain("查看全部");
  });

  it("发布状态在首页只出现一次——顶栏已经有一个，此前这里又画了一遍", () => {
    const occurrences = html.split("可生成正式计划").length - 1;
    expect(occurrences).toBeLessThanOrEqual(1);
  });
});
