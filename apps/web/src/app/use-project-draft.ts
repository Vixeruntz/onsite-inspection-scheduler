import { useEffect, useRef, useState } from "react";
import type { Project } from "@inspection/domain";
import {
  coreProjectFieldSections,
  getProjectFieldRequirements,
  projectSavePayload,
  projectSchedulingReadiness,
  validateProjectDraft,
  type ProjectFieldRequirement,
  type ProjectFieldSection,
  type ProjectPostSaveNextAction,
  type ProjectSaveState,
  type ProjectSchedulingReadiness
} from "./project-fields.js";

/**
 * 项目字段草稿的状态机。
 *
 * 此前整体埋在 1,400+ 行的 ProjectInputView 内部，其中
 * saveAndAdvance（保存后前进到下一个待补字段）正是补录队列的核心机制——
 * 不抽出来，新视图只能复制一份，就会出现两套字段编辑逻辑。
 *
 * 路由回写与标签同步是视图相关的，通过回调注入而不是写死在这里，
 * 这样同一个状态机既能驱动现有抽屉，也能驱动按字段分组的补录队列。
 */

export type ProjectDraftCloseOptions = { force?: boolean };

export type UseProjectDraftOptions = {
  request: <T = unknown>(path: string, options?: RequestInit) => Promise<T>;
  /** 标签由标签库按规则同步，依赖视图持有的 tagLibrary。 */
  syncTags: (project: Project) => Project;
  /** 当前路由上的字段参数，用于抑制「自己刚改完路由又被路由效果重新打开」。 */
  routeField?: string | null;
  /** 打开后回写路由。 */
  onOpened?: (projectId: string, requirementKey: string | null) => void;
  /** 关闭后回写路由。 */
  onClosed?: () => void;
  /** 保存成功后由视图给出提示。 */
  onSaved?: (saved: Project) => void;
  /** 丢弃未保存修改前的确认，可注入以便测试。 */
  confirmDiscard?: (message: string) => boolean;
  /** 把接口错误转成可读文案。 */
  toReadableError?: (message: string) => string;
};

/**
 * 保存成功后应该进入什么状态——补录队列与抽屉共用同一套判定。
 * 抽成纯函数以便直接测试：React 状态编排部分由浏览器与主链路 E2E 覆盖。
 */
export const nextPostSaveState = (saved: Project) => {
  const readiness = projectSchedulingReadiness(saved);
  const nextRequirement = readiness.fieldRequirements[0] ?? null;
  if (nextRequirement) {
    return {
      nextAction: "continue_fields" as ProjectPostSaveNextAction,
      nextRequirement,
      message: `已保存。仍需补充：${readiness.missingFields.join("、")}`
    };
  }
  return {
    nextAction: "freeze_projects" as ProjectPostSaveNextAction,
    nextRequirement: null,
    message: "项目字段已完整，下一步请重新冻结项目池。"
  };
};

const routeKey = (projectId?: string | null, field?: string | null) => `${projectId ?? ""}:${field ?? ""}`;

const defaultConfirm = (message: string) => (typeof window === "undefined" ? true : window.confirm(message));

