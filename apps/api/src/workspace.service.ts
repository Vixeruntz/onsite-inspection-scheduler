import * as fs from "node:fs";
import * as path from "node:path";
import { BadRequestException } from "@nestjs/common";
import {
  ephemeralDiskGuardMessage,
  remoteSnapshotConfigured,
  resolveRemoteSnapshotStore,
  type RemoteSnapshotStore
} from "./snapshot-store.js";
import type {
  AssigneePoolMode,
  Person,
  PlanCycle,
  Project,
  RuleDecisionDraft,
  RuleRegistryGroup,
  RuleRegistryItem,
  RuleSet,
  RuleSuggestionBatch,
  RuleSimulationResult,
  SchedulingRun,
  TagDefinition,
  TagScope,
  Task
} from "@inspection/domain";
import {
  applyPersonTagIds,
  applyProjectTagIds,
  applyRuleDecisionDrafts,
  businessRuleByTechnicalId,
  businessRuleOrders,
  createRuleDecisionDraft,
  createIssueBoard,
  createRuleAvailabilityReport,
  isEnergyExemptionScope,
  needsEnergyExemptionReview,
  policyClauseTree,
  satisfiesEnergyExemption,
  createRuleImpact,
  createRuleSystemMap,
  createTagCoverageSummary,
  createTagTaxonomy,
  createDecisionExplanations,
  createPlanningYearWorkspace,
  createFiftyProjectWorkspace,
  defaultRuleSet,
  defaultTagLibrary,
  diffRuns,
  evidenceForRule,
  evidenceLibrary,
  extendTagLibraryWithRelationships,
  generateRun,
  generateRuleSuggestions,
  importProjectsFromXlsxBuffer,
  isRunLocked,
  latestRunEndDate,
  adjustProjectTaskCount,
  overrideDecision,
  publish,
  isResolvedRuleDraft,
  normalizePendingDecisionId,
  syncPersonTags,
  syncProjectTags,
  tagsForScope,
  validateTagLibrary,
  ConflictDecisionReasonRequiredError,
  ManualArrangeUnplaceableError,
  RescheduleNoBetterSlotError,
  decideConflict,
  rescheduleTask,
  type ManualDisposition,
  createHolidayCalendar,
  listHolidayCalendars,
  normalizeHolidayCalendarInput,
  registerHolidayCalendar,
  unregisterHolidayCalendar,
  type HolidayCalendarInput
} from "@inspection/scheduler";

/**
 * 参与 R5 能源豁免判断的字段。细则第十三条（1）给的是三组并列条件，
 * 实时监控和电费凭证各自属于第 2、3 组，所以不能只维护「三项」。
 */
type EnergyFieldKey =
  | "gridConnected"
  | "accountMonitored"
  | "realtimeMonitored"
  | "repayClean3y"
  | "powerBillEvidence6m";
type EnergyFieldUpdates = Partial<Record<EnergyFieldKey, boolean>>;

const energyFieldKeys: EnergyFieldKey[] = [
  "gridConnected",
  "accountMonitored",
  "realtimeMonitored",
  "repayClean3y",
  "powerBillEvidence6m"
];
const energyFieldLabels: Record<EnergyFieldKey, string> = {
  gridConnected: "并网情况",
  accountMonitored: "账户监管",
  realtimeMonitored: "实时监控",
  repayClean3y: "近三年还款正常",
  powerBillEvidence6m: "近6个月电费结算单和发票"
};

const cloneJson = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

type WorkspaceSnapshot = {
  schemaVersion: 1;
  exportedAt: string;
  workspace: ReturnType<typeof createFiftyProjectWorkspace>;
  projectBatch: {
    filename: string;
    dataRows: number;
    worksheetRows: number;
    expectedOnsiteTotal: number;
    expectedOffsiteTotal: number;
  };
  controls: {
    projectFrozen: boolean;
    rosterConfirmed: boolean;
    snapshotVersion: number;
    rosterVersionNumber: number;
  };
  tagLibrary: TagDefinition[];
  publishedRuleSet: RuleSet;
  ruleValidationRun: SchedulingRun | null;
  ruleDrafts: RuleDecisionDraft[];
  latestRuleSimulation: RuleSimulationResult | null;
  latestRuleSuggestionBatch: RuleSuggestionBatch | null;
  runs: SchedulingRun[];
  /**
   * 人工录入的法定节假日。
   *
   * 必须进快照：日历原本只是 scheduler 里一个模块级的内存 Map，进程重启就没了。
   * 少了某年日历，排期不会报错，只会把现场检查排进真实的法定节假日——
   * 这正是这个仓库反复踩过的静默失败。老快照没有这个字段，按空数组处理。
   */
  holidayCalendars?: HolidayCalendarInput[];
};

export class WorkspaceService {
  private workspace = createFiftyProjectWorkspace();
  private projectBatchFilename = this.workspace.planningYear.projectBatch.filename;
  private projectBatchDataRows = this.workspace.planningYear.projectBatch.dataRows;
  private projectBatchWorksheetRows = this.workspace.planningYear.projectBatch.worksheetRows;
  private projectBatchExpectedOnsiteTotal = this.workspace.planningYear.projectBatch.regressionBaseline.onsiteExpectedTotal;
  private projectBatchExpectedOffsiteTotal = this.workspace.planningYear.projectBatch.regressionBaseline.offsiteExpectedTotal;
  private tagLibrary: TagDefinition[] = [...defaultTagLibrary];
  /** 人工录入过的年份。用来区分「代码内置的 2026」和「用户录的」，恢复快照时只重置后者。 */
  private manualHolidayYears = new Set<number>();
  private projectFrozen = true;
  private rosterConfirmed = true;
  private snapshotVersion = 1;
  private rosterVersionNumber = 1;
  private publishedRuleSet: RuleSet = defaultRuleSet;
  private ruleValidationRun: SchedulingRun | null = null;
  /** 当前 ruleValidationRun 若由字段编辑自动重算产生，记其 id；规则试算产生的不在此列。 */
  private autoCandidateRunId: string | null = null;
  /**
   * 当前操作人标识。这是「归属」不是「鉴权」——不校验身份、不拦截任何操作，
   * 只让审计留痕能记录是谁做的。接入企业身份后替换来源即可，链路不用重做。
   */
  private operator = "未标识操作人";

  /**
   * 远端快照存储。Cloudflare 上没有持久磁盘，本地文件只当缓存，真相在 R2。
   * 未配置时为 null，行为与之前完全一致（纯文件持久化）。
   */
  private readonly remote: RemoteSnapshotStore | null = resolveRemoteSnapshotStore();

  /** 本地已写入但尚未推到远端。请求边界据此决定要不要 flush。 */
  private remoteDirty = false;

  /** 最近一次成功推送远端的时间，进 admin/workspace-state 供运维确认持久化真的在发生。 */
  private remoteSyncedAt: string | null = null;

  private remoteHydrated = false;

  setOperator(operator: string | null | undefined) {
    const trimmed = operator?.trim();
    this.operator = trimmed && trimmed.length <= 64 ? trimmed : "未标识操作人";
  }

  currentOperator() {
    return this.operator;
  }
  private ruleDrafts = new Map<string, RuleDecisionDraft>();
  private latestRuleSimulation: RuleSimulationResult | null = null;
  private latestRuleSuggestionBatch: RuleSuggestionBatch | null = null;
  private runs = new Map<string, SchedulingRun>([
    [this.workspace.currentRun.id, this.workspace.currentRun],
    [this.workspace.asset7Run.id, this.workspace.asset7Run]
  ]);
  private readonly statePath = process.env.WORKSPACE_STATE_PATH?.trim() || null;

  constructor() {
    this.assertPersistenceConfigured();
    this.loadPersistedState();
  }

  /**
   * 从远端拉回快照覆盖内存状态。必须在对外提供服务之前 await 完成，
   * 否则新容器会先用空工作区响应请求，再被后到的远端数据覆盖。
   * 幂等：只在进程生命周期内执行一次。
   */
  async hydrateFromRemote() {
    if (!this.remote || this.remoteHydrated) return;
    this.remoteHydrated = true;
    const text = await this.remote.load();
    if (!text) return;
    this.applyWorkspaceSnapshot(JSON.parse(text) as WorkspaceSnapshot);
    this.remoteSyncedAt = new Date().toISOString();
  }

  /**
   * 把本地快照推到远端。在路由边界 await：快照没落到 R2 之前不返回响应。
   * 失败就让这次请求失败——宁可报错，也不要给出「已保存」的假象。
   */
  async flushToRemote() {
    if (!this.remote || !this.remoteDirty) return;
    await this.remote.save(`${JSON.stringify(this.workspaceSnapshot(), null, 2)}\n`);
    this.remoteDirty = false;
    this.remoteSyncedAt = new Date().toISOString();
  }

  hasPendingRemoteWrite() {
    return Boolean(this.remote) && this.remoteDirty;
  }

  /**
   * C3 启动守卫 —— 本期不落 PostgreSQL，全部状态存于单进程内存 + 文件快照，
   * 因此「快照必须可靠」是这个取舍成立的前提。
   *
   * 未配置 WORKSPACE_STATE_PATH 时 persistState() 直接 return：所有修改
   * 只存在于内存，进程重启即全部消失，且没有任何报错。在 Vercel 这类
   * 无可写文件系统、多 isolate 的环境上，这正是默认行为。
   *
   * 与其静默丢数据，不如拒绝启动。
   */
  private assertPersistenceConfigured() {
    if (process.env.NODE_ENV !== "production") return;
    if (process.env.ALLOW_EPHEMERAL_WORKSPACE === "true") return;
    // 配了 R2 就已经有持久化了，本地文件此时只是缓存，可以没有。
    if (remoteSnapshotConfigured()) return;
    if (!this.statePath) {
      throw new Error(
        [
          "拒绝启动：生产环境既未配置 WORKSPACE_STATE_PATH，也未配置 R2 远端快照。",
          "本服务当前不使用数据库，全部数据依赖该路径的文件快照；",
          "未配置时所有修改仅存于内存，进程重启后会全部丢失。",
          "有持久卷时指向卷上的路径，例如 WORKSPACE_STATE_PATH=/data/workspace.json；",
          "Cloudflare 等无持久磁盘的平台请改配 R2（见 snapshot-store.ts 的四个 R2_* 变量）。",
          "确认只是临时演示、可接受重启丢数据时，设置 ALLOW_EPHEMERAL_WORKSPACE=true 跳过本检查。"
        ].join("\n")
      );
    }
    const targetDir = path.dirname(this.statePath);
    try {
      fs.mkdirSync(targetDir, { recursive: true });
      fs.accessSync(targetDir, fs.constants.W_OK);
    } catch {
      throw new Error(
        `拒绝启动：WORKSPACE_STATE_PATH 所在目录不可写（${targetDir}）。请检查卷挂载与权限。`
      );
    }
  }

