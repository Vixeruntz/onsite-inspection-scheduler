# 现场检查调度系统 V1

这是按《产品架构与工程实现说明书》落地的 TypeScript 全栈工程。

## 运行

```bash
npm install
npm run typecheck
npm run test
npm run build
npm run verify:runtime
npm run reconcile
```

开发模式：

```bash
npm run dev:web
npm run dev:api
```

## 部署硬约束（先读这一节）

本服务**当前不使用数据库**，全部状态存于单进程内存 + 一份文件快照。
由此产生两条不可绕过的约束：

1. **必须单实例部署，且不得水平扩容。** 多副本会各持一份状态，导致数据分叉且无任何报错。
2. **必须配置持久化去处**，二者之一：有持久卷时用 `WORKSPACE_STATE_PATH` 指向卷上的路径；
   没有持久磁盘的平台（Cloudflare）配 R2 的四个 `R2_*` 变量。两者都没配时，生产环境下
   服务会**拒绝启动**并说明原因（确属临时演示可用 `ALLOW_EPHEMERAL_WORKSPACE=true` 跳过）。

两条支持的生产形态：

- **`docker-compose` 单容器 + 卷**（见下方 Docker 一节），用 `WORKSPACE_STATE_PATH`。
- **Cloudflare Containers**（见「Cloudflare 部署说明」），快照存在 Durable Object
  存储里，单实例由平台保证。需要 Workers 付费套餐。

**Cloudflare Workers（OpenNext）不可用**，且失败方式很隐蔽：那里的 `node:fs` 是虚拟的，
写入不报错也不落盘，接口全 200、守卫认为已配置、重启后数据全没。相关配置已从仓库移除。

改用 PostgreSQL 的触发条件：出现第二个并发使用者、需要多副本、
快照超过 50 MB、落盘阻塞超过 100 ms，或审计要求数据库级 append-only 保证。
（Cloudflare 形态下每次写操作都要把整份快照搬进 DO 存储，这个成本本身就是接库的理由之一。）
`prisma/schema.prisma` 已备好，届时按其迁移即可。

## 工程结构

这是一个 npm workspaces monorepo：

- Web 应用入口：`apps/web`
- API 逻辑：`apps/api`
- 排期算法与规则引擎：`packages/scheduler`
- 共享业务类型：`packages/domain`

当前线上版本已把核心 API 通过 Next.js Route Handler 内置到 Web 应用里，因此部署 `apps/web` 即可。
注意：以下云平台方案受上方「部署硬约束」限制，仅适合演示。

推荐构建命令：

```bash
npm install
npm run build --workspace @inspection/web
```

如果平台需要填写输出目录，使用：

```text
apps/web/.next
```

根目录 `vercel.json` 是早期遗留的 Vercel 配置。当前部署形态是 Cloudflare Containers，见下一节。

## Cloudflare 部署说明

部署形态是 **Cloudflare Containers**：Worker 只做入口转发，应用本体在容器里以真正的
Node 运行时跑（`Dockerfile`）。

```bash
npm run cf:deploy   # wrangler deploy，会先构建镜像（需要本机 Docker 在运行）
npm run cf:dev      # 本地跑容器
npm run cf:logs     # 实时日志
```

配置文件：根目录 `wrangler.jsonc` 与 `worker/index.ts`。

### 为什么不用 Workers（OpenNext）

**这条路会静默丢数据，已从仓库移除。** Workers 上 `node:fs` 是虚拟的：`mkdirSync`、
`accessSync(W_OK)`、`writeFileSync` 全都不报错，但什么都没写。实测表现是接口全部
返回 200、启动守卫认为持久化已配置、`admin/workspace-state` 还会报告一个路径——
然后重启后数据全没。判断一个部署形态可用与否不能只看构建通过和首页能开。

### 数据放在 Durable Object 存储里

