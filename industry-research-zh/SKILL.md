---
name: industry-research-zh
description: 中文行业研究与经济/金融指标跟踪技能。当用户需要做行业研究、产业分析、市场研究、竞品对比、赛道分析、公司/主题调研，或要跟踪 GDP、CPI、PMI、利率、社融、行业景气度等经济金融指标，或要生成万字级中文长篇研究报告并输出排版精美、中文不乱码的 PDF 时，必须使用本技能。本技能用英文检索优质资料、用中文撰写，遵循多阶段深度研究流程（界定范围→检索规划→并行检索→来源可信度评估→交叉验证→撰写→自我批判查漏→修订→排版），并用自带脚本自动生成中文图表与专业 PDF。触发词：行业研究、产业研究、市场分析、行业报告、研究报告、竞品分析、赛道研究、市场规模、宏观/经济/金融指标跟踪、生成中文长报告、出 PDF。
---

# 中文行业研究 Skill（industry-research-zh）

把“一个行业 / 公司 / 主题的研究需求”变成一份 **≥ 10000 中文字、带引用编号、含表格与数据图表、排版专业的中文 PDF 研究报告**。核心信条：**用英文检索优质一手资料，用中文撰写**；**每个关键结论后紧跟引用编号**；**先自检通过、再出 PDF**。

> 路径约定：下文命令里的 `scripts/`、`templates/`、`references/` 等都相对**本技能根目录**（即本 `SKILL.md` 所在目录）。执行时请用该目录的真实路径替换，或先 `cd` 到该目录再运行。脚本内部会用 `Path(__file__)` 自行定位技能根，因此从任意工作目录调用都能找到字体与模板。

> 联网检索约定：凡涉及“上网查资料”，一律**使用你当前运行环境中可用的联网检索 / 浏览能力**获取英文资料（不同 agent 工具不同，本技能不依赖任何特定工具）。若环境完全离线，则基于已有知识撰写，并在报告中显著标注“未经联网核验”。

## 何时用本技能

用户出现这类需求即应触发：做某行业/赛道/公司的研究报告、市场规模与竞争格局分析、竞品对比、产业链梳理、投资逻辑，或要持续跟踪宏观/行业经济金融指标，或明确要求“写一份长报告 / 出中文 PDF”。

## 运行时准备（与用哪个 agent、哪个模型无关）

本技能的能力都封装在自带的 Python/Shell 脚本里，agent 只需在命令行调用。**模型无关**：技能内不含任何模型名或模型参数配置，承载它的 agent 用什么模型都能执行。

**第 0 步 · 环境自检（首次使用 / 新电脑必做）**——纯标准库脚本，裸 Python 即可运行：
```bash
python3 scripts/check_env.py        # 扫描依赖/系统库/字体，缺什么直接给当前平台的安装命令
```
全绿即可开工；有 ❌ 时按输出的“修复”指引补齐（二选一）：

- **Docker（最稳）**：`docker build -t industry-research-zh .`，之后在容器内跑脚本，跨电脑产出一致。
- **本地**：运行 `bash setup.sh`（自动在 macOS/Ubuntu 装好 WeasyPrint 系统库、CJK 字体与 `pip install -r requirements.txt`）。

补齐后重跑 `check_env.py` 确认全绿。字体随技能打包在 `assets/fonts/`（思源黑体 / Noto Sans CJK），是“中文不乱码、PDF 不掉字”的关键；若该目录为空，`setup.sh` / `Dockerfile` 会自动从公开镜像补齐。

## 主流程（多阶段研究）

按顺序推进；细节下沉到 `references/`，**到对应步骤再去读对应文件**，避免一次性塞满上下文。

**阶段 0 · 界定范围**
明确研究对象、地域、时间范围、目标读者与交付深度。把模糊需求拆成可检索的子问题清单。

