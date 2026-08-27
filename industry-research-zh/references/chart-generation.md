# 数据图表生成规范

用 `scripts/make_chart.py` 把数据变成**中文标签不乱码**的 PNG，供报告 HTML/PDF 引用。本文件给出调用方式、JSON 规格与每种图型的示例。

## 1. 为什么用脚本出图

- **中文不乱码**：脚本启动时自动注册 `assets/fonts/` 下的内置 CJK 字体并设 `axes.unicode_minus=False`，解决两大经典问题——中文显示成“□□□”、负号显示成方块。
- **字体路径动态解析**：脚本用 `Path(__file__)` 定位技能根目录再找字体，技能装在任何位置都能用，**不依赖系统是否装了中文字体**。
- **风格统一**：内置专业配色与样式（去边框、淡网格、数据来源标注），出图风格与报告一致。

## 2. 调用方式

```bash
# 单图或多图：spec 为 JSON 文件
python scripts/make_chart.py --spec chart.json --outdir <报告所在目录>

# 从 stdin 读规格
echo '{"type":"bar","x":["A","B"],"series":[{"name":"销量","data":[3,5]}],"output":"charts/x.png"}' \
  | python scripts/make_chart.py --spec - --outdir .

# 自检 / 看效果
python scripts/make_chart.py --demo --out /tmp/demo.png
```

- `--outdir` 是相对 `output` 路径的基准目录，一般传**报告所在目录**，这样 `output: "charts/x.png"` 就落在报告旁边。
- 成功后脚本把所生成 PNG 的**绝对路径**打印到 stdout 末行，便于在 Markdown 里引用。

## 3. JSON 规格

### 单图
```json
{
  "type": "combo",
  "title": "中国某行业市场规模与同比增速（2019–2024）",
  "x": ["2019","2020","2021","2022","2023","2024"],
  "series": [{"name": "市场规模（亿元）", "data": [365,423,587,686,752,845]}],
  "secondary_series": [{"name": "同比增速", "data": [-2.1,15.9,38.8,16.9,9.6,12.4]}],
  "ylabel": "市场规模（亿元）",
  "y2label": "同比增速",
  "value_labels": true,
  "source": "数据来源：示例数据，口径为出货额，统计截止 2024-12-31。",
  "output": "charts/market_size.png"
}
```

### 一个文件出多张图
```json
{ "charts": [ { /* 图1 spec */ }, { /* 图2 spec */ } ] }
```

### 字段说明

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `type` | 是 | `line` / `bar` / `barh` / `grouped_bar` / `stacked_bar` / `area` / `pie` / `combo` |
| `x` | 是 | 类目轴标签（pie 时为各扇区标签） |
| `series` | 是 | `[{name, data, color?}]`；单系列图取第一个 |
| `secondary_series` | combo | 画在次轴的折线（如增速/比率） |
| `title` / `xlabel` / `ylabel` / `y2label` | 否 | 标题与轴标题 |
| `source` | 强烈建议 | 数据来源 / 口径 / 截止日期，显示在图底 |
| `source_url` | 强烈建议 | 数据源头 URL，追加印在图底来源行（打印可见）；可点击链接由 Markdown 图片 title 承载（见第 5 节） |
| `output` | 否 | 输出 PNG 路径（相对 `--outdir`），默认 `chart.png` |
| `value_labels` | 否 | 柱状图顶端标数值 |
| `percent` | 否 | y 轴格式化为百分比（如渗透率、增速） |
| `percent_secondary` | combo | 次轴格式化为百分比，默认 true |
| `legend` | 否 | 是否显示图例；默认多系列才显示 |
| `ylim` | 否 | `[min,max]` 固定 y 轴范围 |
| `figsize` / `dpi` | 否 | 默认 `[8.2,4.6]` / `160`，适配 A4 正文宽度 |

## 4. 各图型怎么选

| 场景 | 推荐图型 |
| --- | --- |
| 规模 + 增速 | `combo`（柱+折线双轴） |
| 单指标趋势 | `line` 或 `area` |
| 多指标/多主体趋势对比 | `line`（多系列） |
| 跨类目数值对比 | `bar` / `barh`（类目多用 barh） |
| 多主体分组对比 | `grouped_bar`（如 2023 vs 2024） |
| 结构占比随时间 | `stacked_bar` |
| 某一时点结构占比 | `pie`（环形） |
| 百分比类（渗透率/国产化率/增速） | 任意 + `"percent": true` |

## 5. 在报告里引用图（源头超链接为必填项）

在 Markdown 里这样写——alt 文本自动成为图注，**title 必须写数据源头 URL**：

```markdown
![图 1　中国某行业市场规模与同比增速（2019–2024）](charts/market_size.png "https://www.stats.gov.cn/")

<!-- 也支持自定义链接文字：标签|URL -->
![图 2　厂商份额](charts/share.png "IFR 原始报告|https://ifr.org/")
```

`build_report.py` 会把独立成段的图片包成 `<figure>`、alt 作 `<figcaption>`，并把 title 里的 URL
渲染成图注末尾**可点击的“数据来源↗”超链接**（PDF 内可直接点开源头页面）。
图题建议统一编号“图 1 / 图 2 …”。

为什么强制：图表是报告里最容易被截图传播、脱离上下文的部分——把源头链接钉在图注上，
读者无论从哪里看到这张图，都能一键回溯数据出处。`validate_report.py` 的“图表 · 来源超链接”
检查项会硬性把关：**缺 title URL 的图片会导致校验失败**。`verify_citations.py` 也会把这些
URL 与参考来源 URL 一起做格式与可达性核验。

与 `source_url` 的配套关系：图片 title 负责**可点击**（电子版），图表规格里的 `source_url`
负责**印在图底**（打印版可见），两者写同一个 URL 即可。

## 6. 自动防重叠（无需作者操心）

脚本内置了排版保护，作者只管填数据：

- **图底来源行自动换行**：`source + source_url` 超出图宽时按 CJK 双宽折行（最多 3 行），底边距随行数自动加大；
- **数值标签头部余量**：开 `value_labels` 或画折线时，y 轴顶部自动留 8% 空间（combo 次轴 6%），标签不会顶到标题；
- **标签白底**：数值标签带半透明白底，combo 图中折线穿过柱顶时依然可读；
- **旋转标签 / xlabel 的底边距**：类目 >8 自动旋转 35°，底边距相应增加，与来源行不打架。

若仍嫌挤，调大 `figsize`（如 `[9.5, 5.2]`）即可。

## 7. 排错

- **出现方块/豆腐块**：说明没用到内置字体。确认 `assets/fonts/` 下有 `.otf/.ttf`；没有就先跑 `setup.sh` 补字体。脚本找不到内置字体会退回系统字体并在 stderr 警告。
- **负号变方块**：脚本已设 `axes.unicode_minus=False`；若仍异常，多半是被自定义 rcParams 覆盖，检查调用环境。
- **图太宽/太挤**：调 `figsize`；类目过多时用 `barh`，或脚本会自动旋转 x 标签。
- **想要更高清**：调 `dpi`（如 200）。注意 PDF 体积会增大。