Containers 的磁盘是临时的（官方文档：`Disk persistence: None`），**休眠、发布新版本、
容器重启，三者任一发生即重置**。所以持久化由**宿主**负责，不在容器里：

`InspectionSchedulerContainer` 本身就是一个 Durable Object，快照存在它的 SQLite
存储上（每对象 10 GB、强一致）。宿主在两个时机自己动手，复用应用已有的
`admin/workspace-snapshot` 接口，容器侧代码不参与：

- 容器启动后：把存储里的快照灌回容器；灌完之前不放行其他请求，否则并发的首批
  请求会读到空工作区
- 写操作成功后：把容器里的最新状态取出来存进 DO 存储

快照按 512KB 分片，保留三代，主代损坏时依次退到更早的代——语义与文件持久化的
`.1/.2/.3` 一致。恢复或落盘失败都会让请求失败，不会静默降级。

**已实测**：写入一个项目 → 重新部署（容器换代）→ 数据仍在。

为什么不用 R2：需要账号先开通 R2 并在控制台签发一对长期有效的 S3 密钥；DO 存储
不需要开通任何附加服务，也没有长期密钥要管。R2 后端的代码与测试仍保留在
`apps/api/src/snapshot-store.ts`，供已开通 R2 或使用其他 S3 兼容存储的部署选用
（配齐四个 `R2_*` 变量即启用）。KV 排除了：最终一致（60 秒传播），对系统记录不合格。

### 部署需要 Workers 付费套餐

Cloudflare Containers 需要 Workers Paid。免费版部署时会在推送镜像这一步报
`Unauthorized: You do not have access to Cloudflare Containers`。

### 必须下发的机密

```bash
npx wrangler secret put WORKSPACE_ACCESS_TOKEN
npx wrangler secret put WORKSPACE_UI_PASSWORD
npx wrangler secret put WORKSPACE_ADMIN_TOKEN
npx wrangler secret put WORKSPACE_SESSION_SECRET   # 可选
```

机密只能走 `wrangler secret put`，不要写进 `wrangler.jsonc`——那个文件进版本库。
容器是独立进程，不会自动继承 Worker 的 env，转发白名单在 `worker/index.ts` 的
`FORWARDED_ENV`；新增变量要同时加进那个列表。

容器内会被注入 `ALLOW_EPHEMERAL_WORKSPACE=true`：它自己的磁盘确实是临时的，
持久化由宿主负责，如实声明比让启动守卫误判要好。

### 单副本约束由平台保证

工作区是进程内单例。`worker/index.ts` 用 `getByName("workspace")` 固定取同一个命名
实例，`wrangler.jsonc` 里 `max_instances: 1` 再兜一道。这比原先只能靠
`WORKSPACE_REPLICAS` 打告警更可靠。

### 中国内地访问：Cloudflare 这条路走不通

`workers.dev` 和 Cloudflare 全球网络都不等同于中国内地可用。但**这个应用不能靠
Cloudflare China Network 解决**，原因不是费用或备案，是架构不兼容：

- China Network 需要 Enterprise 套餐外加单独订阅，且每个主域都要有效 ICP 备案/许可证
- **Durable Objects 和 Containers 都不在 China Network 的可用产品清单里**

而本应用整个跑在 Container 里、用 Durable Object 存快照（见上文两节）。就算买了
Enterprise、办完备案，也搬不上去。要给内地用户，只能把容器搬离 Cloudflare。

好在应用本身几乎没有 Cloudflare 依赖：`Dockerfile` 是纯 node:22-alpine 的 Next.js
容器，`snapshot-store.ts` 本来就支持本地磁盘和 S3 兼容对象存储两种持久化。
`worker/index.ts` 存在的唯一原因就是 Cloudflare Containers 没有持久磁盘——换到有盘
的机器上，这个文件删掉，挂个卷即可。三道认证都在应用里，不在 worker 里，不受影响。

#### 香港部署（不需要备案）

