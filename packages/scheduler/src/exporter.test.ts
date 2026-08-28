import { describe, expect, it } from "vitest";
import { runToWorkbook, scheduleToWorkbook } from "./exporter.js";
import { createDemoWorkspace, demoProjects } from "./sample-data.js";

/**
 * 排期导出。
 *
 * 业务反馈原来那张「正式排期」表读不懂：25 列里塞着 时间依据（balanced/manual_override）、
 * 排期来源 这类引擎内部概念，三列在说同一个状态，还有两列每行重复同一个值。
 *
 * 最要紧的一条约束是「检查排期表」与完整报告的「正式排期」**共用同一份列定义**。
 * 同一件事若有两套列必然漂移——这个仓库被口径漂移坑过（R5 判定曾散在三处）。
 */

const workspace = createDemoWorkspace();
const run = workspace.currentRun;

describe("排期导出", () => {
  const [schedule, basis, fields] = scheduleToWorkbook(run, demoProjects);

  it("三个工作表：给执行的、给报送的、字段说明", () => {
    expect([schedule!.name, basis!.name, fields!.name]).toEqual(["检查排期表", "排期依据表", "字段说明"]);
  });

  it("检查排期表只用业务语言", () => {
    expect(Object.keys(schedule!.rows[0]!)).toEqual([
      // 编号保留：业务和系统之间就是用 T14 这样的编号对话，客户名相近时靠它消歧
      "项目编号",
      "负责人",
      "开始日期",
      "结束日期",
      "客户名称",
      "检查形式",
      "第几次",
      "状态",
      // 保留：取值是「系统生成 / 人工调整」，审计要看这条日期有没有人改过
      "排期来源"
    ]);
  });

  /**
   * 真实样表 22 列里没有「融资项目名称」这个概念（业务以商业伙伴名称为准），
   * 之前这列在下发文件里 304/304 全空。空列比没有列更糟：业务以为漏填了。
   * 导入器仍支持 项目名称/合同名称 等别名，所以是按需出列，不是删列。
   */
  it("融资项目名称：整列无值时不出这一列，有值时出", () => {
    expect(Object.keys(schedule!.rows[0]!)).not.toContain("融资项目名称");

    const named = demoProjects.map((project, index) => (index === 0 ? { ...project, projectName: "某某融资租赁合同" } : project));
    const [namedSchedule] = scheduleToWorkbook(run, named);
    expect(Object.keys(namedSchedule!.rows[0]!)).toContain("融资项目名称");
  });

  it("剔除了引擎内部概念——业务读不懂 balanced / manual_override 这些", () => {
    const columns = Object.keys(schedule!.rows[0]!);
    for (const dropped of ["时间依据", "任务状态", "排入状态", "待人工处理", "报告引用"]) {
      expect(columns).not.toContain(dropped);
    }
  });

  it("按负责人再按开始日期排——检查人拿到的是自己的行程", () => {
    const keys = schedule!.rows.map((row) => `${row.负责人}|${row.开始日期}`);
    expect([...keys].sort((a, b) => a.localeCompare(b, "zh-CN"))).toEqual(keys);
  });

  it("状态合成一列，不再让业务在三列之间自己对照", () => {
    const states = new Set(schedule!.rows.map((row) => String(row.状态)));
    for (const state of states) {
      expect(["已排入", "待执行", "已完成", "延期", "待人工确认", "本年不安排", "未排入"]).toContain(state);
    }
  });

  it("排期依据表按客户排，带检查依据和敞口", () => {
    expect(Object.keys(basis!.rows[0]!)).toContain("检查依据");
    expect(Object.keys(basis!.rows[0]!)).toContain("剩余风险敞口（亿元）");
    const names = basis!.rows.map((row) => String(row.客户名称));
    expect([...names].sort((a, b) => a.localeCompare(b, "zh-CN"))).toEqual(names);
  });

  it("依据表一个客户一行，而排期表一次检查一行", () => {
    expect(basis!.rows.length).toBeLessThan(schedule!.rows.length);
    expect(basis!.rows.length).toBe(new Set(run.tasks.map((task) => task.projectId)).size);
  });

  it("完整报告的「正式排期」与「检查排期表」列定义一致——两套列必然漂移", () => {
    const full = runToWorkbook(run, { projects: demoProjects });
    const official = full.find((sheet) => sheet.name === "正式排期")!;
    expect(Object.keys(official.rows[0]!)).toEqual(Object.keys(schedule!.rows[0]!));
  });
});
