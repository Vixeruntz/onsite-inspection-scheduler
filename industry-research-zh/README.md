# industry-research-zh

> **Designed by Hank Zhao**　·　v1.5（2026-06）：工程化与咨询化双加固——新增一键三关 `qa_report.py`、完整性自检套件 `selftest.py`+负样本夹具（防校验器静默退化）、数字与标点规范检测（全角数字/％/千分位混用）、模板内置“关键判断—验证指标—证伪条件”表；此前 v1.4.x 含文风关与真实课题实测修复

一个**跨 Agent 通用**的中文行业研究 Skill：把“一个行业 / 公司 / 主题的研究需求”变成一份 **≥ 1 万中文字、带引用编号、含表格与数据图表、排版专业的中文 PDF 研究报告**。

- **用英文检索优质资料、用中文撰写**；多阶段深度研究（界定→检索→来源评估→交叉验证→撰写→自检→修订→排版）。
- 自带脚本：出中文图表（不乱码）、出专业 PDF（不掉字）、字数/章节/引用校验、来源核验。
- 遵循 [agentskills.io](https://agentskills.io) 的 **SKILL.md 开放标准**，**一份技能**即可在 **Claude Code / OpenAI Codex CLI / Hermes Agent** 三者上加载运行。

> 设计原则：frontmatter 只用 `name` + `description` 两个通用字段；所有能力封装进自包含脚本，由 agent 命令行调用；不依赖任何单一 agent 的原生工具/专属特性；脚本路径全部相对技能根目录动态解析，装在任何位置都能用。

---

## 一、先准备运行时（与用哪个 agent、哪个模型无关）

> **模型无关声明**：本技能不锁定任何模型——全部文件中不含模型名、模型 ID 或模型参数配置；
> 它只依赖“承载 agent 能执行 shell 命令”这一项能力，agent 背后跑什么模型都不影响使用。

三家 agent 都只是 shell 出去跑同一套 Python，所以运行时只需准备一次。

**第 0 步 · 环境自检**（新电脑装好后先跑这个，纯标准库、无需任何依赖）：
```bash
python3 industry-research-zh/scripts/check_env.py
```
它会扫描 Python 版本、pip、全部 Python 依赖、WeasyPrint 系统库（能区分“包没装”和“缺 libpango”）、
CJK 字体、Docker 与 Tavily key，对每个缺失项给出**当前平台对应的安装命令**，全绿才算就绪。
`install.sh` 安装完成后也会自动运行一次该扫描。

环境补齐二选一：

### 路线 A：Docker（最稳，跨电脑一致）
```bash
cd industry-research-zh
docker build -t industry-research-zh .
# 之后在容器里跑脚本（把报告工作目录挂到 /work）：
docker run --rm -v "$PWD:/work" -w /work industry-research-zh \
  python /skill/scripts/build_report.py report.md -o report.pdf
```

### 路线 B：本地 setup.sh（macOS / Ubuntu）
```bash
cd industry-research-zh
bash setup.sh          # 装 WeasyPrint 系统库 + 中文字体 + pip 依赖（默认建 .venv）
```
`setup.sh` 会：在 macOS 用 Homebrew、在 Ubuntu/Debian 用 apt 安装 Pango/Cairo/GDK-PixBuf 等 WeasyPrint **系统库**（pip 装不了，必须系统装）；补齐 `assets/fonts/` 的内置 CJK 字体；`pip install -r requirements.txt`；最后做一次冒烟自检。

> **为什么要这一步**：WeasyPrint 依赖一组系统级 native 库，且中文 PDF 需要 CJK 字体。Docker / setup.sh 帮你一次搞定，避免“中文乱码 / 找不到 libpango”这类环境问题。详见 [`references/pdf-guidelines.md`](references/pdf-guidelines.md)。

---

## 可选 · 配置 Tavily 数据源

技能默认用“你当前环境中可用的联网能力”检索，**不依赖任何特定数据源**。在此之上提供一个**可选**的结构化检索源 **Tavily**（面向 AI 的检索 API）：配了 key 检索结果更干净、可直接引用；不配也完全不影响使用。

`tavily-python` 已写入 `requirements.txt`，随 `setup.sh` / `docker build` 一并安装。要启用只需配 key：

```bash
export TAVILY_API_KEY=tvly-你的key          # 推荐；到 https://tavily.com 申请
python scripts/tavily_search.py check        # 确认配好（显示来源与掩码，不回显完整 key）
python scripts/tavily_search.py search "China robot market 2024" --topic finance --max-results 8
# Docker：docker run --rm -e TAVILY_API_KEY -v "$PWD:/work" -w /work industry-research-zh \
#           python /skill/scripts/tavily_search.py search "..." 
```
key 也可放 `--api-key-file` 或默认文件 `~/.config/industry-research-zh/tavily.key`（在技能目录之外，不会被打包/安装带走）。详见 [`references/data-sources.md`](references/data-sources.md)。

---

## 二、安装到各 Agent

### 一键安装（推荐）
```bash
bash install.sh            # 自动探测本机的 Claude Code / Codex / Hermes，装进各自 skills 目录
bash install.sh --symlink  # 用软链接：改一处、三家同步（适合本地开发）
bash install.sh --all      # 三家都装（即使某 agent 未检测到也创建目录）
bash install.sh --project  # 项目级：装进当前项目的 .claude/skills、.codex/skills、.hermes/skills、skills/
```
探测不到某个 agent 会**静默跳过**。各 agent 的 skills 目录约定（已核对官方文档）：

| Agent | 用户级目录 | 项目级目录 | 加载方式 |
| --- | --- | --- | --- |
| Claude Code | `~/.claude/skills/` | `.claude/skills/` | 放进去即自动发现 |
| OpenAI Codex CLI | `~/.codex/skills/` | `.codex/skills/` | 需启用 skills（实验特性）并**开新会话** |
| Hermes Agent | `~/.hermes/skills/` | `.hermes/skills/` | 放进去即自动发现 |

### 手动安装
把整个 `industry-research-zh/` 目录拷进上表对应目录即可，例如：
```bash
cp -R industry-research-zh ~/.claude/skills/
cp -R industry-research-zh ~/.codex/skills/
cp -R industry-research-zh ~/.hermes/skills/
```

### 触发后各 agent 的差异
- **Claude Code**：放进 skills 目录后，描述命中即自动加载，无需额外操作。
- **Codex**：加完需在配置里启用 skills（实验特性），并**新开一个会话**才会被发现。
- **Hermes**：丢进 `~/.hermes/skills/` 自动发现。
- `agents/openai.yaml` 只对 Codex 有意义（UI 元数据），**其他 agent 会忽略**；缺省也能正常工作。

---

## 三、端到端使用示例

安装并准备好运行时后，在任一 agent 的会话里直接说需求即可，例如：

> “研究中国新能源汽车行业，输出一份中文 PDF 研究报告。”

agent 会按 SKILL.md 的多阶段流程：用英文检索 → 中文撰写 → 生成图表 → 跑校验 → 出 PDF。其手动等价命令大致是：

```bash
# 0) 进入报告工作目录（你的报告 .md 和 charts/ 放这里）
cd my_report_workspace

# 1) 生成图表（中文标签不乱码）
python /path/to/industry-research-zh/scripts/make_chart.py --spec charts.json --outdir .

# 2) 出 PDF 前先自检：一条命令串跑三道关卡（结构 / 来源 / 文风），全过才放行
python /path/to/industry-research-zh/scripts/qa_report.py report.md
#    （排查单关细节时仍可分别运行 validate_report / verify_citations / check_style）

# 3) 渲染 PDF
python /path/to/industry-research-zh/scripts/build_report.py report.md -o report.pdf
```

想看完整范例：[`samples/sample_report.md`](samples/sample_report.md) 是一份已通过全部自检的万字范文，[`samples/sample_report.pdf`](samples/sample_report.pdf) 是其渲染产物，照它的结构、引用与图表用法写即可。

---

## 四、目录结构

```
industry-research-zh/
├── SKILL.md                  # 主流程与行为准则（frontmatter 仅 name+description）
├── references/               # 按需加载的方法论/规范
│   ├── methodology.md          # 多阶段研究法：英文检索、来源分级、交叉验证、自我批判
│   ├── writing-methodology.md  # 结构化写作：金字塔/MECE/SCQA/so-what/框架选用
│   ├── style-guide.md          # 语言风格：顶级咨询冷静中立专业 + 负面词库 + 改写手法
│   ├── report-assembly.md      # 万字长文的渐进式生成与引用管理
│   ├── continuation.md         # 超长报告/上下文压缩后的续写协议
│   ├── financial-indicators.md # 经济/金融指标口径、时间序列转表与图
│   ├── chart-generation.md     # 图表规范 + make_chart.py 的 JSON 规格
│   ├── html-styling.md         # 中文报告 HTML/CSS 排版规范
│   ├── pdf-guidelines.md       # WeasyPrint + 中文字体出 PDF 与排错
│   └── data-sources.md         # 可选数据源 Tavily 的配置与用法
├── templates/
│   ├── report_template.md      # 中文报告结构模板（复制改写）
│   └── report_template.html    # 专业报告 HTML 模板（含 CJK @font-face）
├── assets/fonts/             # 内置思源黑体 / Noto Sans CJK（PDF 不掉字的关键）
├── scripts/                  # 自包含脚本（路径相对技能根动态解析）
│   ├── check_env.py            # 环境自检：依赖扫描+安装指引（纯标准库，装完先跑）
│   ├── _report_common.py       # 两个校验器共享的解析逻辑（防止判定漂移）
│   ├── make_chart.py           # 数据 → matplotlib → PNG（中文不乱码，自动防文字重叠）
│   ├── build_report.py         # md → html → PDF（WeasyPrint）
│   ├── validate_report.py      # 质检一·结构关：字数/章节/引用/图表源头链接
│   ├── verify_citations.py     # 质检二·来源关：来源核验（离线降级为格式校验）
│   ├── check_style.py          # 质检三·文风关：重复/AI套话/咨询语气/数字标点规范
│   ├── qa_report.py            # 一键三关：串跑三道质检并汇总（推荐入口）
│   ├── selftest.py             # 完整性自检：改动技能后一条命令回归（含负样本夹具）
│   └── tavily_search.py        # 可选：Tavily 结构化检索 / 正文抽取（需 API key）
├── tests/fixtures/           # 负样本夹具：防止校验器被改松后静默退化
├── agents/openai.yaml        # 可选：Codex UI 元数据（其他 agent 忽略）
├── samples/                  # 样例报告（md + pdf + charts）
├── requirements.txt          # 锁定版本的 Python 依赖
├── Dockerfile                # 跨电脑一致的运行时
├── setup.sh                  # 本地一键装系统库+字体+pip
├── install.sh                # 跨 agent 安装器（含 --symlink / --project）
└── README.md
```

---

## 五、字体来源

`assets/fonts/` 内置 **Noto Sans CJK SC（思源黑体同源，SIL Open Font License）**，随技能打包，保证开箱即用、中文不掉字。若该目录为空（例如未随仓库带字体），`setup.sh` / `Dockerfile` 会自动从公开镜像 [`notofonts/noto-cjk`](https://github.com/notofonts/noto-cjk) 下载 Regular 与 Bold 两个字重补齐——**字体问题不会甩给最终用户**。也可换成 [Adobe 思源黑体](https://github.com/adobe-fonts/source-han-sans/releases)：放入 `.otf` 即可，脚本会自动识别族名与字重。

---

## 六、维护与自检

修改过技能内任何脚本/模板/词库后，跑一条命令做全量回归：

```bash
python scripts/selftest.py
```

它会编译全部脚本、用范文验证三关全过、用 `tests/fixtures/` 的负样本验证三关**仍然拦得住**
（防止校验器被改松后静默退化），并冒烟出图与出 PDF 链路（缺依赖时记 SKIP 不记 FAIL）。
FAIL 为 0 才可发布/分发。

---

## 七、排错

最常见的两类问题与定位见 [`references/pdf-guidelines.md`](references/pdf-guidelines.md) 的“排错速查”：

- **`无法导入 WeasyPrint` / 找不到 libpango**：系统库没装 → 跑 `setup.sh` 或用 Docker。
- **中文 / 负号变方块**：`assets/fonts/` 为空 → 跑 `bash setup.sh --fonts-only` 补字体后重渲染。

---

## 许可与作者

**Designed by Hank Zhao.**

技能脚本与文档可自由使用与修改。内置字体遵循其各自的开源字体许可（Noto/思源为 SIL OFL）。