  workspaceSnapshot(): WorkspaceSnapshot {
    return {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      workspace: cloneJson(this.workspace),
      projectBatch: {
        filename: this.projectBatchFilename,
        dataRows: this.projectBatchDataRows,
        worksheetRows: this.projectBatchWorksheetRows,
        expectedOnsiteTotal: this.projectBatchExpectedOnsiteTotal,
        expectedOffsiteTotal: this.projectBatchExpectedOffsiteTotal
      },
      controls: {
        projectFrozen: this.projectFrozen,
        rosterConfirmed: this.rosterConfirmed,
        snapshotVersion: this.snapshotVersion,
        rosterVersionNumber: this.rosterVersionNumber
      },
      tagLibrary: cloneJson(this.tagLibrary),
      publishedRuleSet: cloneJson(this.publishedRuleSet),
      ruleValidationRun: cloneJson(this.ruleValidationRun),
      ruleDrafts: cloneJson(this.listRuleDrafts()),
      latestRuleSimulation: cloneJson(this.latestRuleSimulation),
      latestRuleSuggestionBatch: cloneJson(this.latestRuleSuggestionBatch),
      runs: cloneJson(this.listRuns()),
      holidayCalendars: listHolidayCalendars()
    };
  }

  restoreWorkspaceSnapshot(snapshot: WorkspaceSnapshot) {
    this.applyWorkspaceSnapshot(snapshot);
    this.persistState();
    return {
      restoredAt: new Date().toISOString(),
      projects: this.workspace.projects.length,
      people: this.workspace.people.length,
      officialRuns: this.listRuns("official").length,
      archivedRuns: this.listRuns("official").filter((run) => run.status === "archived").length,
      currentRunId: this.workspace.currentRun.id,
      publishCandidateRunId: this.publishCandidateRun().id
    };
  }

  /** 给运维确认「持久化真的在发生」，而不是只能看到没报错。 */
  workspaceStateStatus() {
    const backups = this.existingSnapshotBackups();
    if (!this.statePath) {
      return {
        statePath: null,
        lastPersistedAt: null,
        bytes: 0,
        backupCount: 0,
        ...this.remoteStatusFields()
      };
    }
    if (!fs.existsSync(this.statePath)) {
      return {
        statePath: this.statePath,
        lastPersistedAt: null,
        bytes: 0,
        backupCount: backups.length,
        ...this.remoteStatusFields()
      };
    }
    const stat = fs.statSync(this.statePath);
    return {
      statePath: this.statePath,
      lastPersistedAt: stat.mtime.toISOString(),
      bytes: stat.size,
      backupCount: backups.length,
      ...this.remoteStatusFields()
    };
  }

  /** 远端持久化的可观测字段。没配远端时明确回 configured: false，不要留空让人误判。 */
  private remoteStatusFields() {
    return {
      remoteConfigured: Boolean(this.remote),
      remoteLocation: this.remote?.location ?? null,
      remoteSyncedAt: this.remoteSyncedAt,
      remotePendingWrite: this.remoteDirty && Boolean(this.remote)
    };
  }

  private snapshotBackupPath(generation: 1 | 2 | 3) {
    return `${this.statePath}.${generation}`;
  }

  private existingSnapshotBackups() {
    if (!this.statePath) return [];
    return ([1, 2, 3] as const)
      .map((generation) => this.snapshotBackupPath(generation))
      .filter((backupPath) => fs.existsSync(backupPath));
  }

  private snapshotReadError(targetPath: string, error: unknown) {
    const backups = this.existingSnapshotBackups();
    const backupHint = backups.length ? `可用备份：${backups.join("、")}` : "没有可用备份";
    return `无法读取工作区持久化快照 ${targetPath}: ${error instanceof Error ? error.message : String(error)}。${backupHint}`;
  }

  private loadPersistedState() {
    if (!this.statePath) return;

    if (fs.existsSync(this.statePath)) {
      try {
        this.applyWorkspaceSnapshot(JSON.parse(fs.readFileSync(this.statePath, "utf8")) as WorkspaceSnapshot);
        return;
      } catch (error) {
        throw new Error(this.snapshotReadError(this.statePath, error));
      }
    }

    // 主文件不在时依次尝试 .1/.2/.3，覆盖「轮转后写入中断」或主快照被删的情况。
    for (const backupPath of this.existingSnapshotBackups()) {
      try {
        this.applyWorkspaceSnapshot(JSON.parse(fs.readFileSync(backupPath, "utf8")) as WorkspaceSnapshot);
        return;
      } catch {
        // 这份备份也读不了，试下一份
      }
    }
  }

  private applyWorkspaceSnapshot(snapshot: WorkspaceSnapshot) {
    if (snapshot?.schemaVersion !== 1 || !snapshot.workspace || !Array.isArray(snapshot.runs)) {
      throw new BadRequestException("工作区快照格式不正确");
    }
    this.workspace = {
      ...snapshot.workspace,
      currentRun: this.normalizeRunMetadata(snapshot.workspace.currentRun),
      asset7Run: this.normalizeRunMetadata(snapshot.workspace.asset7Run)
    };
    this.projectBatchFilename = snapshot.projectBatch.filename;
    this.projectBatchDataRows = snapshot.projectBatch.dataRows;
    this.projectBatchWorksheetRows = snapshot.projectBatch.worksheetRows;
    this.projectBatchExpectedOnsiteTotal = snapshot.projectBatch.expectedOnsiteTotal;
    this.projectBatchExpectedOffsiteTotal = snapshot.projectBatch.expectedOffsiteTotal;
    this.projectFrozen = snapshot.controls.projectFrozen;
    this.rosterConfirmed = snapshot.controls.rosterConfirmed;
    this.snapshotVersion = snapshot.controls.snapshotVersion;
    this.rosterVersionNumber = snapshot.controls.rosterVersionNumber;
    this.tagLibrary = snapshot.tagLibrary;
    this.publishedRuleSet = snapshot.publishedRuleSet;
    this.ruleValidationRun = snapshot.ruleValidationRun ? this.normalizeRunMetadata(snapshot.ruleValidationRun) : null;
    this.ruleDrafts = new Map(snapshot.ruleDrafts.map((draft) => [draft.technicalRuleId, draft]));
    this.latestRuleSimulation = snapshot.latestRuleSimulation;
    this.latestRuleSuggestionBatch = snapshot.latestRuleSuggestionBatch;
    this.runs = new Map(snapshot.runs.map((run) => {
      const normalized = this.normalizeRunMetadata(run);
      return [normalized.id, normalized];
    }));
    for (const run of [this.workspace.currentRun, this.workspace.asset7Run, this.ruleValidationRun].filter((item): item is SchedulingRun => Boolean(item))) {
      this.runs.set(run.id, run);
    }
    this.restoreHolidayCalendars(snapshot.holidayCalendars ?? []);
  }

  /**
   * 把快照里的人工录入日历灌回 scheduler 的登记表。
   *
   * 登记表是模块级的进程内状态，恢复快照时必须一并恢复，否则重启后
   * 「界面上录过」和「排期引擎认得」会脱节：闸门重新阻断，而用户以为早就录好了。
   * 代码内置的年份（2026）不在快照里，这里不动它。
   */
  private restoreHolidayCalendars(calendars: HolidayCalendarInput[]) {
    for (const year of this.manualHolidayYears) unregisterHolidayCalendar(year);
    this.manualHolidayYears = new Set();
    for (const calendar of calendars) {
      registerHolidayCalendar(createHolidayCalendar(calendar.year, calendar.holidays, calendar.makeUpWorkdays));
      this.manualHolidayYears.add(calendar.year);
    }
  }

  private normalizeRunMetadata<T extends SchedulingRun>(run: T): T {
    return {
      ...run,
      planCycle: run.planCycle ?? "annual",
      reviewStatus: run.reviewStatus ?? (run.status === "published" || run.status === "archived" ? "reviewed" : "needs_review"),
      reviewedAt: run.reviewedAt ?? null,
      reviewedBy: run.reviewedBy ?? null
    };
  }

  /** 写入前把当前快照轮转为 .1，原 .1→.2、.2→.3，.3 丢弃。写入本身仍是 tmp + rename。 */
  private rotatePersistedSnapshots() {
    if (!this.statePath || !fs.existsSync(this.statePath)) return;
    const backup3 = this.snapshotBackupPath(3);
    const backup2 = this.snapshotBackupPath(2);
    const backup1 = this.snapshotBackupPath(1);
    if (fs.existsSync(backup3)) fs.unlinkSync(backup3);
    if (fs.existsSync(backup2)) fs.renameSync(backup2, backup3);
    if (fs.existsSync(backup1)) fs.renameSync(backup1, backup2);
    fs.renameSync(this.statePath, backup1);
  }

