import { nanoid } from "nanoid";
import type {
  Project,
  RuleDecisionDraft,
  RuleSuggestionBatch,
  RuleSuggestionSkippedItem,
  RuleSupplementSuggestion,
  SchedulingRun,
  Task
} from "@inspection/domain";
import { businessRuleByTechnicalId } from "./business-rules.js";

export type RuleSuggestionGenerationResult = {
  batch: RuleSuggestionBatch;
  drafts: RuleDecisionDraft[];
};

const suggestionId = (prefix: string) => `${prefix}_${nanoid(10)}`;

const unique = <T>(items: T[]) => [...new Set(items)];
const dataGapRuleIds = new Set(["P5"]);

const isManualTask = (task: Task) => task.status === "manual_needed" || task.status === "unplaceable";

const missingItemsForTask = (task: Task) => {
  const missing = [];
  if (!task.assigneeId) missing.push("负责人");
  if (!task.scheduledDate) missing.push("开始日期");
  if (task.status === "unplaceable") missing.push("可用完整工作周");
  return missing.length ? missing : ["人工确认原因"];
};

const templateForRule = (technicalRuleId: string): RuleSuggestionSkippedItem => {
  const rule = businessRuleByTechnicalId(technicalRuleId);
  return {
    technicalRuleId,
    title: rule?.businessTitle ?? technicalRuleId,
    reason: "当前规则尚未配置内置建议模板，需员工人工补充。"
  };
};

export const generateRuleSuggestions = ({
  run,
  projects,
  existingDrafts,
  now = new Date().toISOString()
}: {
  run: SchedulingRun;
  projects: Project[];
  existingDrafts: RuleDecisionDraft[];
  now?: string;
}): RuleSuggestionGenerationResult => {
  const batchId = suggestionId("rule_suggest");
  const draftsByRule = new Map(existingDrafts.map((draft) => [draft.technicalRuleId, draft]));
  const blockedLogs = run.decisionLogs.filter(
    (log) => log.step === "frequency" && log.result === "block" && Boolean(log.ruleHit?.startsWith("P")) && !dataGapRuleIds.has(log.ruleHit!)
  );
  const blockedRuleIds = unique(blockedLogs.map((log) => log.ruleHit!).filter(Boolean));
  const ruleSuggestions: RuleSupplementSuggestion[] = [];
  const skippedItems: RuleSuggestionSkippedItem[] = [];
  const drafts: RuleDecisionDraft[] = [];

  for (const technicalRuleId of blockedRuleIds) {
    const rule = businessRuleByTechnicalId(technicalRuleId);
    const currentDraft = draftsByRule.get(technicalRuleId);
    if (currentDraft?.status === "submitted") {
      skippedItems.push({ technicalRuleId, title: rule?.businessTitle ?? technicalRuleId, reason: "该口径已提交，不覆盖已发布草稿。" });
      continue;
    }
    if (currentDraft && currentDraft.suggestionMeta?.reviewStatus !== "needs_review") {
      skippedItems.push({ technicalRuleId, title: rule?.businessTitle ?? technicalRuleId, reason: "员工已编辑或采纳该草稿，不覆盖人工处理结果。" });
      continue;
    }
    if (currentDraft && !currentDraft.suggestionMeta) {
      skippedItems.push({ technicalRuleId, title: rule?.businessTitle ?? technicalRuleId, reason: "已存在人工草稿，不覆盖员工手动输入。" });
      continue;
    }

    const template = templateForRule(technicalRuleId);
    skippedItems.push(template);
  }

  const manualSuggestions = run.tasks.filter(isManualTask).map((task) => ({
    taskId: task.id,
    projectId: task.projectId,
    projectName: task.projectName,
    checkType: task.checkType,
    missingItems: missingItemsForTask(task),
    recommendation: "保留当前建议负责人，由员工补充开始日期并填写发布前人工确认原因。",
    reason: task.status === "unplaceable" ? "当前未找到可用完整工作周，需员工确认可接受窗口。" : "规则允许形成草案，但正式发布前需人工确认任务安排。"
  }));

  return {
    batch: {
      id: batchId,
      runId: run.id,
      createdAt: now,
      summary: {
        generatedDrafts: ruleSuggestions.length,
        manualSuggestions: manualSuggestions.length,
        skipped: skippedItems.length
      },
      ruleSuggestions,
      manualSuggestions,
      skippedItems
    },
    drafts
  };
};
