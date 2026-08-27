# 可配置数据源（Tavily）

本技能的联网检索默认是 **agent 无关** 的：用你当前环境中可用的联网检索/浏览能力即可。
在此之上，技能额外提供一个**可选**的结构化数据源 **Tavily**（面向 AI 的检索 API），
配置 API key 后可获得更干净、可直接引用的英文检索结果与网页正文。

> 重要：**这是可选项。** 不配置 Tavily，技能完全照常工作——只是改用环境中可用的联网能力。
> 配不配 Tavily，都不影响“用英文检索、用中文撰写、结论带引用、出 PDF”这套主流程。

## 1. 它能做什么

`scripts/tavily_search.py` 封装了 Tavily 官方 SDK（`tavily-python`），提供三个子命令：

| 子命令 | 作用 |
| --- | --- |
| `search "<query>"` | 结构化检索，返回标题 / URL / 日期 / 摘要（可选附正文摘录、综合回答） |
| `extract <url> …` | 按 URL 抽取干净正文，便于精读与**精确引用**原文 |
| `check` | 仅检查 key 配置（不发网络请求），排查“是否配好了” |

`topic` 支持 `general / news / finance`——其中 **`finance` 适合经济/金融指标跟踪**，
`news` 适合时效性强的信息。

## 2. 申请并配置 API key

1. 到 [tavily.com](https://tavily.com) 注册，获取形如 `tvly-xxxxxxxx` 的 API key。
2. 配置（任选其一，优先级从高到低）：

   ```bash
   # 方式一（推荐）：环境变量
   export TAVILY_API_KEY=tvly-你的key

   # 方式二：指定密钥文件
   python scripts/tavily_search.py search "..." --api-key-file /路径/tavily.key

   # 方式三：默认密钥文件（位于技能目录之外，不会被打包/安装/软链带走）
   mkdir -p ~/.config/industry-research-zh
   echo 'tvly-你的key' > ~/.config/industry-research-zh/tavily.key
   ```
   - 解析顺序：`--api-key`（不推荐）→ `TAVILY_API_KEY` 环境变量 → `--api-key-file` → `~/.config/industry-research-zh/tavily.key`（遵循 `XDG_CONFIG_HOME`）。
   - Docker 下用 `-e TAVILY_API_KEY` 把 key 注入容器：
     `docker run --rm -e TAVILY_API_KEY -v "$PWD:/work" -w /work industry-research-zh ...`
3. 验证：`python scripts/tavily_search.py check`（应显示来源与掩码，如 `tvly-••••7890`）。

> **安全**：脚本**绝不回显完整 key**，也不会把 key 写进技能目录或日志；`--api-key` 直传会告警（进程列表可见）。请勿把真实 key 提交进仓库或随技能打包。

## 3. 用法示例

```bash
# 检索（建议英文查询，命中更优质一手资料）
python scripts/tavily_search.py search "China industrial robot market size 2024 IFR" \
    --topic finance --max-results 8

# 直接产出“参考来源”条目，便于落进引用台账（格式与 verify_citations.py 对齐）
python scripts/tavily_search.py search "lithium battery capex 2024" --as-sources

# 限定权威域名
python scripts/tavily_search.py search "manufacturing PMI China" \
    --include-domains stats.gov.cn,pbc.gov.cn

# 抽取某来源正文用于精读 / 精确引用
python scripts/tavily_search.py extract https://ifr.org/some-report --format markdown

# 机器可读输出
python scripts/tavily_search.py search "..." --json
```

退出码：`0` 成功 / `2` 用法或参数错误 / `3` 未配置 key（可选，可改用其他联网能力）/
`4` 网络或超时 / `5` 鉴权失败 / `6` 用量超限。

## 4. 如何融入研究流程

- **阶段 1（检索）**：把英文检索式交给 `search`，得到的 URL/标题/摘要登记进来源台账（见 `report-assembly.md` 的“引用计划”），分配 `[n]` 编号。
- **精读**：对关键来源用 `extract` 取全文，确保引用的数据/原话准确，避免“二手转引失真”。
- **阶段 2（金融指标）**：用 `--topic finance` 取最新指标值，并按 `financial-indicators.md` 的“占位→取数→回填”流程更新数值、口径与截止日期。
- **核验**：写完后照常跑 `verify_citations.py`——无论来源来自 Tavily 还是其他渠道，都要每条非空、无悬空引用、URL 合法。

## 5. 与“默认联网能力”的关系

- 有 Tavily key：可优先用它做结构化检索（结果更干净、可直接引用），需要时再辅以环境自带的浏览能力。
- 没有 Tavily key：完全回退到环境中可用的联网检索/浏览能力，主流程不变。
- 二者并不互斥；Tavily 只是“锦上添花”的可选数据源，技能的可移植性与跨 agent 通用性不受影响。

## 6. 依赖与安装

`scripts/tavily_search.py` 依赖官方 `tavily-python`，安装方式有两条互补路径：

1. **随技能安装（推荐）**：`tavily-python` 已写入 `requirements.txt`，`setup.sh` / `Dockerfile`
   会一并装好。
2. **运行时自动安装（兜底）**：即便没跑过 setup，首次真正调用 `search` / `extract` 时，
   脚本检测到未安装会**自动执行 `pip install tavily-python`（装进当前解释器）**再继续。

   - 想关闭自动安装：设环境变量 `IRZH_NO_AUTO_INSTALL=1`，此时脚本只提示手动安装命令。
   - 若在 Homebrew/系统 Python 上自动安装因 “externally-managed” 失败，请先建虚拟环境
     或运行 `setup.sh`（会建 `.venv`），再重试。

手动安装命令：

```bash
pip install tavily-python
```