export const useProjectDraft = (options: UseProjectDraftOptions) => {
  const {
    request,
    syncTags,
    routeField = null,
    onOpened,
    onClosed,
    onSaved,
    confirmDiscard = defaultConfirm,
    toReadableError = (message: string) => message
  } = options;

  const [draft, setDraft] = useState<Project | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [activeRequirementKey, setActiveRequirementKey] = useState<string | null>(null);
  const [revealToken, setRevealToken] = useState(0);
  const [validationMessage, setValidationMessage] = useState("");
  const [saveState, setSaveState] = useState<ProjectSaveState>("idle");
  const [postSaveNextAction, setPostSaveNextAction] = useState<ProjectPostSaveNextAction>("none");
  const [openSections, setOpenSections] = useState<ProjectFieldSection[]>(coreProjectFieldSections);

  /** 打开时的字段基线，用于判断是否有未保存修改。 */
  const pristineRef = useRef<string | null>(null);
  const fieldRefs = useRef<Record<string, HTMLElement | null>>({});
  const suppressedRouteRef = useRef<string | null>(null);

  const readiness: ProjectSchedulingReadiness | null = draft ? projectSchedulingReadiness(draft) : null;
  const activeRequirement =
    readiness?.fieldRequirements.find((item) => item.key === activeRequirementKey) ??
    readiness?.fieldRequirements[0] ??
    null;

  const isDirty = () =>
    Boolean(draft) && pristineRef.current !== null && JSON.stringify(projectSavePayload(draft!)) !== pristineRef.current;

  const open = (project: Project, requirementKey?: string | null) => {
    suppressedRouteRef.current = null;
    const requirements = getProjectFieldRequirements(project);
    const target = requirementKey
      ? requirements.find((item) => item.key === requirementKey || item.fieldNames.includes(requirementKey)) ?? null
      : requirements[0] ?? null;
    setDraft(project);
    pristineRef.current = JSON.stringify(projectSavePayload(project));
    setIsOpen(true);
    setActiveRequirementKey(target?.key ?? null);
    setOpenSections(coreProjectFieldSections);
    if (requirementKey && target) setRevealToken((current) => current + 1);
    setValidationMessage("");
    setSaveState("idle");
    setPostSaveNextAction("none");
    onOpened?.(project.id, requirementKey ?? null);
  };

  const close = (closeOptions?: ProjectDraftCloseOptions) => {
    // 此前 Esc / 点遮罩会直接关闭，已输入但未保存的内容静默丢失。
    if (!closeOptions?.force && isDirty() && !confirmDiscard("有未保存的修改，关闭后将丢失。确定要关闭吗？")) {
      return;
    }
    pristineRef.current = null;
    suppressedRouteRef.current = routeKey(draft?.id, routeField);
    setIsOpen(false);
    setDraft(null);
    setValidationMessage("");
    setSaveState("idle");
    setPostSaveNextAction("none");
    onClosed?.();
  };

  const updateDraft = (patch: Partial<Project>) => {
    setDraft((current) => (current ? syncTags({ ...current, ...patch }) : current));
  };

  const setFieldRef = (fieldName: string) => (node: HTMLElement | null) => {
    fieldRefs.current[fieldName] = node;
  };

  const toggleSection = (section: ProjectFieldSection, shouldOpen: boolean) => {
    setOpenSections((current) =>
      shouldOpen ? [...new Set([...current, section])] : current.filter((item) => item !== section)
    );
  };

  const isSectionOpen = (section: ProjectFieldSection) => openSections.includes(section);

  const focusRequirement = (requirement: ProjectFieldRequirement) => {
    setActiveRequirementKey(requirement.key);
    setOpenSections((current) => [...new Set([...current, requirement.section])]);
    setRevealToken((current) => current + 1);
  };

  const persist = async (): Promise<Project | null> => {
    if (!draft) return null;
    const validationError = validateProjectDraft(draft);
    if (validationError) {
      setSaveState("error");
      setPostSaveNextAction("none");
      setValidationMessage(validationError);
      return null;
    }
    setSaveState("saving");
    setPostSaveNextAction("none");
    setValidationMessage("正在保存并重新校验项目字段...");
    try {
      const saved = await request<Project>(`/projects/${draft.id}`, {
        method: "PATCH",
        body: JSON.stringify(projectSavePayload(draft))
      });
      suppressedRouteRef.current = routeKey(saved.id, routeField ?? activeRequirementKey);
      setSaveState("success");
      return saved;
    } catch (error) {
      setSaveState("error");
      setPostSaveNextAction("none");
      setValidationMessage(error instanceof Error ? toReadableError(error.message) : "保存失败，请稍后重试。");
      return null;
    }
  };

  /** 保存并关闭。 */
  const save = async () => {
    if (!draft) return null;
    const saved = await persist();
    if (!saved) return null;
    onSaved?.(saved);
    close({ force: true });
    return saved;
  };

  /** 保存并停留，自动前进到下一个待补字段——补录队列复用的正是这条。 */
  const saveAndAdvance = async () => {
    if (!draft) return null;
    const saved = await persist();
    if (!saved) return null;
    const { nextAction, nextRequirement, message } = nextPostSaveState(saved);
    setDraft(saved);
    pristineRef.current = JSON.stringify(projectSavePayload(saved));
    setActiveRequirementKey(nextRequirement?.key ?? null);
    setPostSaveNextAction(nextAction);
    setValidationMessage(message);
    if (nextRequirement) {
      setOpenSections((current) => [...new Set([...coreProjectFieldSections, ...current, nextRequirement.section])]);
      setRevealToken((current) => current + 1);
    } else {
      setOpenSections(coreProjectFieldSections);
    }
    return saved;
  };

  /** 路由效果自己刚触发过的打开/关闭不应再被重复响应。 */
  const isRouteSuppressed = (projectId?: string | null, field?: string | null) =>
    suppressedRouteRef.current === routeKey(projectId, field);

  // 待补字段定位后滚动并聚焦。
  useEffect(() => {
    if (!draft || !activeRequirement || !revealToken) return;
    const targetField = activeRequirement.fieldNames[0];
    if (!targetField) return;
    const timer = window.setTimeout(() => {
      const target = fieldRefs.current[targetField];
      target?.scrollIntoView({ block: "center", behavior: "smooth" });
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLSelectElement ||
        target instanceof HTMLTextAreaElement
      ) {
        target.focus();
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [revealToken, draft?.id, activeRequirement?.key]);

  return {
    draft,
    isOpen,
    readiness,
    activeRequirement,
    activeRequirementKey,
    activeSection: activeRequirement?.section ?? null,
    revealToken,
    validationMessage,
    saveState,
    postSaveNextAction,
    openSections,
    isDirty,
    isSectionOpen,
    isFieldHighlighted: (fieldName: string) => activeRequirement?.fieldNames.includes(fieldName) ?? false,
    requirementForSection: (section: ProjectFieldSection) =>
      activeRequirement?.section === section ? activeRequirement : null,
    open,
    close,
    updateDraft,
    setDraft,
    setFieldRef,
    toggleSection,
    focusRequirement,
    save,
    saveAndAdvance,
    isRouteSuppressed,
    setValidationMessage,
    // 冻结项目池等外部动作需要把结果回显到抽屉里。
    setSaveState,
    setPostSaveNextAction
  };
};

export type ProjectDraftController = ReturnType<typeof useProjectDraft>;