见 `deploy/docker-compose.hk.yml`。境外服务器不需要 ICP 备案，内地可直接访问。

```bash
cp deploy/hongkong.env.example .env   # 填域名和口令，.env 已在 .gitignore
docker compose -f deploy/docker-compose.hk.yml up -d --build
```

需要一个域名的 A 记录指向该机器，并放行 80/443（80 用于 Let's Encrypt 签发）。
Caddy 自动签发续期证书，应用端口不对公网发布。

代价要清楚：跨境带宽在高峰期会抖动，且**数据出境**——装真实客户数据前必须先过
合规。只装测试数据做试用不受此限。

#### 内地部署

需要大陆企业营业执照、境内注册的域名和 ICP 备案。同一个容器镜像，把
`WORKSPACE_STATE_PATH` 指向云盘，或用四个 `R2_*` 变量对接阿里云 OSS / 腾讯云 COS
（走 S3 兼容端点，代码不用改）。`deploy/aliyun-sae.env.example` 是阿里云 SAE 的模板。

生产模式可用 `PORT` 覆盖端口：

```bash
PORT=3001 npm run start:web
PORT=4001 npm run start:api
```

前端默认进入“年度准备中心”：先维护项目、人员、规则三类输入，再生成排期方案。
API 与 Prisma schema 已按生产落库形态搭好，后续连接 PostgreSQL 后可切换为真实持久化——
届时 R2 快照这一层可以退役。

## 输入维护优先流程

- 年度准备：展示项目、人员、规则三项 readiness gate；项目/人员通过、规则存在待补全业务口径时只允许沙盘，正式排期禁用。
- 项目维护：默认工作区内置 50 条合成演示项目（`端到端测试数据包.xlsx`），覆盖 T01–T50 各类业务场景；真实数据通过导入 Excel 进入年度项目池，并生成差异清单和冻结快照。
- 人员维护：按人员版本维护有效期、专项标签、长期归属与 `sampleMaintainers / asset5 / asset7 / all26` 场景。
- 规则维护：对当前方案真实命中的口径缺口生成草稿、试算影响并提交纳入；待补全业务口径继续阻断正式发布，底层仍保留 `RULE_GAP` 供执行审计。当前规则集里只剩 `P5`（集团存量数据缺口）会阻断发布。
  - 注：整套规则集的年度版本化（复制为草稿 / 发布新版本）**尚未实现**，当前规则集随代码发布。
- 业务规则顺序：规则维护页默认用业务语言展示“是否纳入计划 → 特殊要求 → 风险优先 → 客户类型 → 行业/集团专项 → 敞口分档 → 待明确口径”，并绑定制度依据。

## 现场与非现场是两条独立的频次轴

实施细则第十三条「全面检查」下是两个平行小节，现场和非现场各有独立的频次口径，因此规则集也分成两组：

- `frequency` 组决定**现场**次数：风险分类、行业专项、集团口径、敞口分档。
- `frequency_offsite` 组决定**非现场**次数，只看检查对象类型、风险分类和客户类型：

| 优先级 | 规则 | 条件 | 非现场 |
|---|---|---|---|
| 10 | OFF-1 | 检查对象为集团 / 担保人 | 0（由成员企业层面覆盖）|
| 20 | OFF-2 | 风险分类为不良类 | 0（制度：仅做现场检查要求）|
| 30 | OFF-3 | 内部客户 | 部门确认 |
| 40 | OFF-4 | 协同A | 部门确认（业务反馈覆盖制度）|
| 50 | OFF-5 | 其他类型客户 | 每年 1 次 |

两条轴各自产生一条决策日志，排期详情里显示为「现场检查频次」和「非现场检查频次」两步，各自带自己的制度依据。

## 接口鉴权

项目名称、集团归属、风险分类、敞口金额都是真实客户数据，因此工作区接口需要令牌：