**阶段 1 · 检索规划与并行检索（英文检索）**
用英文构造检索式，覆盖：市场规模与增速、产业链、竞争格局、下游需求、政策、技术趋势、风险。优先权威来源（统计局/央行/行业协会/头部机构/公司财报/学术）。检索方法、来源可信度分级与多源交叉验证 → 读 [`references/methodology.md`](references/methodology.md)。
**可选数据源**：若已配置 `TAVILY_API_KEY`，可优先用自带的 Tavily 脚本做结构化检索（结果更干净、可直接引用）；**未配置则用环境中可用的联网能力（默认，行为不变）**。详见 [`references/data-sources.md`](references/data-sources.md)。
```bash
python scripts/tavily_search.py check                          # 先确认 key 是否配好（不发网络请求）
python scripts/tavily_search.py search "<英文 query>" --max-results 8 [--as-sources]
python scripts/tavily_search.py extract <url>                  # 抽取来源正文，便于精读与精确引用
```

**阶段 2 · 指标跟踪（如涉及经济/金融指标）**
GDP/CPI/PMI/利率/社融/行业景气度等的口径、单位、时间序列处理、转表格与趋势图、**强制标注口径与统计截止日期** → 读 [`references/financial-indicators.md`](references/financial-indicators.md)。若已配置 Tavily，可用 `tavily_search.py search "<query>" --topic finance` 取最新指标数据（可选）。

**阶段 3 · 撰写（中文撰写，渐进式分章节）**
先列详细大纲与引用计划，再逐章写。**动笔前先读** [`references/writing-methodology.md`](references/writing-methodology.md)——结构化写作纪律：金字塔（结论先行，全文/章/段三级）、MECE（分类不重不漏）、SCQA 入题、图表必答 so-what、经典分析框架按章对位选用。语言风格按**顶级咨询基调**——冷静（数据制造冲击、形容词降温）、中立（事实与判断分离、多空对称）、专业（口径严谨、判断带条件），负面词清单与改写手法 → [`references/style-guide.md`](references/style-guide.md)，**动笔即规避，别等质检打回**。万字长文如何分章节渐进生成、引用编号全篇不串号、参考来源表不丢条目 → 读 [`references/report-assembly.md`](references/report-assembly.md)。报告结构模板见 [`templates/report_template.md`](templates/report_template.md)。
若上下文被压缩、需要分多次续写，遵循 → [`references/continuation.md`](references/continuation.md)。

**阶段 4 · 配图**
把关键数据做成图表：用脚本生成（中文标签不乱码）。图表规范与 JSON 规格 → 读 [`references/chart-generation.md`](references/chart-generation.md)。生成命令：
```bash
python scripts/make_chart.py --spec <图表规格.json> --outdir <报告所在目录>
```
图片输出到报告目录下（如 `charts/xxx.png`），在 Markdown 里用 `![图 N　图题](charts/xxx.png "https://源头URL")` 引用——alt 文本自动成为图注，**title 里的 URL 自动变成图注里可点击的“数据来源↗”超链接（必填）**；图表规格里再配 `source_url` 让 URL 同时印在图底（打印可见）。

**阶段 5 · 自我批判与查漏**
站在挑剔读者角度回看：有没有缺乏来源支撑的论断？关键数据是否标了口径与日期？是否回答了阶段 0 的每个子问题？发现遗漏就回到阶段 1–4 补。内容自检 → `references/methodology.md` 的“自我批判”一节；写作结构自检（结论是否先行、分类有无重漏、图表是否都有解读）→ `references/writing-methodology.md` 第 7 节“落笔自检清单”。

**阶段 6 · 自检（三道关卡，必须全过，否则回去补）**
出 PDF 前**必须**通过三道质检，一条命令跑完并汇总：
```bash
python scripts/qa_report.py <报告.md>            # 结构关 + 来源关 + 文风关 一键串跑，三关全过才放行
```
任一关不过，按其输出的逐条修复指引改完后重跑。需要单独排查某一关时可分别调用：
`validate_report.py`（结构：字数/章节/引用/图表源头链接/结论支撑）、`verify_citations.py`（来源：非空/无悬空/URL 可达，离线自动降级）、`check_style.py`（文风：重复/AI 套话/咨询语气/数字标点规范）。