  private persistState() {
    // 远端存储与本地文件互不依赖：只配 R2 不配 WORKSPACE_STATE_PATH 也要能工作。
    this.remoteDirty = true;
    if (!this.statePath) return;
    const targetDir = path.dirname(this.statePath);
    fs.mkdirSync(targetDir, { recursive: true });
    this.rotatePersistedSnapshots();
    const tmpPath = `${this.statePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, `${JSON.stringify(this.workspaceSnapshot(), null, 2)}\n`);
    fs.renameSync(tmpPath, this.statePath);
  }

  private normalizeUploadedFilename(filename: string) {
    return /[Ããïæèäçå¼½]/.test(filename) ? Buffer.from(filename, "latin1").toString("utf8") : filename;
  }

  private normalizeCount(value: unknown) {
    if (value === null || value === undefined || value === "") return null;
    const parsed = typeof value === "number" ? value : Number(String(value).replace(/,/g, ""));
    return Number.isFinite(parsed) && parsed >= 0 ? Math.trunc(parsed) : null;
  }

  private normalizeProjectPayload(body: Partial<Project> & { member_count?: unknown; related_party_stock_count?: unknown }): Partial<Project> {
    const { member_count: memberCountSnake, related_party_stock_count: relatedPartyStockCountSnake, ...project } = body;
    return {
      ...project,
      ...(Object.prototype.hasOwnProperty.call(body, "member_count") && project.memberCount === undefined
        ? { memberCount: this.normalizeCount(memberCountSnake) }
        : {}),
      ...(Object.prototype.hasOwnProperty.call(body, "related_party_stock_count") && project.relatedPartyStockCount === undefined
        ? { relatedPartyStockCount: this.normalizeCount(relatedPartyStockCountSnake) }
        : {})
    };
  }

  private publishCandidateRun() {
    return this.ruleValidationRun ?? this.workspace.currentRun;
  }

  private projectCreditStartMonth(project: Project, year: number) {
    if (!project.creditStart) return null;
    const date = new Date(project.creditStart);
    if (Number.isNaN(date.getTime()) || date.getFullYear() !== year) return null;
    return date.getMonth() + 1;
  }

  private projectIdsCoveredByPlanCycle(planCycle: PlanCycle) {
    const ids = new Set<string>();
    for (const run of this.listRuns()) {
      if (run.planCycle !== planCycle) continue;
      for (const log of run.decisionLogs) ids.add(log.projectId);
      for (const task of run.tasks) ids.add(task.projectId);
    }
    return ids;
  }

  private projectsForPlanCycle(planCycle: PlanCycle, year = 2026) {
    if (planCycle === "annual") return this.workspace.projects;
    const q1Covered = planCycle === "h1_new" ? this.projectIdsCoveredByPlanCycle("q1_new") : new Set<string>();
    return this.workspace.projects.filter((project) => {
      const month = this.projectCreditStartMonth(project, year);
      if (!month) return false;
      if (planCycle === "q1_new") return month >= 1 && month <= 3;
      return month >= 1 && month <= 6 && !q1Covered.has(project.id);
    });
  }

  // R5 的判定只有 scheduler 里那一份（rulesets.ts），这里只做转发，避免口径漂移。
  private isEnergyExemptionScope(project: Project) {
    return isEnergyExemptionScope(project);
  }

  private needsEnergyExemptionReview(project: Project) {
    return needsEnergyExemptionReview(project);
  }

  private satisfiesEnergyExemption(project: Project) {
    return satisfiesEnergyExemption(project);
  }

  private energyExemptionSummary(projects = this.workspace.projects) {
    return {
      pendingEnergyProjects: projects.filter((project) => this.needsEnergyExemptionReview(project)).length,
      r5ExemptedProjects: projects.filter((project) => this.satisfiesEnergyExemption(project)).length
    };
  }

  /**
   * 不变式③：主视图必须能区分「当前展示的候选」与「最近一次发布的方案」。
   * 两者不一致时返回差异描述，供界面提示；一致或从未发布时返回 null。
   */
  private publishedDivergence() {
    const published = this.listRuns("official")
      .filter((run) => run.publishedAt && (run.status === "published" || run.status === "archived"))
      .sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""))[0];
    if (!published) return null;
    const candidate = this.publishCandidateRun();
    if (candidate.id === published.id) return null;
    const manualOf = (run: SchedulingRun) => run.tasks.filter((task) => task.status === "manual_needed").length;
    return {
      publishedRunId: published.id,
      publishedAt: published.publishedAt ?? null,
      publishedStatus: published.status,
      candidateRunId: candidate.id,
      taskDelta: candidate.tasks.length - published.tasks.length,
      manualDelta: manualOf(candidate) - manualOf(published),
      overrideDelta: (candidate.audit.manualOverrides ?? 0) - (published.audit.manualOverrides ?? 0)
    };
  }

  summary() {
    const current = this.workspace.currentRun;
    const publishCandidateRun = this.publishCandidateRun();
    const tagLibrary = this.effectiveTagLibrary();
    return {
      projects: this.workspace.projects,
      people: this.workspace.people,
      currentRun: current,
      publishCandidateRun,
      publishedDivergence: this.publishedDivergence(),
      asset7Run: this.workspace.asset7Run,
      officialRuns: this.listRuns("official"),
      ruleset: this.publishedRuleSet,
      planningYear: this.workspace.planningYear,
      tagLibrary,
      businessRuleOrders,
      evidenceLibrary,
      ruleRegistry: this.ruleRegistry(),
      ruleRegistryGroups: this.ruleRegistryGroups(),
      ruleSystemMap: this.ruleSystemMap(),
      tagTaxonomy: this.tagTaxonomy(),
      tagCoverageSummary: this.tagCoverageSummary(),
      ruleDrafts: this.listRuleDrafts(),
      latestRuleSimulation: this.latestRuleSimulation,
      latestRuleSuggestionBatch: this.latestRuleSuggestionBatch,
      issueBoard: createIssueBoard({
        run: publishCandidateRun,
        projects: this.workspace.projects,
        ruleDrafts: this.listRuleDrafts(),
        people: this.workspace.people
      }),
      ruleAvailability: this.ruleAvailability()
    };
  }

  tags(scope?: TagScope) {
    const tagLibrary = this.effectiveTagLibrary();
    return scope ? tagsForScope(scope, tagLibrary) : tagLibrary;
  }

  createTag(input: Partial<TagDefinition>) {
    const code = input.code?.trim();
    const name = input.name?.trim();
    if (!code || !name) throw new BadRequestException("标签编码和名称不能为空");
    if (this.effectiveTagLibrary().some((item) => item.code === code)) throw new BadRequestException(`标签编码已存在: ${code}`);
    const tag: TagDefinition = {
      id: input.id ?? `tag-custom-${Date.now()}`,
      code,
      name,
      category: input.category ?? "manual",
      scopes: input.scopes?.length ? input.scopes : ["project"],
      exclusiveGroup: input.exclusiveGroup ?? null,
      fieldBinding: input.fieldBinding ?? null,
      relationMeta: input.relationMeta ?? null,
      description: input.description ?? "人工维护标签",
      isSystem: input.isSystem ?? false,
      active: input.active ?? true
    };
    validateTagLibrary([...this.effectiveTagLibrary(), tag]);
    this.tagLibrary = [...this.tagLibrary, tag];
    this.resyncTags();
    return tag;
  }

  updateTag(id: string, input: Partial<TagDefinition>) {
    const current = this.tagLibrary.find((item) => item.id === id);
    if (!current) throw new BadRequestException(`Tag not found: ${id}`);
    const next = { ...current, ...input, id, code: input.code?.trim() ?? current.code, name: input.name?.trim() ?? current.name };
    validateTagLibrary(this.tagLibrary.map((item) => (item.id === id ? next : item)));
    this.tagLibrary = this.tagLibrary.map((item) => (item.id === id ? next : item));
    this.resyncTags();
    return next;
  }

  businessOrdering() {
    return businessRuleOrders;
  }

  ruleRegistry(): RuleRegistryItem[] {
    const drafts = new Map(this.listRuleDrafts().map((draft) => [draft.technicalRuleId, draft]));
    const seenRuleIds = new Set<string>();
    const ruleItems = businessRuleOrders
      .flatMap((order) => order.items)
      .filter((item) => {
        if (seenRuleIds.has(item.technicalRuleId)) return false;
        seenRuleIds.add(item.technicalRuleId);
        return true;
      });
    return ruleItems
      .sort((a, b) => a.order - b.order)
      .map((item) => {
        const draft = drafts.get(item.technicalRuleId);
        const evidence = evidenceForRule(item.technicalRuleId);
        const evidenceLabels = evidence.map((entry) => entry.policyCitation?.citationLabel ?? entry.sourceParagraph);
        const isManualConfirmed = draft?.status === "submitted";
        const isDataGap = item.technicalRuleId === "P5" && !isManualConfirmed;
        const authorityType: RuleRegistryItem["authorityType"] = isManualConfirmed
          ? "manual_confirmed"
          : item.publishImpact === "can_publish"
            ? "policy_compiled"
            : "system_builtin";
        const status: RuleRegistryItem["status"] = isManualConfirmed
          ? "manual_confirmed"
          : draft?.status === "simulated"
            ? "simulated"
            : draft?.status === "draft"
              ? "draft"
              : item.publishImpact === "can_publish"
                ? "effective"
                : isDataGap
                  ? "pending_data"
                  : "pending_action";
        const authorityDetail = isManualConfirmed
          ? `${draft.confirmerNote || "规则维护岗确认"}${draft.submittedAt ? `｜${draft.submittedAt.slice(0, 19).replace("T", " ")}` : ""}`
          : evidenceLabels.join("；") || this.publishedRuleSet.sourceNote;
        return {
          id: item.id,
          order: item.order,
          technicalRuleId: item.technicalRuleId,
          businessTitle: item.businessTitle,
          businessCondition: item.businessCondition,
          businessOutcome: isManualConfirmed
            ? this.ruleRegistryOutcome(item.businessOutcome, draft)
            : item.businessOutcome,
          businessOrderGroup: item.businessOrderGroup,
          evidenceLabels,
          authorityType,
          authorityLabel: authorityType === "manual_confirmed" ? "人工确认补充" : authorityType === "policy_compiled" ? "制度已编制" : "系统内置",
          authorityDetail,
          status,
          statusLabel: item.publishImpact === "manual_needed" && status !== "manual_confirmed" ? "待确认安排" : this.ruleRegistryStatusLabel(status),
          affectedProjectCount: this.ruleImpact(item.technicalRuleId).affectedProjectCount,
          publishImpact: item.publishImpact,
          impactType: item.impactType,
          onsite: isManualConfirmed && isResolvedRuleDraft(draft) ? draft.onsite : null,
          offsite: isManualConfirmed && isResolvedRuleDraft(draft) ? draft.offsite : null,
          confirmerName: isManualConfirmed ? "规则维护岗" : null,
          confirmerNote: isManualConfirmed ? draft.confirmerNote || null : null,
          confirmedAt: isManualConfirmed ? draft.submittedAt : null,
          rulesetVersion: this.publishedRuleSet.version,
          tagRefs: item.tagRefs
        };
      });
  }

  ruleRegistryGroups(): RuleRegistryGroup[] {
    const registryByRule = new Map(this.ruleRegistry().map((item) => [item.technicalRuleId, item]));
    const assignedRuleIds = new Set<string>();
    return businessRuleOrders.map((group) => {
      const groupRegistryItems = group.items
        .map((item) => registryByRule.get(item.technicalRuleId))
        .filter((item): item is RuleRegistryItem => Boolean(item));
      const isUnquantifiedSummary = group.id === "G7";
      const displayItems = isUnquantifiedSummary
        ? []
        : groupRegistryItems.filter((item) => {
            if (assignedRuleIds.has(item.technicalRuleId)) return false;
            assignedRuleIds.add(item.technicalRuleId);
            return true;
          });
      const summaryItems = isUnquantifiedSummary ? groupRegistryItems : displayItems;
      return {
        id: group.id,
        order: group.order,
        title: group.title,
        description: group.description,
        items: displayItems.sort((a, b) => a.order - b.order),
        statusSummary: this.ruleRegistryStatusSummary(summaryItems),
        affectedProjectCount: summaryItems.reduce((total, item) => total + item.affectedProjectCount, 0),
        primaryStatus: this.ruleRegistryGroupPrimaryStatus(summaryItems)
      };
    });
  }

  ruleSystemMap() {
    const tagLibrary = this.effectiveTagLibrary();
    return createRuleSystemMap({
      projects: this.workspace.projects,
      people: this.workspace.people,
      run: this.publishCandidateRun(),
      tagLibrary
    });
  }

  evidenceLibrary() {
    return evidenceLibrary;
  }

  tagTaxonomy(scope?: TagScope) {
    const tagLibrary = this.effectiveTagLibrary();
    const nodes = createTagTaxonomy({
      projects: this.workspace.projects,
      people: this.workspace.people,
      run: this.publishCandidateRun(),
      tagLibrary
    });
    return scope ? nodes.filter((node) => node.scope === scope) : nodes;
  }

  tagCoverageSummary() {
    const tagLibrary = this.effectiveTagLibrary();
    return createTagCoverageSummary({
      projects: this.workspace.projects,
      people: this.workspace.people,
      run: this.publishCandidateRun(),
      tagLibrary
    });
  }

  pendingRuleDecisions() {
    return this.ruleSystemMap().pendingDecisions;
  }

  /**
   * 本期导入数据能不能支撑每条规则做判断。字段缺失会让规则永远不命中，
   * 而 ruleGap / publishable 都不会因此报警，所以必须单独暴露给业务。
   */
  /** 制度第十三条的条文层级树，用于在规则维护页解释频次优先级的来源。 */
  policyClauseTree() {
    return policyClauseTree;
  }

  ruleAvailability() {
    return createRuleAvailabilityReport({
      projects: this.workspace.projects,
      run: this.publishCandidateRun(),
      ruleset: this.publishedRuleSet
    });
  }

  ruleImpact(id: string) {
    const tagLibrary = this.effectiveTagLibrary();
    return createRuleImpact(id, {
      projects: this.workspace.projects,
      people: this.workspace.people,
      run: this.publishCandidateRun(),
      tagLibrary
    });
  }

  listRuleDrafts() {
    return [...this.ruleDrafts.values()].sort((a, b) => a.technicalRuleId.localeCompare(b.technicalRuleId));
  }

  saveRuleDecisionDraft(id: string, input: Partial<RuleDecisionDraft>) {
    const technicalRuleId = normalizePendingDecisionId(id);
    const businessRule = businessRuleByTechnicalId(technicalRuleId);
    if (!businessRule) throw new BadRequestException(`Rule not found: ${technicalRuleId}`);
    const now = new Date().toISOString();
    const current = this.ruleDrafts.get(technicalRuleId);
    const draft = createRuleDecisionDraft(
      technicalRuleId,
      {
        ...current,
        ...input,
        id: current?.id ?? `draft-${technicalRuleId}`,
        pendingDecisionId: `pending-${technicalRuleId}`,
        technicalRuleId,
        status: current?.status === "submitted" ? "submitted" : "draft",
        submittedAt: current?.submittedAt ?? null,
        simulationRunId: current?.simulationRunId ?? null
      },
      now
    );
    this.ruleDrafts.set(technicalRuleId, draft);
    this.persistState();
    return draft;
  }

  generateRuleSuggestions(body: { scope: "current_run"; apply: true }) {
    if (body.scope !== "current_run" || body.apply !== true) {
      throw new BadRequestException("当前仅支持 { scope: \"current_run\", apply: true }");
    }
    const result = generateRuleSuggestions({
      run: this.publishCandidateRun(),
      projects: this.workspace.projects,
      existingDrafts: this.listRuleDrafts()
    });
    for (const draft of result.drafts) {
      this.ruleDrafts.set(draft.technicalRuleId, draft);
    }
    this.latestRuleSuggestionBatch = result.batch;
    this.persistState();
    return result.batch;
  }

  simulateRuleDecision(id: string) {
    const technicalRuleId = normalizePendingDecisionId(id);
    const draft = this.requireRuleDraft(technicalRuleId);
    if (!isResolvedRuleDraft(draft)) {
      throw new BadRequestException("请先补充现场和非现场检查次数，再进行沙盘试算");
    }
    const drafts = this.listRuleDrafts();
    const draftRuleSet = applyRuleDecisionDrafts(this.publishedRuleSet, drafts, "draft");
    const run = generateRun(
      { year: 2026, scope: "full_year" },
      this.workspace.projects,
      {
        people: this.workspace.people,
        assigneePoolMode: this.workspace.planningYear.rosterVersion.poolMode,
        runType: "what_if",
        ruleset: draftRuleSet,
        now: new Date().toISOString()
      }
    );
    this.runs.set(run.id, run);
    const updatedDraft: RuleDecisionDraft = { ...draft, status: "simulated", simulationRunId: run.id, updatedAt: new Date().toISOString() };
    this.ruleDrafts.set(technicalRuleId, updatedDraft);
    const result = this.createSimulationResult(`pending-${technicalRuleId}`, technicalRuleId, run);
    this.latestRuleSimulation = result;
    this.persistState();
    return result;
  }

  submitRuleDecision(id: string) {
    const technicalRuleId = normalizePendingDecisionId(id);
    const draft = this.requireRuleDraft(technicalRuleId);
    const businessRule = businessRuleByTechnicalId(technicalRuleId);
    const isManualConfirmation = businessRule?.publishImpact === "manual_needed";
    if (technicalRuleId === "P5") {
      throw new BadRequestException("该事项属于项目基础数据缺口，请先到项目维护补齐数据后再重新校验规则");
    }
    if (isManualConfirmation && (!draft.businessNote.trim() || !draft.confirmerNote.trim())) {
      throw new BadRequestException("请先填写处理说明和确认人说明，再纳入排期规则");
    }
    if (!isManualConfirmation && !isResolvedRuleDraft(draft)) {
      throw new BadRequestException("请先补充并保存量化口径，再提交发布");
    }
    const now = new Date().toISOString();
    const submittedDraft: RuleDecisionDraft = {
      ...draft,
      status: "submitted",
      submittedAt: now,
      updatedAt: now,
      ...(draft.suggestionMeta ? { suggestionMeta: { ...draft.suggestionMeta, reviewStatus: "accepted" } } : {})
    };
    this.ruleDrafts.set(technicalRuleId, submittedDraft);
    this.publishedRuleSet = applyRuleDecisionDrafts(defaultRuleSet, this.listRuleDrafts(), "submitted");
    const validationRun = generateRun(
      { year: 2026, scope: "full_year" },
      this.workspace.projects,
      {
        people: this.workspace.people,
        assigneePoolMode: this.workspace.planningYear.rosterVersion.poolMode,
        runType: "what_if",
        ruleset: this.publishedRuleSet,
        now
      }
    );
    this.runs.set(validationRun.id, validationRun);
    this.ruleValidationRun = validationRun;
    const result = this.createSimulationResult(`pending-${technicalRuleId}`, technicalRuleId, validationRun);
    this.latestRuleSimulation = result;
    this.rebuildPlanning();
    return {
      draft: submittedDraft,
      rulesetVersion: this.publishedRuleSet.version,
      validationRunId: validationRun.id,
      publishable: result.publishable,
      blockers: result.blockers,
      simulation: result,
      readiness: this.workspace.planningYear.readiness.find((gate) => gate.key === "rules")
    };
  }

  ruleEvidence(id: string) {
    const businessRule = businessRuleByTechnicalId(id);
    return {
      technicalRuleId: id,
      businessRule,
      evidence: evidenceForRule(id)
    };
  }

  planningYear(year = 2026) {
    if (year !== this.workspace.planningYear.year) throw new BadRequestException(`Unsupported planning year: ${year}`);
    return this.workspace.planningYear;
  }

  readiness(year = 2026) {
    return this.planningYear(year).readiness;
  }

  projectDiff(year = 2026) {
    return this.planningYear(year).projectChangeSet;
  }

  async importProjects(year = 2026, file?: { originalname: string; buffer: Uint8Array; mimetype?: string; size?: number }) {
    if (!file) return this.planningYear(year).projectBatch;
    const filename = this.normalizeUploadedFilename(file.originalname);
    if (!filename.toLowerCase().endsWith(".xlsx")) {
      throw new BadRequestException("请上传 .xlsx 格式的年度项目表");
    }
    const importedProjects = await importProjectsFromXlsxBuffer(file.buffer, { desensitize: false, year });
    if (!importedProjects.length) {
      throw new BadRequestException("未识别到可导入的项目数据");
    }
    this.workspace.people = this.mergeMaintainersIntoPeople(importedProjects);
    const tagLibrary = this.effectiveTagLibrary(importedProjects, this.workspace.people);
    this.workspace.projects = importedProjects.map((project) => syncProjectTags(this.normalizeProjectMaintainerIds(project), tagLibrary));
    this.projectBatchFilename = filename;
    this.projectBatchDataRows = importedProjects.length;
    this.projectBatchWorksheetRows = importedProjects.length + 1;
    this.projectBatchExpectedOnsiteTotal = importedProjects.reduce((total, project) => total + (project.expectedOnsiteCount ?? 0), 0);
    this.projectBatchExpectedOffsiteTotal = importedProjects.reduce((total, project) => total + (project.expectedOffsiteCount ?? 0), 0);
    this.projectFrozen = false;
    this.ruleValidationRun = null;
    this.resyncTags();
    return {
      batch: this.workspace.planningYear.projectBatch,
      importedProjects: importedProjects.length
    };
  }

  freezeProjects(year = 2026) {
    this.planningYear(year);
    this.projectFrozen = true;
    this.snapshotVersion += 1;
    this.rebuildPlanning();
    const planning = this.planningYear(year);
    return {
      snapshotId: planning.activeSnapshotId,
      frozenAt: planning.projectChangeSet.frozenAt,
      readiness: planning.readiness.find((gate) => gate.key === "projects")
    };
  }

  createRosterVersion(year = 2026) {
    return this.planningYear(year).rosterVersion;
  }

  confirmRosterVersion(year = 2026) {
    this.planningYear(year);
    this.rosterConfirmed = true;
    this.rosterVersionNumber += 1;
    this.rebuildPlanning();
    return this.workspace.planningYear.rosterVersion;
  }

  createProject(body: Partial<Project> & { member_count?: unknown; related_party_stock_count?: unknown }) {
    const payload = this.normalizeProjectPayload(body);
    const nextId = payload.id ?? `P${String(this.workspace.projects.length + 1).padStart(3, "0")}`;
    const draft: Project = {
      id: nextId,
      name: payload.name ?? "新增项目",
      partyType: payload.partyType ?? "lessee",
      groupId: payload.groupId ?? null,
      groupName: payload.groupName ?? null,
      dept: payload.dept ?? "",
      riskGrade: payload.riskGrade ?? "normal",
      isNpl: payload.isNpl ?? false,
      customerType: payload.customerType ?? "external",
      industry: payload.industry ?? "other",
      hospitalType: payload.hospitalType ?? null,
      bizType: payload.bizType ?? "leaseback",
      exposureInit: payload.exposureInit ?? 0,
      exposureBalance: payload.exposureBalance ?? 0,
      creditStart: payload.creditStart ?? "",
      creditEnd: payload.creditEnd ?? "",
      termHalf: payload.termHalf ?? null,
      gridConnected: payload.gridConnected ?? null,
      accountMonitored: payload.accountMonitored ?? null,
      realtimeMonitored: payload.realtimeMonitored ?? null,
      repayClean3y: payload.repayClean3y ?? null,
      isWarning: payload.isWarning ?? false,
      isOverdue: payload.isOverdue ?? false,
      isSettledThisYear: payload.isSettledThisYear ?? false,
      isNewWithin1y: payload.isNewWithin1y ?? false,
      lastOnsiteDate: payload.lastOnsiteDate ?? null,
      expectedOnsiteCount: payload.expectedOnsiteCount ?? 0,
      expectedOffsiteCount: payload.expectedOffsiteCount ?? 0,
      onsiteMaintainerName: payload.onsiteMaintainerName ?? null,
      offsiteMaintainerName: payload.offsiteMaintainerName ?? null,
      onsiteMaintainerId: payload.onsiteMaintainerId ?? null,
      offsiteMaintainerId: payload.offsiteMaintainerId ?? null,
      memberCount: payload.memberCount ?? null,
      relatedPartyStockCount: payload.relatedPartyStockCount ?? null,
      primaryResponsibleDept: payload.primaryResponsibleDept,
      assistingDept: payload.assistingDept ?? null,
      approvalRequirement: payload.approvalRequirement ?? null,
      companySpecialRequirement: payload.companySpecialRequirement ?? false,
      warningPlan: payload.warningPlan ?? null,
      inspectionContactName: payload.inspectionContactName ?? null,
      reportOwnerName: payload.reportOwnerName ?? null,
      rectificationOwnerName: payload.rectificationOwnerName ?? null,
      preferredInspectionMonth: payload.preferredInspectionMonth ?? null,
      unavailableMonths: payload.unavailableMonths ?? [],
      offsiteInfoChannels: payload.offsiteInfoChannels ?? [],
      tagIds: payload.tagIds ?? []
    };
    const tagLibrary = this.effectiveTagLibrary();
    const normalizedDraft = this.normalizeProjectMaintainerIds(draft);
    const project = payload.tagIds ? applyProjectTagIds(normalizedDraft, payload.tagIds, tagLibrary) : syncProjectTags(normalizedDraft, tagLibrary);
    this.workspace.projects = [...this.workspace.projects, project];
    this.projectFrozen = false;
    this.ruleValidationRun = null;
    this.resyncTags();
    return this.workspace.projects.find((item) => item.id === nextId) ?? project;
  }

  updateProject(id: string, body: Partial<Project> & { member_count?: unknown; related_party_stock_count?: unknown }) {
    const current = this.workspace.projects.find((project) => project.id === id);
    if (!current) throw new BadRequestException(`Project not found: ${id}`);
    const payload = this.normalizeProjectPayload(body);
    const merged = this.normalizeProjectMaintainerIds({ ...current, ...payload });
    const tagLibrary = this.effectiveTagLibrary();
    const next = payload.tagIds ? applyProjectTagIds(merged, payload.tagIds, tagLibrary) : syncProjectTags(merged, tagLibrary);
    this.workspace.projects = this.workspace.projects.map((project) => (project.id === id ? next : project));
    this.projectFrozen = false;
    this.ruleValidationRun = null;
    this.resyncTags();
    return this.workspace.projects.find((project) => project.id === id) ?? next;
  }

  bulkProjectTags(body: { projectIds: string[]; tagIds: string[]; mode: "add" | "remove" }) {
    const ids = new Set(body.projectIds);
    const tagLibrary = this.effectiveTagLibrary();
    this.workspace.projects = this.workspace.projects.map((project) => {
      if (!ids.has(project.id)) return project;
      const current = project.tagIds ?? syncProjectTags(project, tagLibrary).tagIds ?? [];
      const nextTagIds = body.mode === "remove"
        ? current.filter((id) => !body.tagIds.includes(id))
        : [...current, ...body.tagIds];
      return applyProjectTagIds(project, nextTagIds, tagLibrary);
    });
    this.projectFrozen = false;
    this.ruleValidationRun = null;
    this.resyncTags();
    return this.workspace.projects.filter((project) => ids.has(project.id));
  }

  bulkUpdateEnergyFields(body: { projectIds: string[]; updates: Record<string, unknown>; reason?: string }) {
    const requestedIds = [...new Set((body.projectIds ?? []).filter((id): id is string => typeof id === "string" && id.trim().length > 0).map((id) => id.trim()))];
    if (!requestedIds.length) throw new BadRequestException("请选择需要批量确认的能源环保项目");

    const rawUpdates = body.updates ?? {};
    const invalidKeys = Object.keys(rawUpdates).filter((key) => !energyFieldKeys.includes(key as EnergyFieldKey));
    if (invalidKeys.length) throw new BadRequestException(`仅允许更新能源豁免判断字段：${energyFieldKeys.map((key) => energyFieldLabels[key]).join("、")}`);

    const updates = Object.fromEntries(
      energyFieldKeys
        .filter((key) => Object.prototype.hasOwnProperty.call(rawUpdates, key))
        .map((key) => {
          const value = rawUpdates[key];
          if (typeof value !== "boolean") throw new BadRequestException(`${energyFieldLabels[key]}只能填写是或否；保持不变请不要传该字段`);
          return [key, value];
        })
    ) as EnergyFieldUpdates;
    const changedFieldKeys = Object.keys(updates) as EnergyFieldKey[];
    if (!changedFieldKeys.length) throw new BadRequestException("请选择至少一个需要确认的能源字段");

    const requested = new Set(requestedIds);
    const targetIds = this.workspace.projects.filter((project) => requested.has(project.id) && this.isEnergyExemptionScope(project)).map((project) => project.id);
    if (!targetIds.length) throw new BadRequestException("所选项目中没有符合 R5 判断范围的能源环保项目");

    const beforeSummary = this.energyExemptionSummary();
    const targetIdSet = new Set(targetIds);
    const tagLibrary = this.effectiveTagLibrary();
    this.workspace.projects = this.workspace.projects.map((project) => {
      if (!targetIdSet.has(project.id)) return project;
      return syncProjectTags({ ...project, ...updates }, tagLibrary);
    });
    this.projectFrozen = false;

    const validationRun = generateRun(
      { year: this.workspace.planningYear.year, scope: "full_year" },
      this.workspace.projects,
      {
        people: this.workspace.people,
        assigneePoolMode: this.workspace.planningYear.rosterVersion.poolMode,
        runType: "what_if",
        ruleset: this.publishedRuleSet,
        now: new Date().toISOString()
      }
    );
    this.runs.set(validationRun.id, validationRun);
    this.ruleValidationRun = validationRun;
    this.latestRuleSimulation = null;
    this.latestRuleSuggestionBatch = null;
    this.resyncTags();

    const afterSummary = this.energyExemptionSummary();
    const updatedProjects = this.workspace.projects.filter((project) => targetIdSet.has(project.id));

    return {
      updatedCount: updatedProjects.length,
      updatedProjectIds: updatedProjects.map((project) => project.id),
      fieldChanges: changedFieldKeys.map((key) => ({
        field: key,
        label: energyFieldLabels[key],
        value: updates[key]
      })),
      beforeSummary,
      afterSummary,
      r5CandidateProjectIds: updatedProjects.filter((project) => this.satisfiesEnergyExemption(project)).map((project) => project.id),
      stillPendingProjectIds: this.workspace.projects.filter((project) => this.needsEnergyExemptionReview(project)).map((project) => project.id),
      reason: body.reason?.trim() || "导入后批量确认能源豁免条件"
    };
  }

  bulkDeleteProjects(body: { projectIds: string[] }) {
    const requestedIds = [...new Set((body.projectIds ?? []).filter((id): id is string => typeof id === "string" && id.trim().length > 0).map((id) => id.trim()))];
    if (!requestedIds.length) throw new BadRequestException("请选择需要移出项目池的项目");
    const requested = new Set(requestedIds);
    const deletedProjectIds = this.workspace.projects.filter((project) => requested.has(project.id)).map((project) => project.id);
    if (!deletedProjectIds.length) {
      return {
        deletedCount: 0,
        deletedProjectIds,
        remainingProjects: this.workspace.projects.length
      };
    }

    const deleted = new Set(deletedProjectIds);
    this.workspace.projects = this.workspace.projects.filter((project) => !deleted.has(project.id));
    this.projectBatchDataRows = this.workspace.projects.length;
    this.projectBatchWorksheetRows = this.workspace.projects.length + 1;
    this.projectBatchExpectedOnsiteTotal = this.workspace.projects.reduce((total, project) => total + (project.expectedOnsiteCount ?? 0), 0);
    this.projectBatchExpectedOffsiteTotal = this.workspace.projects.reduce((total, project) => total + (project.expectedOffsiteCount ?? 0), 0);
    this.projectFrozen = false;

    const validationRun = generateRun(
      { year: this.workspace.planningYear.year, scope: "full_year" },
      this.workspace.projects,
      {
        people: this.workspace.people,
        assigneePoolMode: this.workspace.planningYear.rosterVersion.poolMode,
        runType: "what_if",
        ruleset: this.publishedRuleSet,
        now: new Date().toISOString()
      }
    );
    this.runs.set(validationRun.id, validationRun);
    this.ruleValidationRun = validationRun;
    this.latestRuleSimulation = null;
    this.latestRuleSuggestionBatch = null;
    this.resyncTags();

    return {
      deletedCount: deletedProjectIds.length,
      deletedProjectIds,
      remainingProjects: this.workspace.projects.length
    };
  }

  createPerson(body: Partial<Person>) {
    const tagLibrary = this.effectiveTagLibrary();
    const person = syncPersonTags({
      id: body.id ?? `person-${String(this.workspace.people.length + 1).padStart(3, "0")}`,
      name: body.name ?? "新增人员",
      baseCity: body.baseCity ?? "深圳",
      dept: body.dept ?? "资产管理部",
      specialTags: body.specialTags ?? [],
      longTermGroupIds: body.longTermGroupIds ?? [],
      longTermProjectIds: body.longTermProjectIds ?? [],
      isActive: body.isActive ?? true,
      activeFrom: body.activeFrom ?? null,
      activeTo: body.activeTo ?? null,
      pool: body.pool ?? ["asset7", "all26"],
      responsibilityRoles: body.responsibilityRoles ?? ["asset_management_owner", "report_owner"],
      annualOnsiteWeekCapacity: body.annualOnsiteWeekCapacity ?? 44,
      monthlyOnsiteLimit: body.monthlyOnsiteLimit ?? 4,
      offsiteTaskCapacity: body.offsiteTaskCapacity ?? 36,
      unavailableMonths: body.unavailableMonths ?? [],
      tagIds: body.tagIds ?? []
    }, tagLibrary);
    this.workspace.people = [...this.workspace.people, person];
    this.rosterConfirmed = false;
    this.ruleValidationRun = null;
    this.resyncTags();
    return this.workspace.people.find((item) => item.id === person.id) ?? person;
  }

  updatePerson(id: string, body: Partial<Person>) {
    const current = this.workspace.people.find((person) => person.id === id);
    if (!current) throw new BadRequestException(`Person not found: ${id}`);
    const nextName = body.name !== undefined ? body.name.trim() : current.name;
    if (!nextName) throw new BadRequestException("人员姓名不能为空");
    const nextPools = body.pool ?? current.pool;
    const duplicated = this.workspace.people.find((person) =>
      person.id !== id &&
      person.name.trim() === nextName &&
      person.pool.some((mode) => nextPools.includes(mode))
    );
    if (duplicated) throw new BadRequestException(`同一人员池内已存在姓名为“${nextName}”的人员`);
    const oldName = current.name;
    const nameChanged = oldName.trim() !== nextName;
    const merged = { ...current, ...body, name: nextName };
    const tagLibrary = this.effectiveTagLibrary();
    const next = body.tagIds ? applyPersonTagIds(merged, body.tagIds, tagLibrary) : syncPersonTags(merged, tagLibrary);
    this.workspace.people = this.workspace.people.map((person) => (person.id === id ? next : person));
    const syncSummary = nameChanged ? this.syncPersonNameReferences(id, oldName, nextName) : { projectMaintainerRefs: 0, taskAssigneeRefs: 0, decisionLogRefs: 0 };
    this.rosterConfirmed = false;
    this.ruleValidationRun = null;
    this.resyncTags();
    return {
      ...(this.workspace.people.find((person) => person.id === id) ?? next),
      syncSummary
    };
  }

  private syncPersonNameReferences(personId: string, oldName: string, nextName: string) {
    const oldNameUnique = this.workspace.people.filter((person) => person.name.trim() === oldName.trim()).length === 0;
    const touchedProjects = new Set<string>();
    this.workspace.projects = this.workspace.projects.map((project) => {
      let nextProject = project;
      const patch: Partial<Project> = {};
      if (project.onsiteMaintainerId === personId) patch.onsiteMaintainerName = nextName;
      if (project.offsiteMaintainerId === personId) patch.offsiteMaintainerName = nextName;
      if (!project.onsiteMaintainerId && oldNameUnique && project.onsiteMaintainerName === oldName) {
        patch.onsiteMaintainerId = personId;
        patch.onsiteMaintainerName = nextName;
      }
      if (!project.offsiteMaintainerId && oldNameUnique && project.offsiteMaintainerName === oldName) {
        patch.offsiteMaintainerId = personId;
        patch.offsiteMaintainerName = nextName;
      }
      if (Object.keys(patch).length) {
        touchedProjects.add(project.id);
        nextProject = { ...project, ...patch };
      }
      return nextProject;
    });

    let taskAssigneeRefs = 0;
    let decisionLogRefs = 0;
    for (const run of [...this.runs.values()]) {
      if (isRunLocked(run)) continue;
      let changed = false;
      const tasks = run.tasks.map((task) => {
        if (task.assigneeId !== personId) return task;
        taskAssigneeRefs += 1;
        changed = true;
        return { ...task, assigneeName: nextName };
      });
      const decisionLogs = run.decisionLogs.map((log) => {
        if (log.output.assigneeId !== personId || log.output.assigneeName === nextName) return log;
        decisionLogRefs += 1;
        changed = true;
        return {
          ...log,
          output: {
            ...log.output,
            assigneeName: nextName
          }
        };
      });
      if (changed) this.replaceRun({ ...run, tasks, decisionLogs });
    }

    return {
      projectMaintainerRefs: touchedProjects.size,
      taskAssigneeRefs,
      decisionLogRefs
    };
  }

  bulkPersonTags(body: { personIds: string[]; tagIds: string[]; mode: "add" | "remove" }) {
    const ids = new Set(body.personIds);
    const tagLibrary = this.effectiveTagLibrary();
    this.workspace.people = this.workspace.people.map((person) => {
      if (!ids.has(person.id)) return person;
      const current = person.tagIds ?? syncPersonTags(person, tagLibrary).tagIds ?? [];
      const nextTagIds = body.mode === "remove"
        ? current.filter((id) => !body.tagIds.includes(id))
        : [...current, ...body.tagIds];
      return applyPersonTagIds(person, nextTagIds, tagLibrary);
    });
    this.rosterConfirmed = false;
    this.ruleValidationRun = null;
    this.resyncTags();
    return this.workspace.people.filter((person) => ids.has(person.id));
  }

  listRuns(runType?: SchedulingRun["runType"]) {
    return [...this.runs.values()]
      .filter((run) => (runType ? run.runType === runType : true))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  getRun(id: string) {
    return this.runs.get(id);
  }

  private replaceRun(run: SchedulingRun) {
    this.runs.set(run.id, run);
    if (this.workspace.currentRun.id === run.id) this.workspace.currentRun = run;
    if (this.workspace.asset7Run.id === run.id) this.workspace.asset7Run = run;
    if (this.ruleValidationRun?.id === run.id) this.ruleValidationRun = run;
  }

  generate(mode: AssigneePoolMode = "sampleMaintainers", runType: "official" | "what_if" = "official", planCycle: PlanCycle = "annual") {
    const isAnnual = planCycle === "annual";
    if (runType === "official" && isAnnual && !this.workspace.planningYear.canGenerateOfficial) {
      throw new BadRequestException("年度数据准备闸门未全部通过，不能生成正式排期");
    }
    if (runType === "official" && !isAnnual && !this.workspace.planningYear.canGenerateSandbox) {
      throw new BadRequestException("项目或人员准备未通过，不能生成新增项目计划");
    }
    if (runType === "official" && isAnnual && !this.publishCandidateRun().audit.publishable) {
      throw new BadRequestException("当前候选方案仍有硬阻断，不能生成正式排期");
    }
    if (runType === "what_if" && !this.workspace.planningYear.canGenerateSandbox) {
      throw new BadRequestException("项目或人员准备未通过，不能生成沙盘试算");
    }
    const selectedProjects = this.projectsForPlanCycle(planCycle, this.workspace.planningYear.year);
    const run = generateRun(
      { year: this.workspace.planningYear.year, scope: "full_year" },
      selectedProjects,
      {
        people: this.workspace.people,
        assigneePoolMode: mode,
        runType,
        planCycle,
        ruleset: this.publishedRuleSet,
        createdBy: this.operator,
        now: new Date().toISOString()
      }
    );
    this.runs.set(run.id, run);
    if (runType === "official") this.workspace.currentRun = run;
    if (runType === "what_if" && mode === "asset7") this.workspace.asset7Run = run;
    this.rebuildPlanning();
    return run;
  }

  generateForPlanningYear(year = 2026, mode: AssigneePoolMode = "sampleMaintainers", runType: "official" | "what_if" = "official", planCycle: PlanCycle = "annual") {
    this.planningYear(year);
    return this.generate(mode, runType, planCycle);
  }

  publishRun(id: string) {
    const run = this.requireRun(id);
    const published = publish(run, this.operator);
    this.runs.set(id, published);
    this.workspace.currentRun = published;
    // 发布即以已发布方案为准：丢弃在此之前累积的自动候选，
    // 否则刚发布就会立刻显示「候选与已发布不一致」的提示。
    if (this.autoCandidateRunId) {
      if (this.ruleValidationRun?.id === this.autoCandidateRunId) this.ruleValidationRun = null;
      this.runs.delete(this.autoCandidateRunId);
      this.autoCandidateRunId = null;
    }
    this.rebuildPlanning();
    return published;
  }

  // ── 法定节假日 ──────────────────────────────────────────────────────
  //
  // 节假日是国务院每年公布的数据，不是能推导的规则，所以只能人工录入。
  // 缺某年日历时排期会直接抛错而不是静默沿用上一年——沿用会把现场检查排进
  // 真实的法定节假日，且不产生任何告警。

  holidayCalendars() {
    return {
      calendars: listHolidayCalendars().map((calendar) => ({
        ...calendar,
        holidayCount: calendar.holidays.length,
        makeUpCount: calendar.makeUpWorkdays.length,
        // 代码内置的年份不允许在界面上删除，避免把已经排好的年度弄成不可发布。
        editable: this.manualHolidayYears.has(calendar.year)
      })),
      builtInYears: listHolidayCalendars().map((c) => c.year).filter((year) => !this.manualHolidayYears.has(year))
    };
  }

  saveHolidayCalendar(year: number, body: { holidays?: unknown; makeUpWorkdays?: unknown }) {
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      throw new BadRequestException("年度不合法，请填写 2000 到 2100 之间的年份");
    }
    const asDates = (value: unknown) =>
      Array.isArray(value) ? value.map((item) => String(item)) : String(value ?? "").split(/[\s,，、;；]+/);
    const result = normalizeHolidayCalendarInput({
      year,
      holidays: asDates(body.holidays),
      makeUpWorkdays: asDates(body.makeUpWorkdays)
    });
    if (result.invalid.length) {
      throw new BadRequestException(`以下日期无法识别或不属于 ${year} 年，请核对后重填：${result.invalid.slice(0, 8).join("、")}`);
    }
    if (result.overlap.length) {
      throw new BadRequestException(`同一天不能既是法定节假日又是调休补班：${result.overlap.join("、")}`);
    }
    if (!result.holidays.length) {
      throw new BadRequestException("至少要录入一天法定节假日");
    }
    registerHolidayCalendar(createHolidayCalendar(year, result.holidays, result.makeUpWorkdays));
    this.manualHolidayYears.add(year);
    // 日历直接决定第四道准备闸门，存完必须重算，否则界面上闸门还是红的。
    this.rebuildPlanning();
    this.persistState();
    return {
      year,
      holidays: result.holidays,
      makeUpWorkdays: result.makeUpWorkdays,
      holidayCount: result.holidays.length,
      makeUpCount: result.makeUpWorkdays.length
    };
  }

  deleteHolidayCalendar(year: number) {
    if (!this.manualHolidayYears.has(year)) {
      throw new BadRequestException("该年度日历由系统内置，不能删除");
    }
    unregisterHolidayCalendar(year);
    this.manualHolidayYears.delete(year);
    this.rebuildPlanning();
    this.persistState();
    return { year, removed: true };
  }

  archiveRun(id: string) {
    const run = this.requireRun(id);
    if (run.runType !== "official") throw new BadRequestException("只有正式排期可以归档");
    const archived: SchedulingRun = { ...run, status: "archived" };
    this.replaceRun(archived);
    this.rebuildPlanning();
    return archived;
  }

  updateTaskStatus(
    id: string,
    taskId: string,
    body: { status?: Task["status"]; actualCompletedAt?: string | null; reportRef?: string | null }
  ) {
    const run = this.requireRun(id);
    this.assertRunEditable(run);
    const currentTask = run.tasks.find((task) => task.id === taskId);
    if (!currentTask) throw new BadRequestException(`Task not found: ${taskId}`);
    const allowedStatuses = new Set<Task["status"]>(["pending", "completed", "delayed"]);
    const nextStatus = body.status ?? currentTask.status;
    if (!allowedStatuses.has(nextStatus)) throw new BadRequestException("执行状态仅支持已排期、已完成或已延期");
    const nextTasks = run.tasks.map((task) =>
      task.id === taskId
        ? {
            ...task,
            status: nextStatus,
            actualCompletedAt:
              body.actualCompletedAt !== undefined
                ? body.actualCompletedAt
                : nextStatus === "completed"
                  ? task.actualCompletedAt ?? new Date().toISOString().slice(0, 10)
                  : task.actualCompletedAt,
            reportRef: body.reportRef !== undefined ? body.reportRef : task.reportRef
          }
        : task
    );
    const next: SchedulingRun = { ...run, tasks: nextTasks };
    this.replaceRun(next);
    this.persistState();
    return next;
  }

  /**
   * 统一的人工覆写入口。
   *
   * 集中在一处的原因：arrange 需要 people/projects 才能落位，单条和批量两条路径
   * 必须传一样的东西，否则会出现「单条能确认、批量确认排不进去」这种只在一边复现的怪事。
   * 顺带把引擎的「排不进去」翻译成业务能读懂的 400，而不是冒一个 500 出去。
   */
  private runOverride(
    run: SchedulingRun,
    taskId: string,
    field: "assigneeId" | "scheduledDate" | "manualDisposition" | "checkType",
    value: string | null,
    reason: string
  ) {
    try {
      return overrideDecision(run, taskId, field, value, reason, this.operator, {
        people: this.workspace.people,
        projects: this.workspace.projects
      });
    } catch (error) {
      if (error instanceof ManualArrangeUnplaceableError) throw new BadRequestException(error.message);
      throw error;
    }
  }

  // ── 时间冲突 ────────────────────────────────────────────────────────
  //
  // 冲突模型一直有 status 和 resolution 字段，audit 与 issue-board 也早就按
  // status === "open" 过滤——只是从来没有代码写过 open 以外的值。这里补的正是那个写入方。
  // 优先重排：能改到不冲突就不该带着已知的制度偏离发布。

  rescheduleConflictTask(id: string, taskId: string, body: { reason?: string }) {
    const run = this.requireRun(id);
    this.assertRunEditable(run);
    try {
      const next = rescheduleTask(run, taskId, body.reason?.trim() || "系统重排以消除时间冲突", this.operator, {
        people: this.workspace.people,
        projects: this.workspace.projects
      });
      this.replaceRun(next);
      this.persistState();
      const task = next.tasks.find((item) => item.id === taskId);
      return { taskId, scheduledDate: task?.scheduledDate ?? null, endDate: task?.endDate ?? null, hardConflicts: next.audit.hardConflicts };
    } catch (error) {
      if (error instanceof ManualArrangeUnplaceableError || error instanceof RescheduleNoBetterSlotError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
  }

  decideRunConflict(id: string, body: { conflictKey?: string; status?: string; reason?: string }) {
    const run = this.requireRun(id);
    this.assertRunEditable(run);
    const key = body.conflictKey?.trim();
    if (!key) throw new BadRequestException("请指定要处理的冲突");
    const status = body.status === "overridden" || body.status === "resolved" ? body.status : null;
    if (!status) throw new BadRequestException("处理方式只能是例外放行或确认接受");
    try {
      const next = decideConflict(run, key, status, body.reason ?? "", this.operator);
      this.replaceRun(next);
      this.persistState();
      return { conflictKey: key, status, hardConflicts: next.audit.hardConflicts, publishable: next.audit.publishable };
    } catch (error) {
      if (error instanceof ConflictDecisionReasonRequiredError) throw new BadRequestException(error.message);
      if (error instanceof Error && error.message.startsWith("Conflict not found")) {
        throw new BadRequestException("这条冲突已经不存在了，可能刚被别的改动消除。请刷新后重看。");
      }
      throw error;
    }
  }

  overrideTask(id: string, taskId: string, body: { field: "assigneeId" | "scheduledDate" | "manualDisposition" | "checkType"; value: string | null; reason: string }) {
    const run = this.requireRun(id);
    this.assertRunEditable(run);
    // arrange 要按与自动排期相同的口径落位，所以得把人员和项目一起给过去。
    const overridden = this.runOverride(run, taskId, body.field, body.value, body.reason);
    const next =
      body.field === "assigneeId"
        ? {
            ...overridden,
            tasks: overridden.tasks.map((task) =>
              task.id === taskId
                ? {
                    ...task,
                    assigneeName: body.value ? this.workspace.people.find((person) => person.id === body.value)?.name ?? task.assigneeName : null
                  }
                : task
            )
          }
        : overridden;
    this.replaceRun(next);
    this.persistState();
    return next;
  }

  /**
   * 批量处理待人工确认的任务。
   *
   * 真实数据有 74 条待人工，其中 46 条同属「小额敞口是否检查」一类，逐条点不现实。
   * 单独开一条路由而不是让前端循环调 74 次单条接口：Cloudflare 上每次写操作都要把
   * 整份工作区快照搬进 Durable Object 存储，循环调用等于搬 74 次。这里只搬一次。
   *
   * 把 74 个客户标记为本年不检查是合规决定，所以原因必填，且每条都单独留痕、
   * 记录操作人——批量只是省点击，不是省责任。
   */
  bulkTaskDisposition(id: string, body: { taskIds: string[]; value: ManualDisposition; reason: string }) {
    const run = this.requireRun(id);
    this.assertRunEditable(run);
    const reason = body.reason?.trim();
    if (!reason) throw new BadRequestException("批量确认必须填写原因，原因会写入审计留痕");
    const taskIds = [...new Set(body.taskIds ?? [])];
    if (!taskIds.length) throw new BadRequestException("请先选择要处理的任务");

    const known = new Set(run.tasks.map((task) => task.id));
    const missing = taskIds.filter((taskId) => !known.has(taskId));
    if (missing.length) throw new BadRequestException(`任务不存在：${missing.join("、")}`);

    // 逐条走和单条处理完全相同的路径，保证留痕与状态推导一致；只在最后落一次盘。
    let next = run;
    for (const taskId of taskIds) {
      next = this.runOverride(next, taskId, "manualDisposition", body.value, reason);
    }
    this.replaceRun(next);
    this.persistState();
    return next;
  }

  adjustProjectTaskCount(id: string, projectId: string, body: { checkType: Task["checkType"]; count: number; reason: string }) {
    const run = this.requireRun(id);
    this.assertRunEditable(run);
    const project = this.workspace.projects.find((item) => item.id === projectId);
    if (!project) throw new BadRequestException(`Project not found: ${projectId}`);
    if (body.checkType !== "onsite" && body.checkType !== "offsite") {
      throw new BadRequestException("检查形式仅支持现场或非现场");
    }
    // 第六个参数是操作人。此前漏传，导致「改检查次数」这一项的审计留痕里
    // 操作人永远是默认值 dev-user——而其余四项人工调整都记录了真实操作人。
    const next = adjustProjectTaskCount(run, project, body.checkType, body.count, body.reason || "人工调整检查次数", this.operator);
    this.replaceRun(next);
    this.persistState();
    return next;
  }

  decisionChain(id: string, projectId: string) {
    const run = this.requireRun(id);
    const project = this.workspace.projects.find((item) => item.id === projectId);
    if (!project) throw new BadRequestException(`Project not found: ${projectId}`);
    return createDecisionExplanations({
      project,
      logs: run.decisionLogs.filter((entry) => entry.projectId === projectId),
      tasks: run.tasks.filter((task) => task.projectId === projectId),
      conflicts: run.conflicts
    });
  }

  diff(from: string, to: string) {
    return diffRuns(this.requireRun(from), this.requireRun(to));
  }

  private effectiveTagLibrary(projects = this.workspace.projects, people = this.workspace.people) {
    return extendTagLibraryWithRelationships(this.tagLibrary, projects, people);
  }

  private mergeMaintainersIntoPeople(projects: Project[]) {
    const existingNames = new Set(this.workspace.people.map((person) => person.name));
    const maintainerNames = [
      ...new Set(
        projects
          .flatMap((project) => [project.onsiteMaintainerName, project.offsiteMaintainerName])
          .filter((name): name is string => Boolean(name?.trim()))
      )
    ].filter((name) => !existingNames.has(name));
    if (!maintainerNames.length) return this.workspace.people;
    const nextPeople = [...this.workspace.people];
    for (const [index, name] of maintainerNames.entries()) {
      nextPeople.push({
        id: `excel-maintainer-${String(this.workspace.people.length + index + 1).padStart(3, "0")}`,
        name,
        baseCity: "深圳",
        dept: "Excel原维护人",
        specialTags: [],
        longTermGroupIds: [],
        longTermProjectIds: [],
        isActive: true,
        activeFrom: null,
        activeTo: null,
        pool: ["asset7", "all26", "sampleMaintainers", "businessSupport"],
        responsibilityRoles: ["business_owner", "business_support", "report_owner"],
        annualOnsiteWeekCapacity: 24,
        monthlyOnsiteLimit: 2,
        offsiteTaskCapacity: 24,
        unavailableMonths: []
      });
    }
    return nextPeople;
  }

  private normalizeProjectMaintainerIds(project: Project): Project {
    const peopleByName = new Map<string, Person[]>();
    for (const person of this.workspace.people) {
      peopleByName.set(person.name, [...(peopleByName.get(person.name) ?? []), person]);
    }
    const resolve = (name: string | null | undefined) => {
      if (!name) return null;
      const matches = peopleByName.get(name) ?? [];
      return matches.length === 1 ? matches[0]!.id : null;
    };
    return {
      ...project,
      onsiteMaintainerId: project.onsiteMaintainerId ?? resolve(project.onsiteMaintainerName),
      offsiteMaintainerId: project.offsiteMaintainerId ?? resolve(project.offsiteMaintainerName)
    };
  }

  private resyncTags() {
    const tagLibrary = this.effectiveTagLibrary();
    this.workspace.projects = this.workspace.projects.map((project) => syncProjectTags(project, tagLibrary));
    this.workspace.people = this.workspace.people.map((person) => syncPersonTags(person, tagLibrary));
    // 只有「自动候选」可以被字段编辑重算；规则试算产生的 run 归规则维护流程管理，不能被覆盖。
    if (!this.ruleValidationRun || this.ruleValidationRun.id === this.autoCandidateRunId) {
      this.refreshCurrentCandidateRun();
    }
    this.rebuildPlanning();
  }

  /**
   * 字段编辑后重算「候选」排期。
   *
   * 三条不变式（回归测试见 workspace.service.spec.ts）：
   * ① 永不触碰 workspace.currentRun —— 已发布/已归档方案不会被静默替换；
   * ② 候选固定为 what_if —— official 只能由用户显式生成；
   * ③ 原地替换上一份自动候选 —— runs 不再无界累积。
   */
  private refreshCurrentCandidateRun() {
    const basis = this.publishCandidateRun();
    const planCycle = basis.planCycle ?? "annual";
    const selectedProjects = this.projectsForPlanCycle(planCycle, this.workspace.planningYear.year);
    const run = generateRun(
      { year: this.workspace.planningYear.year, scope: "full_year" },
      selectedProjects,
      {
        people: this.workspace.people,
        assigneePoolMode: this.workspace.planningYear.rosterVersion.poolMode,
        runType: "what_if",
        planCycle,
        ruleset: this.publishedRuleSet,
        now: new Date().toISOString()
      }
    );
    if (this.autoCandidateRunId && this.autoCandidateRunId !== run.id) {
      this.runs.delete(this.autoCandidateRunId);
    }
    this.ruleValidationRun = run;
    this.autoCandidateRunId = run.id;
    this.runs.set(run.id, run);
  }

  private rebuildPlanning() {
    this.workspace.planningYear = createPlanningYearWorkspace({
      year: this.workspace.planningYear.year,
      projects: this.workspace.projects,
      people: this.workspace.people,
      ruleset: this.publishedRuleSet,
      currentRun: this.ruleValidationRun ?? this.workspace.currentRun,
      sampleDataRows: this.projectBatchDataRows,
      worksheetRows: this.projectBatchWorksheetRows,
      sourceFilename: this.projectBatchFilename,
      expectedOnsiteTotal: this.projectBatchExpectedOnsiteTotal,
      expectedOffsiteTotal: this.projectBatchExpectedOffsiteTotal,
      projectFrozen: this.projectFrozen,
      rosterConfirmed: this.rosterConfirmed,
      snapshotVersion: this.snapshotVersion,
      rosterVersionNumber: this.rosterVersionNumber,
      now: new Date().toISOString()
    });
    this.persistState();
  }

  private requireRun(id: string) {
    const run = this.runs.get(id);
    if (!run) throw new Error(`Run not found: ${id}`);
    return run;
  }

  private assertRunEditable(run: SchedulingRun) {
    if (!isRunLocked(run)) return;
    const latestEndDate = latestRunEndDate(run);
    throw new BadRequestException(`已超过最晚计划结束日${latestEndDate ? ` ${latestEndDate}` : ""}，排期已锁定`);
  }

  private ruleRegistryStatusLabel(status: RuleRegistryItem["status"]) {
    const labels: Record<RuleRegistryItem["status"], string> = {
      effective: "已生效",
      pending_action: "待补口径",
      pending_data: "待补数据",
      draft: "已暂存",
      simulated: "已试算，待纳入",
      manual_confirmed: "人工确认已纳入"
    };
    return labels[status];
  }

  private ruleRegistryStatusSummary(items: RuleRegistryItem[]): RuleRegistryGroup["statusSummary"] {
    return {
      total: items.length,
      effective: items.filter((item) => item.status === "effective").length,
      pendingAction: items.filter((item) => item.status === "pending_action").length,
      pendingData: items.filter((item) => item.status === "pending_data").length,
      draft: items.filter((item) => item.status === "draft").length,
      simulated: items.filter((item) => item.status === "simulated").length,
      manualConfirmed: items.filter((item) => item.status === "manual_confirmed").length
    };
  }

  private ruleRegistryGroupPrimaryStatus(items: RuleRegistryItem[]): RuleRegistryGroup["primaryStatus"] {
    const summary = this.ruleRegistryStatusSummary(items);
    if (summary.pendingData > 0) return "needs_data";
    if (summary.draft > 0 || summary.simulated > 0) return "in_progress";
    if (summary.pendingAction > 0) return "needs_action";
    return "ready";
  }

  private ruleRegistryOutcome(defaultOutcome: string, draft: RuleDecisionDraft) {
    if (!isResolvedRuleDraft(draft)) {
      return `人工确认口径：${draft.businessNote || defaultOutcome}`;
    }
    const onsite = this.registryFrequencyLabel(draft.onsite);
    const offsite = this.registryFrequencyLabel(draft.offsite);
    const note = draft.businessNote ? `；${draft.businessNote}` : "";
    return `人工确认口径：现场${onsite}，非现场${offsite}${note}`;
  }

  private registryFrequencyLabel(value: RuleDecisionDraft["onsite"]) {
    if (value.special) return value.note ?? "人工确认";
    return `${value.count ?? 0}次/${value.period === "two_years" ? "两年" : "年"}`;
  }

  private requireRuleDraft(technicalRuleId: string) {
    const draft = this.ruleDrafts.get(technicalRuleId);
    if (!draft) throw new BadRequestException("请先补充并保存口径草稿");
    return draft;
  }

  private createSimulationResult(pendingDecisionId: string, technicalRuleId: string, run: SchedulingRun): RuleSimulationResult {
    const before = this.workspace.currentRun.audit;
    const after = run.audit;
    const blockers = [
      after.ruleGap > 0 ? `仍有 ${after.ruleGap} 个待补口径` : null,
      after.hardConflicts > 0 ? `仍有 ${after.hardConflicts} 个硬冲突` : null
    ].filter((item): item is string => Boolean(item));
    return {
      id: `sim-${technicalRuleId}-${Date.now()}`,
      pendingDecisionId,
      technicalRuleId,
      runId: run.id,
      createdAt: new Date().toISOString(),
      before,
      after,
      delta: {
        ruleGap: after.ruleGap - before.ruleGap,
        onsiteTasks: after.onsiteTasks - before.onsiteTasks,
        offsiteTasks: after.offsiteTasks - before.offsiteTasks,
        hardConflicts: after.hardConflicts - before.hardConflicts,
        pendingManual: after.pendingManual - before.pendingManual
      },
      publishable: blockers.length === 0,
      blockers
    };
  }
}