```bash
export WORKSPACE_ACCESS_TOKEN=$(openssl rand -hex 32)   # 业务接口
export WORKSPACE_ADMIN_TOKEN=$(openssl rand -hex 32)    # 快照导出/恢复，权限更高
export WORKSPACE_UI_PASSWORD=$(openssl rand -hex 16)    # 浏览器界面共享口令
```

- 令牌通过 `Authorization: Bearer <token>` 或 `x-workspace-token` 头传递。
- 管理员令牌在普通接口上同样有效，运维只需携带一个凭据。
- `GET /health` 与 `/api/health`、以及路由表里 `publicRead` 的路由保持免鉴权（容器 HEALTHCHECK 用），不返回任何业务数据。
- **不设置 `WORKSPACE_ACCESS_TOKEN` 时接口保持开放**，用于本地开发和演示数据集；生产环境启动时会打印告警。
- **不设置 `WORKSPACE_UI_PASSWORD` 时口令门完全不启用**，本地开发和演示与原来一致。

鉴权在共享路由表上统一实施（`authorizeRoute`），Next 和 NestJS 两个宿主走同一段逻辑，不会出现一边有一边没有。

浏览器界面和脚本走两条互不影响的凭据：

- **要同时保护接口并让界面可用，必须同时配置 `WORKSPACE_ACCESS_TOKEN` 和 `WORKSPACE_UI_PASSWORD`。** 只开令牌、不配口令时，浏览器没有令牌可带，取数会 401，口令门也未启用。
- 浏览器输入一次共享口令后，服务端签发 `httpOnly` + `SameSite=Strict` 的会话 cookie（生产再加 `Secure`）。cookie 里只有过期时间与 HMAC 签名，**不含访问令牌**，页面脚本也读不到。
- 脚本、`verify:runtime`、外部系统继续用请求头令牌，不必也不应使用口令。
- **这是共享口令，不做身份认证。** 口令只回答「能不能进」，不回答「你是谁」。
- 操作人另走一条独立链路：界面工具栏的「操作人」栏随每次写操作发送 `x-operator` 头，服务端记入 `createdBy` / `reviewedBy` / 人工调整留痕。**它是归属，不是鉴权**——填什么都不影响权限，只影响审计记录。接入企业身份后把来源从输入框换成登录态即可，链路不变。

## 单副本约束

工作区状态是**进程内单例** + 文件持久化（`WORKSPACE_STATE_PATH`），没有跨实例协调。副本数大于 1 会把工作区悄悄劈成互不可见的多份，且很难排查。

- 部署时保持单副本；把副本数传入 `WORKSPACE_REPLICAS`，启动时会做一次检查并告警。
- 生产未配置 `WORKSPACE_STATE_PATH` 时同样告警——一次重启就会丢掉全部维护数据和排期结果。
- `prisma/schema.prisma` 已按落库形态写好但尚未接线；要横向扩容需先接数据库。
- Cloudflare Containers 形态下这条约束由平台保证：`worker/index.ts` 固定取同一个命名容器实例，
  `wrangler.jsonc` 的 `max_instances: 1` 再兜一道，不再依赖人工不去扩容。

## 人员容量

只有**每周 2 个现场检查**是业务确认过的数值，它默认生效。

`monthlyOnsiteLimit`（月度上限）和 `annualOnsiteWeekCapacity`（年度可用周数）**不设值时不参与判断**——人员档案里原有的数值来自被推翻的「一次检查独占整周」旧模型，凭空沿用会让任务无声地排不进去。业务给出真实数值后填入即可生效，机制和测试都已就位。

时间放置逻辑收在 `TaskPlacer` 接口后面（当前是贪心实现），将来接约束求解器时主流程无需改动。

## 检查以客户为单位

实施细则第八条：「检查计划以客户（联合承租人中为主债务人）为检查单位制定」。因此频次在**客户**层面判定，而不是每笔融资各算一次：