**阶段 7 · 出 PDF（最后一步）**
```bash
python scripts/build_report.py <报告.md> -o <报告.pdf>
```
管线为：中文 Markdown → 套 HTML 模板 → WeasyPrint 渲染 → PDF，自动处理封面、目录页码、本地图片、长表格分页。排版/字体规范 → [`references/html-styling.md`](references/html-styling.md) 与 [`references/pdf-guidelines.md`](references/pdf-guidelines.md)。

## 核心行为准则（务必遵守）

1. **英文检索、中文撰写**：用英文获取更优质、更一手的资料，但成稿一律中文。
2. **正文 ≥ 10000 字**：不含参考来源列表。篇幅不够要靠加深分析、补充数据与案例来达到，**不要灌水**。实操上按 11000 字做大纲预算（每章分配目标字数），避免收尾贴线返工；中英混排时英文与数字不计入字数，预算要相应上调。
3. **结论必带引用**：每个关键结论/数据后紧跟 `[n]` 引用编号，`n` 对应“参考来源”章节里的条目；全篇编号从 1 连续、不串号。
4. **先自检、再出 PDF**：`validate_report.py` 与 `verify_citations.py` 都通过后，才执行 `build_report.py`。
5. **数据必标口径与日期，图表必带源头超链接**：任何具体数值（尤其经济金融指标、市场规模）都要标注来源、统计口径与截止日期；每张图表必须通过图片 title 携带数据源头 URL（`validate_report.py` 会强制检查），渲染后图注可点击直达来源。
6. **诚实**：示例/估算数据要显式标注；离线无法核验时要说明；不要把不确定包装成确定。
7. **结构化写作**：结论先行（金字塔：摘要“核心判断”一句话先行、每章首段即本章结论、每段首句即主旨）；分类不重不漏（MECE）；每张图表后必须紧跟“这意味着什么”的解读（so-what）。细则见 `references/writing-methodology.md`。
8. **文风冷静中立专业**：忌啰嗦重复、忌 AI 套话（“值得注意的是/综上所述/赋能”之类）、忌情绪化与绝对化（“爆发式/必然/毫无疑问”）、禁感叹号与 emoji；让数据制造冲击、判断带条件与来源。负面清单与改写手法见 `references/style-guide.md`，由 `check_style.py` 把关。

## 目录速查

| 路径 | 作用 |
| --- | --- |
| `references/methodology.md` | 多阶段研究法：英文检索、来源分级、交叉验证、自我批判 |
| `references/writing-methodology.md` | 结构化写作：金字塔/MECE/SCQA/so-what/分析框架选用（动笔前必读） |
| `references/style-guide.md` | 语言风格：顶级咨询的冷静中立专业 + 负面词清单 + 改写手法（动笔前必读） |
| `references/report-assembly.md` | 万字长文的渐进式分章节生成与引用管理 |
| `references/continuation.md` | 超长报告 / 上下文被压缩后的自动续写协议 |
| `references/financial-indicators.md` | 经济/金融指标口径、时间序列转表格与趋势图 |
| `references/chart-generation.md` | 图表规范 + `make_chart.py` 的 JSON 规格 |
| `references/html-styling.md` | 中文报告 HTML/CSS 排版规范（封面/目录/表格/图注） |
| `references/pdf-guidelines.md` | WeasyPrint + 中文字体出 PDF 的管线与排错 |
| `references/data-sources.md` | **可选**数据源 Tavily 的配置与用法（API key + search/extract） |
| `templates/report_template.md` | 中文报告结构模板（直接复制改写） |
| `scripts/check_env.py` | 环境自检：依赖扫描 + 平台对应安装指引（纯标准库，首次使用先跑） |
| `scripts/*.py` | 出图 / 出 PDF + 三道质检（结构 `validate` / 来源 `verify` / 文风 `check_style`）+ 可选 `tavily_search.py` 检索 |
| `samples/` | 可直接参考的样例报告（Markdown + PDF + 图表） |

需要看完整端到端示例时，`samples/sample_report.md` 是一份已通过全部自检、可直接 `build_report.py` 出 PDF 的范文，照着它的结构、引用与图表用法写即可。

---

<sub>industry-research-zh　·　Designed by Hank Zhao</sub>
