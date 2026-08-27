# 中文报告 HTML / CSS 排版规范

本文件说明 `templates/report_template.html` 的设计与可定制点。模板面向**专业咨询报告风格**：封面、目录、章节层级、条纹表格、图注、页眉页脚，并以 CJK 字体全程兜底，确保 WeasyPrint 不出“豆腐块”。

通常你**不需要改模板**——直接写 Markdown，`build_report.py` 会自动套用。本文件供需要定制视觉风格时参考。

## 1. 模板工作方式

`build_report.py` 读取模板，替换其中的占位符，再交 WeasyPrint 渲染：

| 占位符 | 注入内容 |
| --- | --- |
| `<!--FONT_FACE-->` | 由脚本根据 `assets/fonts/` 实际字体生成的 `@font-face`（**绝对 file:// 路径**） |
| `<!--RUNNING_TITLE-->` | 页眉左上角的报告名（取自 frontmatter `title`） |
| `<!--COVER_TITLE-->` / `<!--COVER_SUBTITLE-->` | 封面主副标题 |
| `<!--COVER_META-->` | 封面信息块（编制单位/分析师/日期/密级…） |
| `<!--COVER_FOOTNOTE-->` | 封面底部说明 |
| `<!--TOC-->` | 自动生成的目录（含页码） |
| `<!--CONTENT-->` | 正文（Markdown 转成的 HTML） |

字体通过绝对 `file://` 路径注入，与图片的 `base_url` 解耦——这正是“PDF 不掉字、相对图片也能解析”的关键。详见 `pdf-guidelines.md`。

## 2. 字体策略（CJK 全程兜底）

- `@font-face` 把内置字体登记为 `Noto Sans CJK SC`（或所放字体的真实族名）。
- 全局 `font-family` 用变量 `--cjk`，其字体栈为：内置 Noto → 思源黑体 → PingFang SC → 微软雅黑 → 文泉驿 → `sans-serif`。
- 这样即便某台机器没有内置字体，也会退到系统 CJK 字体，**最大程度避免豆腐块**。
- 想换字体：把新字体放进 `assets/fonts/`（脚本会自动登记并按文件名推断字重 Regular/Bold/...），并确保模板字体栈里包含其族名即可。

## 3. 视觉规范

- **封面**：顶部蓝色渐变色带 + 大号深蓝主标题 + 副标题 + 分隔线 + 信息块；底部一条说明。无页眉页脚。
- **目录**：自动收录 `#`(一级) 与 `##`(二级) 标题，右侧对齐真实页码（WeasyPrint `target-counter`），点线引导。
- **章节层级**：
  - `#` 一级标题：深蓝、底部粗线、**另起一页**（每章新开一页，咨询报告惯例）。
  - `##` 二级标题：辅助蓝、左侧色条。
  - `###` 三级标题：深色加粗。
- **正文**：正文两端对齐、1.75 行距，适配中文阅读。
- **表格**：表头深蓝底白字，偶数行浅蓝斑马纹，跨页自动重复表头。
- **图表**：`<figure>` 居中，`<figcaption>` 图注，整体避免跨页割裂。
- **引用块**（`> …`）：淡蓝信息框，适合放“数据口径/注”。
- **页眉**：左=报告名，右=当前章节名（`string(chapter)`）。**页脚**：居中页码 `— N —`。

## 4. Markdown 写法约定（决定排版效果）

- 章节用 `#`/`##`/`###` 分级；**报告标题不要写进正文 `#`**，而是放在 frontmatter `title`（封面用）。
- 图片独立成段：`![图 N　图题](charts/x.png "https://源头URL")`，alt 即图注，**title 里的 URL 会渲染成图注末尾可点击的“数据来源↗”**（必填，校验器把关）。
- 正文 `[n]` 引用与来源里的裸 URL 会被 `build_report.py` 自动转成可点击链接（内链跳转 / 外链直达），无需手写 HTML。
- 表格用标准 Markdown 表格语法。
- “数据口径/注”用引用块 `> **数据口径**：……`。
- 参考来源章节标题加 `{.references}`：`# 参考来源 {.references}`，套用窄行距、URL 换行样式。
- 需要强调用 `**粗体**`。

## 5. frontmatter（封面信息）

报告 Markdown 顶部可写 YAML 风格 frontmatter：

```markdown
---
title: 中国某行业研究报告
subtitle: 2025 年市场格局与投资展望
author: 行业研究团队
org: 某某研究院
coverage: 研究范围说明
date: 2025-06
version: v1.0
confidential: 内部资料，请勿外传
footnote: 自定义封面底注（可选）
---
```

- 这些字段会进封面信息块；未识别的自定义字段也会原样展示（label=字段名）。
- `date` 缺省时自动取当天年月。
- 也可用命令行覆盖：`build_report.py report.md --title "…" --subtitle "…"`。

## 6. 常见定制

- **改主题色**：模板 `:root` 里的 `--accent`/`--accent2`（主/辅蓝）一改全局生效。
- **改纸张/页边距**：`@page { size: A4; margin: … }`。
- **目录层级**：`build_report.py --toc-depth 3` 可把三级标题也收进目录。
- **页眉页脚**：改 `@page` 的 `@top-left/@top-right/@bottom-center`。

> 改 CSS 时务必只用 WeasyPrint 支持的特性（见 `pdf-guidelines.md` 的“注意事项”），改完用 `samples/sample_report.md` 重渲染验证。