- `Project` 拆出 `customerName`（客户名称）与 `projectName`（该客户名下的具体融资）。
- 同一客户的多笔融资，敞口取**合计**、风险分类取**最差**决定频次档位。
- 任务只落在该客户的**代表项目**（id 最小的一笔）上；其余融资留一条 `CUST-1` 说明日志，写明检查已合并到哪个项目。

2026 样表 304 行的客户名称 100% 唯一，即当前数据下客户与项目一一对应，启用聚合前后输出完全相同——`customers.test.ts` 用逐字段一致断言锁住了这一点。等业务导入「一个客户多笔融资」的数据时，才会真正分叉。

## 时间占用模型

一名检查人**每周可承接 2 个现场检查**（业务确认口径，同城/同区域项目合并出差）。此前系统假设「一次检查独占一个完整工作周」，而 2026 年只有 44 个可用整周、真实计划要求主力资产经理各排 44–46 次，物理上无解。

- `H-4` 从「同人同周不重叠」改为「同人同周不超过 2 个」，超出才算硬冲突。
- 人员可用 `onsiteWeeklyLimit` 单独覆盖。
- 月度与年度上限见上文「人员容量」。

## 制度未量化口径的确认人

细则第十三条「以资产管理部要求为准」、第十四条「资产管理部负责人有权酌情增减」，责任主体是**角色**而非具体的人。规则上绑定 `confirmOwnerRole`，角色再映射到人员档案的 `responsibilityRoles`：

| 角色 | 当前担任 | 覆盖规则 |
|---|---|---|
| 资产管理部负责人 | 徐珺 | R15、P7、R1 |
| 业务部门 | — | R3、R4、N3、OFF-3、OFF-4 |

人事变动只需改人员的 `responsibilityRoles`，不用动规则或代码。

## 制度条文层级

```bash
GET /rules/policy-tree
```

频次规则的优先级来自制度第十三条的条文层级，不是产品设计：

- 「（一）不良类」与「（二）非不良类」是显式二分，不良类在此终止，**永远不会进入（二）下的医院分档**；
- 能源、医院、集团三项行业专项挂在「1、外部客户及协同B类客户」之下，所以内部客户（2）和协同A（3）同样不适用。

规则维护页的「条文层级」页签把这棵树原样画出来。业务此前多次误读为「系统漏了医疗的非现场」，可视化之后优先级的来源一目了然。测试会校验每条频次规则都能在树上找到出处，反之亦然。

## 规则可用性

```bash
GET /rules/availability
```

一条规则本期零命中，可能是没有项目满足条件（正常），也可能是它依赖的字段在导入数据里根本不存在——后者意味着规则**永远不会**命中，而 `ruleGap` 和 `publishable` 都不会因此报警。该接口把两者区分开：

- `missing_fields`：字段整池全空。
- `constant_fields`：字段有值但整池只有一种取值，通常是导入源列缺失后被填了默认值。
- `no_match`：字段齐全且有区分度，只是本期没有项目满足条件。

`npm run reconcile` 会一并输出这份清单。

## 已业务确认的偏离

以下三条与制度条文不一致，但业务已于 2026-08-16 以现行口径正式确认，系统按现行口径执行并在制度依据中标注权威来源为「业务确认」（`EV-CONFIRMED-DEVIATION`）：

| 现行口径 | 制度条文 |
|---|---|
| 集团存量≤3 且敞口>10 亿 → 每年 2 次现场（R13） | 制度无对应条文 |
| 检查计划以**项目**为单位制定 | 第八条写「以客户为检查单位」 |
| 集团/担保人检查对象不做非现场（OFF-1） | 制度未明文，依据 2026 样表 42/42 实操惯例 |

新增准备接口包括：

