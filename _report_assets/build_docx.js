/**
 * 构建「智能行业研究助手」三大能力支柱汇报 (v2.0)
 * 运行：node build_docx.js
 * 图片依赖同目录下的 PNG / JPG，由 gen_visuals.py 与 pdftoppm 生成。
 */
const fs = require("fs");
const path = require("path");
const D = "/opt/homebrew/lib/node_modules/docx";
const {
  Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, ImageRun,
  Header, Footer, AlignmentType, LevelFormat, BorderStyle, WidthType, ShadingType,
  HeadingLevel, PageNumber, TabStopType, TabStopPosition,
} = require(D);

const A = __dirname;
const INK = "1F2D3D", BLUE = "1F3A5F", BLUE2 = "2E6F95", CYAN = "3B9AB2";
const SOFT = "44535F", MUTED = "8A97A3", STRIPE = "F4F7FA";
const CJK = "Microsoft YaHei";
const CW = 9026;

const bd = { style: BorderStyle.SINGLE, size: 2, color: "D7DDE3" };
const nb = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
const borders = { top: bd, bottom: bd, left: bd, right: bd };
const nborders = { top: nb, bottom: nb, left: nb, right: nb };
const cm = { top: 80, bottom: 80, left: 130, right: 130 };

const t = (s, o = {}) => new TextRun({ text: s, font: CJK, size: 21, color: INK, ...o });
const b = (s, col = BLUE) => t(s, { bold: true, color: col });
const p = (ch, o = {}) => new Paragraph({
  children: Array.isArray(ch) ? ch : [ch], spacing: { after: 120, line: 330 }, ...o });
const body = (s, o = {}) => p(t(s), o);
const space = () => body(" ");

const h1 = (s, brk = false) => new Paragraph({
  heading: HeadingLevel.HEADING_1, pageBreakBefore: brk,
  spacing: { before: brk ? 0 : 300, after: 150 },
  children: [new TextRun({ text: s, font: CJK, size: 30, bold: true, color: BLUE })] });
const h2 = (s, col = BLUE2) => new Paragraph({
  heading: HeadingLevel.HEADING_2, spacing: { before: 200, after: 110 },
  children: [new TextRun({ text: s, font: CJK, size: 24, bold: true, color: col })] });

const bullet = (ch) => new Paragraph({
  numbering: { reference: "b", level: 0 }, spacing: { after: 70, line: 320 },
  children: Array.isArray(ch) ? ch : [ch] });
const num = (ref) => (ch) => new Paragraph({
  numbering: { reference: ref, level: 0 }, spacing: { after: 70, line: 320 },
  children: Array.isArray(ch) ? ch : [ch] });

const hc = (s, w, col = BLUE) => new TableCell({
  borders, width: { size: w, type: WidthType.DXA },
  shading: { fill: col, type: ShadingType.CLEAR }, margins: cm,
  children: [new Paragraph({ children: [
    new TextRun({ text: s, font: CJK, size: 20, bold: true, color: "FFFFFF" })] })] });

const c = (content, w, o = {}) => {
  const runs = Array.isArray(content) ? content : [t(content, o.run || {})];
  return new TableCell({
    borders, width: { size: w, type: WidthType.DXA },
    shading: o.fill ? { fill: o.fill, type: ShadingType.CLEAR } : undefined,
    margins: cm,
    children: [new Paragraph({ spacing: { line: 300 }, children: runs })] });
};

const table = (ws, rows) => new Table({
  width: { size: ws.reduce((a, x) => a + x, 0), type: WidthType.DXA },
  columnWidths: ws, rows });

const callout = (title, runs, fill = "EEF3F8", ec = BLUE2) => table([CW], [
  new TableRow({ children: [new TableCell({
    borders: { top: { style: BorderStyle.SINGLE, size: 18, color: ec },
               bottom: bd, left: bd, right: bd },
    width: { size: CW, type: WidthType.DXA },
    shading: { fill, type: ShadingType.CLEAR },
    margins: { top: 150, bottom: 150, left: 190, right: 190 },
    children: [
      new Paragraph({ spacing: { after: 90 }, children: [
        new TextRun({ text: title, font: CJK, size: 23, bold: true, color: BLUE })] }),
      new Paragraph({ spacing: { line: 340 }, children: runs }),
    ] })] })]);

