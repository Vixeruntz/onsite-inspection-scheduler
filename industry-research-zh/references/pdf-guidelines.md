# WeasyPrint + 中文字体出 PDF

本文件讲清出 PDF 的管线、`build_report.py` 的用法、以及中文渲染的注意事项与排错。

## 1. 管线总览

```
中文 Markdown ──► python-markdown 转 HTML ──► 套 templates/report_template.html
            ──► 注入 @font-face(内置CJK字体, 绝对file://路径) + 封面/目录/正文
            ──► WeasyPrint 渲染 ──► PDF
```

`build_report.py` 处理了关键细节：

- **本地图片**：`base_url` 设为 Markdown 所在目录，故正文里 `charts/x.png` 这类相对路径能正确解析嵌入。
- **字体解耦**：`@font-face` 用**绝对 file:// 路径**指向内置字体，与图片的 `base_url` 互不干扰——这是“图能显示 + 中文不掉字”能同时成立的原因。
- **目录页码**：用 WeasyPrint 的 `target-counter` 自动算出每章真实页码。
- **长表格分页**：`thead` 自动在每页重复表头；`tr` 避免被跨页切断。
- **图不割裂**：`<figure>` 设 `break-inside:avoid`。

## 2. 用法

```bash
python scripts/build_report.py <报告.md> -o <报告.pdf>

# 常用可选项
python scripts/build_report.py report.md -o report.pdf \
  --title "标题覆盖" --subtitle "副标题覆盖" \
  --toc-depth 3 \           # 目录收录到三级标题
  --html-out /tmp/r.html \  # 同时导出中间 HTML（调试排版用）
  --verbose                 # 显示 WeasyPrint 渲染日志
```

成功后脚本把生成 PDF 的**绝对路径**打印到 stdout 末行。

## 3. 中文不乱码的三道保险

1. **打包字体**：`assets/fonts/` 里随技能带 Noto Sans CJK / 思源黑体（`setup.sh`/`Dockerfile` 会补齐）。
2. **绝对路径注入**：脚本把字体以 `file://` 绝对路径写进 `@font-face`，不依赖系统字体目录。
3. **字体栈兜底**：模板 `font-family` 末尾叠加多种系统 CJK 字体，万一内置字体缺失也尽量不出豆腐块。

只要 `assets/fonts/` 非空，正常不会出现中文/负号方块。

## 4. 系统依赖（WeasyPrint 的native库）

WeasyPrint 依赖 Pango / Cairo / GDK-PixBuf / HarfBuzz / Fontconfig 等系统库。**这些用 pip 装不上，必须装系统包**：

- **macOS**：`brew install pango cairo gdk-pixbuf libffi`（多数已随依赖装好）。
- **Ubuntu/Debian**：`apt-get install libpango-1.0-0 libpangocairo-1.0-0 libcairo2 libgdk-pixbuf-2.0-0 libffi-dev`（不同版本包名略有差异）。
- 这些都已写进本技能的 `setup.sh` 与 `Dockerfile`，照做即可；**Docker 路线最省心、跨机器最一致**。

## 5. 注意事项（WeasyPrint 的 CSS 子集）

WeasyPrint 不是浏览器，CSS 支持是**子集**。改模板时注意：

- **支持良好**：`@page` 与页边距框、`counter(page)`、`target-counter`（目录页码）、`string-set`/`string()`（页眉章节名）、`break-before/after/inside`、命名页、`thead` 跨页重复、`float`、绝对/相对定位、渐变、`@font-face`。
- **慎用 / 不支持**：复杂 Flexbox 与 Grid（支持有限，关键排版别依赖）、JS（完全不支持）、部分较新 CSS 函数。
- **已知坑**：不要给普通元素加 `counter-reset: page`——会让 `target-counter` 解析异常（目录页码全变成同一个数）。本模板已规避，页码采用自然连续编号。
- **弃用前缀**：用标准属性（如 `hyphens` 而非 `-weasy-hyphens`）。

改完 CSS 用 `samples/sample_report.md` 重渲染、逐页核对再用。

## 6. 排错速查

| 现象 | 原因 / 处理 |
| --- | --- |
| `无法导入 WeasyPrint` / `libpango not found` | 系统库没装。跑 `setup.sh` 或用 Docker。 |
| 中文/负号变方块 | `assets/fonts/` 为空或没被加载。补字体后重渲染。 |
| 图片不显示 | 图片路径不对，或没先跑 `make_chart.py`。确认 PNG 存在且 Markdown 里是相对路径。 |
| 目录页码全是 1 | 模板里误加了 `counter-reset: page`。删掉即可（本模板已规避）。 |
| 表格头不重复 / 被切断 | 确认用的是本模板（`thead{display:table-header-group}`）。 |
| PDF 体积过大 | 图表 `dpi` 调低（如 150）；或字体只保留实际用到的字重。 |
| 渲染报 CSS 警告 | 多为弃用前缀或不支持特性；按提示改用标准写法。 |

## 7. 跨机器一致性

要在不同电脑得到**逐像素一致**的 PDF，用 `Dockerfile`：它锁定了系统库版本、字体与 `requirements.txt` 里的 Python 包版本。`docker build` 后在容器内跑 `build_report.py`，产出与开发机一致。这条路线与用哪个 agent 无关——三家 agent 都只是 shell 出去在容器/本机跑同一套 Python。