- `GET /planning-years/2026/readiness`
- `POST /planning-years/2026/projects/import`
- `GET /planning-years/2026/projects/diff`
- `POST /planning-years/2026/projects/freeze`
- `POST /planning-years/2026/people/versions`
- `POST /planning-years/2026/runs/generate`
- `GET /rules/business-ordering`
- `GET /rules/evidence-library`
- `GET /rules/{id}/evidence`

## 运行验证

`npm run verify:runtime` 会自动找空闲端口启动 Web/API，检查：

- Web 首页返回 `200 text/html` 并渲染“年度准备中心”
- `/api/export` 返回 Excel 文件
- API `/workspace` 返回项目、人员、任务、审计与年度准备数据
- API `/planning-years/2026/readiness` 返回项目/人员通过、规则阻断的闸门状态
- API `/rules/business-ordering` 返回业务语言规则顺序与制度依据绑定
- 2026 样表可导入并生成审计报告

验证结束后会清理临时子进程，避免遗留卡住的端口。

如果 `localhost:3000` 有旧进程监听但页面无响应，可先查看并清理：

```bash
lsof -nP -iTCP:3000 -sTCP:LISTEN
kill <PID>
```

## 样表与对账

`1、2026（资产部）授信检查计划（样表）.xlsx` 的工作表显示 305 行，其中第 1 行是表头，导入器读取到 304 条数据行。说明书中“305 行”按工作表总行数表述。

该样表含真实客户数据，**不纳入版本库**（`.gitignore` 忽略 `*.xlsx`）。需要用到它的脚本按以下顺序查找，找不到就跳过而不是报错：

1. 环境变量 `SAMPLE_XLSX_PATH`
2. 仓库根目录
3. 上级项目目录（仓库以 git worktree 方式检出时样表通常在这里）

### 排期对账

```bash
npm run reconcile
```

样表自带 `现场检查次数` / `非现场检查次数` 两列，即业务实际发布的 2026 计划。对账脚本把引擎产出与它逐条比对，输出：

- 总量差（现场、非现场、排不进、待人工、规则缺口、硬冲突）
- **按命中规则归因**：每条规则贡献了多少差值，改规则后必须能解释每一处变化
- **静默规则**：已声明但本期零命中的规则，及其依赖的导入字段——通常意味着源列缺失
- 人员现场负荷，对照全年可用完整工作周

`scripts/reconcile-baseline.json` 冻结当前数字。数字变化会使命令以非零码退出；确认每一处差值都属预期后，用 `npm run reconcile -- --update` 更新基线。

## 目录

- `apps/web`：Next.js 调度工作台
- `apps/api`：NestJS REST API
- `packages/domain`：共享类型、枚举、Zod schema
- `packages/scheduler`：规则引擎、五步管道、审计、diff、导入导出
- `prisma/schema.prisma`：PostgreSQL 数据模型与 append-only 约束迁移说明

### `apps/web/src/app` 的分层

页面壳（导航、视图切换、工作区拉取）留在 `page.tsx`，其余按「判定 / 文案 / 界面」分开，
目的是让业务口径能脱离 React 单独测试：

| 层 | 文件 | 职责 |
| --- | --- | --- |
| 路由 | `routing.ts` | 视图枚举、URL 查询参数解析与拼接、各页标题 |
| 文案 | `labels.ts`、`tags.ts` | 业务语言映射、制度引用格式、标签分组 |
| 判定 | `readiness.ts`、`plan-status.ts`、`rule-drafts.ts`、`schedule-model.ts`、`schedule-filters.ts` | 字段完整度、发布前待办与落点、规则草稿状态机、排期筛选口径 |
| 数据 | `workspace-client.ts` | 工作区拉取、生成进度、接口回退口径 |
| 界面 | `ui/primitives.tsx`、`views/*.tsx` | 跨视图复用的展示原子，以及六个业务页面 |

判定层是纯函数，对应的回归在 `routing.test.ts`、`schedule-filters.test.ts`、
`schedule-model.test.ts`、`plan-status.test.ts`。