const img = (file, w, h, alt) => {
  const ext = path.extname(file).toLowerCase() === ".jpg" ? "jpg" : "png";
  return new Paragraph({
    alignment: AlignmentType.CENTER, spacing: { before: 60, after: 50 },
    children: [new ImageRun({ type: ext, data: fs.readFileSync(file),
      transformation: { width: w, height: h },
      altText: { title: alt, description: alt, name: alt } })] });
};
const cap = (s) => new Paragraph({
  alignment: AlignmentType.CENTER, spacing: { after: 160 },
  children: [new TextRun({ text: s, font: CJK, size: 17, color: MUTED })] });

const shotCell = (file, caption) => new TableCell({
  borders: nborders, width: { size: 4513, type: WidthType.DXA },
  children: [img(file, 278, 393, caption),
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 40 }, children: [
      new TextRun({ text: caption, font: CJK, size: 16, color: MUTED })] })] });

const doc = new Document({
  styles: { default: { document: { run: { font: CJK, size: 21, color: INK } } } },
  numbering: { config: [
    { reference: "b", levels: [{ level: 0, format: LevelFormat.BULLET, text: "•",
      alignment: AlignmentType.LEFT,
      style: { paragraph: { indent: { left: 460, hanging: 230 } } } }] },
    ...["n1", "n2"].map((r) => ({ reference: r, levels: [{ level: 0,
      format: LevelFormat.DECIMAL, text: "%1.", alignment: AlignmentType.LEFT,
      style: { paragraph: { indent: { left: 460, hanging: 230 } } } }] })),
  ] },
  sections: [{
    properties: { page: { size: { width: 11906, height: 16838 },
      margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 } } },
    headers: { default: new Header({ children: [new Paragraph({
      tabStops: [{ type: TabStopType.RIGHT, position: TabStopPosition.MAX }],
      border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: "D7DDE3", space: 2 } },
      children: [
        new TextRun({ text: "智能行业研究助手 · 三大能力支柱汇报", font: CJK, size: 16, color: MUTED }),
        new TextRun({ text: "\tv2.0 · 内部材料", font: CJK, size: 16, color: MUTED })] })] }) },
    footers: { default: new Footer({ children: [new Paragraph({
      tabStops: [{ type: TabStopType.CENTER, position: 4513 },
                 { type: TabStopType.RIGHT, position: TabStopPosition.MAX }],
      children: [
        new TextRun({ text: "编制：Hank Zhao", font: CJK, size: 16, color: MUTED }),
        new TextRun({ text: "\t— ", font: CJK, size: 16, color: MUTED }),
        new TextRun({ children: [PageNumber.CURRENT], font: CJK, size: 16, color: MUTED }),
        new TextRun({ text: " —", font: CJK, size: 16, color: MUTED })] })] }) },
    children: [

      /* ── 封面 ── */
      new Paragraph({ spacing: { before: 160, after: 60 }, children: [
        new TextRun({ text: "智能行业研究助手", font: CJK, size: 48, bold: true, color: BLUE })] }),
      new Paragraph({ spacing: { after: 80 }, children: [
        new TextRun({ text: "建设情况与应用价值汇报", font: CJK, size: 30, color: SOFT })] }),
      new Paragraph({ spacing: { after: 60 }, children: [
        new TextRun({ text: "三大能力支柱：信息获取  ·  专业写作  ·  排版渲染",
          font: CJK, size: 22, color: BLUE2, bold: true })] }),
      new Paragraph({
        border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: BLUE2, space: 4 } },
        spacing: { after: 200 }, children: [
        new TextRun({ text: "汇报人：Hank Zhao　|　版本：v2.0　|　Designed by Hank Zhao",
          font: CJK, size: 19, color: MUTED })] }),

      /* ── 摘要 ── */
      callout("摘要（一分钟读完）", [
        t("我们建成了一套"), b("封装三大能力的智能行业研究助手"),
        t("："), b("AI 驱动爬虫工具实现广泛高效的信息获取"),
        t("，"), b("咨询研究方法论与三道质检关保障专业写作"),
        t("，"), b("自动图表与 WeasyPrint 管线实现排版渲染"),
        t("。输入一个行业课题，数小时内产出一份"),
        b("万字级、图文并茂、每个结论可点击溯源、自动通过三道质检"),
        t("的咨询级中文 PDF 报告，已在两个真实课题上完成端到端验证。"),
      ]),
      space(),

      /* ── 一、痛点 ── */
      h1("一、为什么要建：AI 写报告的三大痛点"),
      body("通用 AI 直接生成的研究报告，存在三个根本性缺陷——本工具针对每一个痛点封装了对应能力："),
      img(`${A}/pillar_pain.png`, 560, 267, "三大痛点与三大能力支柱"),
      cap("图 1　三大痛点 → 三大能力支柱的对应关系"),
      table([1800, 3500, 3726], [
        new TableRow({ children: [hc("痛点", 1800), hc("具体表现", 3500), hc("对应能力支柱", 3726)] }),
        new TableRow({ children: [
          c([b("信息不准，来源不清")], 1800),
          c("靠幻觉补空，数据无处核验；大量陈旧信息；无引用编号，无从追溯", 3500),
          c([b("能力一·信息获取"), t("：AI 爬虫 + 来源分级 + 交叉验证")], 3726)] }),
        new TableRow({ children: [
          c([b("结构松散，质量无保")], 1800, { fill: STRIPE }),
          c("缺金字塔结构；充斥 AI 套话；重复啰嗦；无质检关把门", 3500, { fill: STRIPE }),
          c([b("能力二·专业写作"), t("：方法论内置 + 三道质检关")], 3726, { fill: STRIPE })] }),
        new TableRow({ children: [
          c([b("排版粗糙，难以交付")], 1800),
          c("中文 PDF 字体掉字；图表乱码；缺来源标注；版式不统一", 3500),
          c([b("能力三·排版渲染"), t("：自动出图 + WeasyPrint PDF")], 3726)] }),
      ]),
      space(),

      /* ── 二、总览 ── */
      h1("二、解法：三大能力支柱总览"),
      p([t("三大能力以流水线方式串联，从课题输入到 PDF 交付全程无需人工干预：")]),
      img(`${A}/pillar_overview.png`, 580, 290, "三大能力支柱总览"),
      cap("图 2　三大能力支柱：课题输入 → 信息获取 → 专业写作 → 排版渲染 → PDF 交付"),
      table([3000, 3013, 3013], [
        new TableRow({ children: [hc("能力支柱", 3000), hc("核心工具", 3013), hc("关键特性", 3013)] }),
        new TableRow({ children: [
          c([b("01  信息获取")], 3000), c("Tavily AI 检索 + Agent 联网浏览", 3013),
          c("英文优先·来源分级·多源交叉验证", 3013)] }),
        new TableRow({ children: [
          c([b("02  专业写作")], 3000, { fill: STRIPE }),
          c("SKILL.md + 写作方法论 + 三道质检", 3013, { fill: STRIPE }),
          c("金字塔/MECE/SCQA·结论带引用·文风冷静专业", 3013, { fill: STRIPE })] }),
        new TableRow({ children: [
          c([b("03  排版渲染")], 3000), c("make_chart.py + build_report.py", 3013),
          c("自动出图·内置 CJK 字体·PDF 含可点击来源链", 3013)] }),
      ]),
      space(),

      /* ── 三、信息获取 ── */
      h1("三、能力一 · 信息获取", true),
      p([b("核心主张："), t("用 AI 驱动的爬虫工具代替人工检索，广泛、高效地获取可追溯的一手信息。")]),
      img(`${A}/pillar_info.png`, 560, 280, "信息获取能力详解"),
      cap("图 3　信息获取管线：课题 → 英文检索策略 → 多源并行 → 来源评估 → 结构化素材"),

      h2("3.1  AI 驱动的检索工具"),
      table([2600, 6426], [
        new TableRow({ children: [hc("工具", 2600), hc("能力说明", 6426)] }),
        new TableRow({ children: [
          c([b("Tavily AI 检索 API")], 2600),
          c("专为 AI 设计的结构化检索服务：返回清洁的正文段落（而非原始 HTML），可直接转化为可引用素材；支持 finance 专题模式，提升经济金融类查询的精准度。", 6426)] }),
        new TableRow({ children: [
          c([b("Agent 联网浏览")], 2600, { fill: STRIPE }),
          c("利用 Agent 原生的 Web 浏览能力，直接访问权威机构页面（统计局、央行、交易所公告、公司投资者关系页），绕过聚合器的信息损耗，获取第一手数据。", 6426, { fill: STRIPE })] }),
        new TableRow({ children: [
          c([b("英文优先策略")], 2600),
          c("同一课题优先用英文构造检索式：英文互联网拥有更多、更规范、更新鲜的行业一手资料（研究机构、国际组织、英文版财报）；中文成稿时直接翻译与归纳，兼顾受众可读性。", 6426)] }),
      ]),
      space(),

      h2("3.2  来源可信度分级与交叉验证"),
      bullet([b("四级来源体系："), t("一级（政府/央行/交易所/财报）→ 二级（知名研究机构）→ 三级（主流媒体/行业协会）→ 四级（个人博客/未知来源）；关键结论只允许引用一、二级来源。")]),
      bullet([b("多源交叉验证："), t("同一数据点要求 ≥ 2 个独立来源支撑才能进入结论；来源之间的口径差异必须显式标注（如「同期 IDC 口径 vs 工信部口径差异约 8%」）。")]),
      bullet([b("完整溯源链："), t("每条素材记录来源 URL + 作者 + 发布日期，全程传递至最终 PDF——读者从正文引用编号一键直达来源原文，任何数字可即时核验。")]),
      space(),
      p([b("管理含义："), t("消灭「AI 自编数据、无法核实」的最大顾虑——每个数据可追溯，每个结论可审计。")]),

      /* ── 四、专业写作 ── */
      h1("四、能力二 · 专业写作", true),
      p([b("核心主张："), t("把顶级咨询机构的研究与写作方法论固化为 AI 必须遵守的流程纪律，用三道质检关把守出口——不过自动打回，附逐行修复指令。")]),
      img(`${A}/pillar_writing.png`, 580, 290, "专业写作能力详解"),
      cap("图 4　专业写作：左侧为内置写作方法论，右侧为三道自动质检关，底部为来源可追溯保证"),

      h2("4.1  结构化写作方法论"),
      table([2200, 3000, 3826], [
        new TableRow({ children: [hc("方法论", 2200), hc("通俗解释", 3000), hc("在报告中的体现", 3826)] }),
        new TableRow({ children: [
          c([b("金字塔原理")], 2200), c("结论先行，先判断后依据", 3000),
          c("摘要一句话判断开篇；每章首段即结论；每段首句即主旨", 3826)] }),
        new TableRow({ children: [
          c([b("MECE 原则")], 2200, { fill: STRIPE }), c("分类不重不漏，无死角", 3000, { fill: STRIPE }),
          c("章节与分类完整切分；风险章固定三分类防遗漏", 3826, { fill: STRIPE })] }),
        new TableRow({ children: [
          c([b("SCQA 开篇")], 2200), c("背景—矛盾—问题—答案", 3000),
          c("摘要与重点章三句话入题，拒绝铺陈半页才见结论", 3826)] }),
        new TableRow({ children: [
          c([b("So-what 检验")], 2200, { fill: STRIPE }), c("每个数据回答「所以呢」", 3000, { fill: STRIPE }),
          c("每张图表后紧跟「这意味着什么」的解读段", 3826, { fill: STRIPE })] }),
        new TableRow({ children: [
          c([b("假设驱动")], 2200), c("先立靶、再求证", 3000),
          c("从可证伪假设出发；被推翻的假设如实写出以增信", 3826)] }),
      ]),
      space(),
      p([t("金字塔三级结构示意：")]),
      img(`${A}/pyramid.png`, 340, 221, "金字塔原理示意"),
      cap("图 5　金字塔原理：全文一句话判断 → 各章结论 → 数据与论证三级递进"),

      h2("4.2  三道自动质检关"),
      body("出 PDF 前必须通过三道确定性脚本质检，任一不过自动打回并给出逐条带行号的修复指令："),
      img(`${A}/gates.png`, 560, 220, "三道质检关详解"),
      cap("图 6　三道质检关：结构关 · 来源关 · 文风关，一条命令串跑，三关全过才放行"),
      table([2400, 6626], [
        new TableRow({ children: [hc("质检关", 2400), hc("检验内容与特点", 6626)] }),
        new TableRow({ children: [
          c([b("结构关　validate_report.py")], 2400),
          c("正文字数 ≥ 10000 字；摘要/结论章节齐全；引用编号连续不断；每张图表必须携带数据源 URL（在图注里形成可点击链接）；结论章节关键结论必须带引用编号支撑。", 6626)] }),
        new TableRow({ children: [
          c([b("来源关　verify_citations.py")], 2400, { fill: STRIPE }),
          c("参考来源列表非空且每条含有效 URL；正文无悬空引用编号；在线模式实时 HTTP 探活，确认来源 URL 真实可达；离线时自动降级为格式校验，并在报告中标注「离线核验」。", 6626, { fill: STRIPE })] }),
        new TableRow({ children: [
          c([b("文风关　check_style.py")], 2400),
          c("检测重复啰嗦（Bigram Jaccard 相似度 + 双指标释义检测）；检测 AI 套话密度（「值得注意的是 / 赋能 / 综上所述」等）；检测情绪化与绝对化措辞（「爆发式 / 毫无疑问 / 必然」）；检测全角数字与千分位标点混用。逐行给出机械化修复指令，弱模型也可执行。", 6626)] }),
      ]),
      space(),
      p([b("文风关是关键差异点："), t("它把语气校准到顶级咨询的"), b("冷静、中立、专业"),
         t("基调——数据制造冲击、形容词降温、判断带条件与来源。这道关卡正是「一眼看出是不是 AI 写的」那道坎，通用 AI 工具无此能力。")]),

      /* ── 五、排版渲染 ── */
      h1("五、能力三 · 排版渲染", true),
      p([b("核心主张："), t("用自动化脚本完成从数据到 PDF 的完整渲染管线，开箱即用、中文不乱码、图注含可点击来源链接。")]),
      img(`${A}/pillar_render.png`, 580, 244, "排版渲染能力管线"),
      cap("图 7　排版渲染管线：研究数据 → charts.json → make_chart.py → PNG → build_report.py → 专业 PDF"),

      h2("5.1  图表自动生成（make_chart.py）"),
      bullet([b("6 种图表类型："), t("折线图（趋势）、柱状图（对比）、条形图（排名）、饼图（构成）、面积图（累积）、散点图（相关性），覆盖行业研究常见可视化需求。")]),
      bullet([b("中文不乱码："), t("内置打包思源黑体（Noto Sans CJK SC，SIL OFL 许可），随技能携带，不依赖目标机器既有字体环境，开箱即用。")]),
      bullet([b("图注含来源链接："), t("图表规格中指定 source_url，图底自动印出来源域名；Markdown 图片 title 属性携带 URL，PDF 渲染后图注生成可点击的「数据来源↗」超链接——即使图被截图传播也可回溯出处。")]),
      bullet([b("自动防文字重叠："), t("脚本内置标注碰撞检测，密集数据点的标注自动错位，无需人工微调。")]),
      space(),

      h2("5.2  PDF 专业渲染（build_report.py）"),
      p([t("管线：中文 Markdown → 套 HTML 模板（含封面/目录/样式）→ WeasyPrint 渲染 → 带书签的专业 PDF。")]),
      table([2200, 2900, 3926], [
        new TableRow({ children: [hc("特性", 2200), hc("实现方式", 2900), hc("用户价值", 3926)] }),
        new TableRow({ children: [
          c([b("封面与目录自动生成")], 2200), c("HTML 模板 + CSS 页码变量", 2900),
          c("无需手动排版，即插即用", 3926)] }),
        new TableRow({ children: [
          c([b("长表格自动分页")], 2200, { fill: STRIPE }), c("CSS page-break 规则", 2900, { fill: STRIPE }),
          c("表格不被截断，阅读体验专业", 3926, { fill: STRIPE })] }),
        new TableRow({ children: [
          c([b("外部超链接可点击")], 2200), c("WeasyPrint PDF 链接注解", 2900),
          c("来源 URL 一键直达，可审计", 3926)] }),
        new TableRow({ children: [
          c([b("图片本地嵌入")], 2200, { fill: STRIPE }), c("相对路径本地读取", 2900, { fill: STRIPE }),
          c("离线环境也能完整显示图表", 3926, { fill: STRIPE })] }),
      ]),
      space(),

      h2("5.3  端到端效率指标"),
      table([3000, 3013, 3013], [
        new TableRow({ children: [hc("环节", 3000), hc("耗时", 3013), hc("产出", 3013)] }),
        new TableRow({ children: [
          c("图表生成（5 张）", 3000), c([b("约 0.6 秒")], 3013), c("5 × PNG，含来源标注", 3013)] }),
        new TableRow({ children: [
          c("三道质检（在线模式）", 3000, { fill: STRIPE }), c([b("约 5–8 秒")], 3013, { fill: STRIPE }),
          c("结构 + 来源 + 文风全检完毕", 3013, { fill: STRIPE })] }),
        new TableRow({ children: [
          c("PDF 渲染（23 页）", 3000), c([b("约 1 秒")], 3013), c("含封面、目录、图表、超链接", 3013)] }),
        new TableRow({ children: [
          c([b("全流程合计（脚本部分）")], 3000, { fill: STRIPE }), c([b("< 10 秒")], 3013, { fill: STRIPE }),
          c([b("完整 PDF，23+ 页")], 3013, { fill: STRIPE })] }),
      ]),
      space(),

      /* ── 六、实证 ── */
      h1("六、实证：两个真实研究案例", true),
      body("用两个主题迥异的课题验证「同一套方法、稳定产出」——左为工业机器人行业，右为企业级开发 Agent 选型："),
      table([4513, 4513], [new TableRow({ children: [
        shotCell(`${A}/s1_cover-01.jpg`, "案例一 · 封面（自动生成）"),
        shotCell(`${A}/s2_cover-01.jpg`, "案例二 · 封面（自动生成）")] })]),
      table([4513, 4513], [new TableRow({ children: [
        shotCell(`${A}/s1_chart-07.jpg`, "案例一 · 图表页（含可点击来源链接）"),
        shotCell(`${A}/s2_table-13.jpg`, "案例二 · 产品对比表页（含引用与口径）")] })]),
      space(),
      table([2000, 3500, 3526], [
        new TableRow({ children: [hc("验证指标", 2000), hc("案例一（工业机器人）", 3500),
          hc("案例二（企业级 Agent 选型）", 3526)] }),
        new TableRow({ children: [c("正文字数", 2000), c("≥ 10,000 字", 3500), c("≥ 10,000 字", 3526)] }),
        new TableRow({ children: [c("报告页数", 2000, { fill: STRIPE }), c("25 页", 3500, { fill: STRIPE }),
          c("23 页", 3526, { fill: STRIPE })] }),
        new TableRow({ children: [c("图表数量", 2000), c("5 张", 3500), c("5 张（真实检索数据）", 3526)] }),
        new TableRow({ children: [c("参考来源", 2000, { fill: STRIPE }),
          c("10+ 条，联网核验可达", 3500, { fill: STRIPE }),
          c("12 条，外链 23 处 + 内链 219 处", 3526, { fill: STRIPE })] }),
        new TableRow({ children: [c("三关质检", 2000), c([b("全部通过")], 3500), c([b("全部通过")], 3526)] }),
      ]),
      space(),

      /* ── 七、价值对比 ── */
      h1("七、价值对比：五个维度前后对比"),
      table([1700, 3450, 3876], [
        new TableRow({ children: [hc("维度", 1700), hc("传统模式（人工 / 通用 AI）", 3450),
          hc("引入三大能力支柱后", 3876)] }),
        new TableRow({ children: [c([b("产出周期")], 1700), c("1–2 周/份，或外采等待", 3450),
          c([t("数"), b("小时"), t("级，脚本部分 < 10 秒")], 3876)] }),
        new TableRow({ children: [c([b("信息质量")], 1700, { fill: STRIPE }),
          c("来源模糊，数据难核验", 3450, { fill: STRIPE }),
          c([b("来源分级 + 交叉验证 + URL 可追溯")], 3876, { fill: STRIPE })] }),
        new TableRow({ children: [c([b("写作质量")], 1700), c("AI 味重，结构散，需大量返工", 3450),
          c([b("咨询方法论 + 三道质检"), t("自动强制")], 3876)] }),
        new TableRow({ children: [c([b("交付物规格")], 1700, { fill: STRIPE }),
          c("字体掉字，无统一版式", 3450, { fill: STRIPE }),
          c([b("专业 PDF"), t("：封面/目录/图表/超链接一次成型")], 3876, { fill: STRIPE })] }),
        new TableRow({ children: [c([b("能力传承")], 1700), c("沉淀在个人，人走能力走", 3450),
          c([b("固化为脚本 + 文档"), t("，新人即插即用")], 3876)] }),
      ]),
      new Paragraph({ spacing: { before: 80, after: 160 }, children: [
        new TextRun({ text: "注：两案例已完成端到端验收；样例报告部分使用演示数据，正式应用按真实课题产出。",
          font: CJK, size: 17, color: MUTED })] }),

      /* ── 八、建议 ── */
      h1("八、下一步建议", true),
      num("n1")([b("小范围试点"), t("：选 2–3 个业务条线，各产出 1 份真实课题报告，检验三大能力在实战场景的贴合度；")]),
      num("n1")([b("接入专业检索源"), t("：配置 Tavily API 密钥后检索结果更结构化，可直接引用，提升信息获取效率；")]),
      num("n1")([b("建立报告资产库"), t("：统一沉淀报告与来源台账，形成可复用的行业研究数据资产；")]),
      num("n1")([b("设月度指标跟踪机制"), t("：固定一组宏观/行业指标，按月自动刷新同一框架下的研究报告；")]),
      num("n1")([b("按反馈扩充行业模板"), t("：针对消费、医药、TMT 等高频赛道扩充方法论模板，持续打磨。")]),
      space(),
      callout("一句话总结", [
        t("三大能力支柱的核心，不是「多了一个会写报告的 AI」，而是"),
        b("把 AI 驱动的信息获取工具、咨询级写作方法论与专业排版渲染管线，融合成一条可复制的研究生产线"),
        t("——信息广泛且可溯、写作有据且专业、交付物一次成型，"),
        b("能力沉淀为组织资产而非留在个人手中"), t("。"),
      ]),
      new Paragraph({ spacing: { before: 120 },
        border: { top: { style: BorderStyle.SINGLE, size: 4, color: "D7DDE3", space: 4 } },
        children: [new TextRun({
          text: "附件：两份样例报告 PDF（工业机器人 / 企业级开发 Agent 选型）。本材料及所述工具由 Hank Zhao 设计建设。",
          font: CJK, size: 17, color: MUTED })] }),
    ],
  }],
});

Packer.toBuffer(doc).then((buf) => {
  const out = path.join(A, "智能行业研究助手建设汇报_v2.0.docx");
  fs.writeFileSync(out, buf);
  console.log("written", buf.length, "bytes →", out);
});
