import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import type { ComposerHandle } from '@willow/chat/composer/Composer';
import { useStore } from '@nanostores/react';
import { useAuth } from '@willow/auth/AuthContext';
import { useLocalFS } from '@willow/storage/local-fs/LocalFSContext';
import { useUserDataContext } from '@willow/auth/UserDataContext';
import { MaterialSymbol } from '@willow/ui/MaterialSymbol';
import {
  isAbortError,
  streamChat,
  type ChatMessage as AiChatMessage,
} from '@willow/ai/chat';
import { getThinkingEffortLabel, isNonThinkingEffort } from '@willow/ai/models/efforts';
import { apiKeysForBinding, resolveProviderBinding } from '@willow/ai/providers/profiles';
import type { ProviderId } from '@willow/ai/providers/endpoints';
import { getWorkspaceTheme } from '@willow/core/workspace-theme';
import { useThemeMode } from '@willow/core/theme-mode';
import { isDesktopApp } from '@willow/core/desktop-bridge';
import {
  registerBackgroundJobKind,
  startBackgroundJob,
  type BackgroundJobHandle,
} from '@willow/core/background-jobs';
import { useCompactViewport } from '@willow/chat/use-compact-viewport';
import {
  createSparkTaskAttachments,
  deleteSparkAttachmentPayloads,
  resolveSparkTaskAttachments,
  validateSparkAttachmentFiles,
} from './attachment-storage';
import {
  appendSparkTaskTurn,
  createSparkCustomApp,
  createSparkSchedule,
  createSparkSkill,
  createSparkTask,
  deleteSparkCustomApp,
  deleteSparkSchedule,
  deleteSparkSkill,
  deleteSparkTask,
  goToAllSparkTasks,
  goToSparkApps,
  getActiveSparkStorageScope,
  sparkUltraEngaged,
  getSparkTaskById,
  goToSparkHome,
  goToSparkScheduleEditor,
  goToSparkSchedules,
  goToSparkSkillEditor,
  goToSparkSkills,
  goToSparkTask,
  hydrateSparkState,
  isSparkStateHydratedForScope,
  isSparkScheduleRunClaimCurrent,
  loadSparkCustomiseCollection,
  loadSparkTaskBody,
  ensureSparkTaskBodyLoaded,
  renameSparkTask,
  replaceSparkLocation,
  restoreSparkLocation,
  setSparkAppConnection,
  setSparkCustomAppConnected,
  setSparkSkillEnabled,
  setSparkTaskReaction,
  setSparkTaskTurnReaction,
  SPARK_HISTORY_STATE_KEY,
  sparkRunJobId,
  sparkState,
  sparkHydrationScope,
  toggleSparkTaskPinned,
  updateSparkSchedule,
  updateSparkSkill,
  createSparkQuestionSink,
  updateSparkTask,
  updateSparkTaskResponseTransient,
  updateSparkTaskActivityTransient,
  updateSparkTaskTurn,
  updateSparkTaskTurnResponseTransient,
  updateSparkTaskTurnActivityTransient,
  type SparkTaskAttachment,
} from './spark-store';
import type {
  SparkReaction,
  SparkActivityPhase,
  SparkBrowserRequest,
  SparkSchedule,
  SparkSkill,
  SparkTask,
  SparkTaskTurn,
  SparkActivityEntry,
  SparkGeneratedFile,
  SparkLocation,
  SparkPlanStep,
  SparkSubAgent,
} from './spark-types';
import { runSparkHarnessTurn } from './harness/spark-harness';
import { sparkNativeRuntimeFor } from './spark-native';
import { withCommandRowStatus, type SparkToolEntry } from './spark-command-rows';
import { claimSparkTaskProject, fileSparkTaskInFolder } from './spark-projects';
import { useSparkFolderChip } from './SparkNativeBar';
import type { SparkComputerCapability } from './harness/spark-tools';
import { levelToEffort, resolveEffort } from './harness/overlay/effort';
import type { HarnessEvent, SubAgent, ToolCall } from './harness/runtime/protocol';
import { SparkAllTasks } from './SparkAllTasks';
import { SparkComposer } from './SparkComposer';
import { SparkDotsPage } from './SparkDotsPage';
import { registerSparkTaskHost } from './spark-task-host';
import { getNextScheduleRunAt } from './spark-schedule-time';
import { formatScheduleWhen } from '@willow/core/spark-library';
import { requestSeededChat } from '@willow/core/shell-request';
import type { SparkLibraryCapability } from './harness/spark-tools';
import type { SparkCreatedItem } from './spark-types';
import { requestSparkTaskListCollapsed } from './spark-task-layout';
import {
  SCHEDULE_SEED_PROMPT,
  SCHEDULE_SEED_REPLY,
  SCHEDULE_SEED_TITLE,
  SEEDED_REPLY_DELAY_MS,
  SEEDED_REPLY_REVEAL_MS,
  SKILL_SEED_PROMPT,
  SKILL_SEED_REPLY,
} from './spark-create-with';
import { startDotsRuntime } from './dots/harness/dot-runtime';

/* Pages carries Codex's Pages UI; it loads the first time it opens. */
const SparkPagesPage = React.lazy(() => import('./SparkPagesPage'));
/* The desktop pet's page, which only the desktop app has. */
const PetsPage = React.lazy(() => import('./pets/PetsPage'));
import { petCreationTools } from './pets/pet-image-tool';
import { sparkAccentVars } from './spark-accent';
import { computerTimelineTool, createdTimelineTool, questionTimelineTool } from './SparkTaskDetail';
import { findBrowserRequest, isAwaitingBrowserPermission, pendingBrowserRequest } from './remote-browser/browser-requests';
import { disposeRemoteBrowserSession, onRemoteBrowserPage } from './remote-browser/remote-browser-store';
import { deleteRemoteBrowserShots } from './remote-browser/remote-browser-shots';
import { SPARK_TASKS_FOLDER, attachSparkDisk, sparkDisk } from './spark-disk';
import { forgetSparkTaskFiles, mirrorSparkTaskAttachments } from './spark-task-files';
import { runRemoteBrowserTask } from './remote-browser/run-remote-browser';
import { sparkConnectorTools, sparkMcpTools, timelineRowForCall } from './spark-connectors';
import { recommendedSkillByTitle } from './spark-recommended-skills';
import { SparkHome } from './SparkHome';
import {
  SPARK_SCHEDULE_WEEKDAYS,
  SparkScheduleEditor,
  type SparkScheduleDraft,
  type SparkScheduleWeekday,
} from './SparkScheduleEditor';
import { SparkSkillEditor, type SparkSkillDraft } from './SparkSkillEditor';
import { SparkTaskDetail } from './SparkTaskDetail';
import { ConnectedAppsPage, SchedulesPage, SkillsPage } from './SparkCustomisePages';
import './SparkWorkspace.css';

interface SparkWorkspaceProps {
  onOpenChat?: () => void;
  backgroundOnly?: boolean;
  modelConfig?: any;
  selectedModelId?: string;
  /** The composer's model pill selects the model tasks run on, so it writes back here. */
  setSelectedModelId?: (id: string) => void;
}

const getExecutionModelLabel = (
  selected: any,
  provider: string,
  model: string,
  thinkingLevel: number,
): string => {
  const configuredName = typeof selected?.name === 'string' ? selected.name.trim() : '';
  const fallbackName = model
    .replace(/^gemini[-_]?/i, 'Gemini ')
    .replace(/[-_]+/g, ' ')
    .replace(/\bflash lite\b/i, 'Flash-Lite')
    .replace(/\bpro\b/i, 'Pro')
    .replace(/\b(\w)/g, (match: string) => match.toUpperCase())
    .trim();
  const rawBase = configuredName || (provider === 'gemini' ? fallbackName : `${provider} ${fallbackName}`);
  const base = provider === 'gemini' ? rawBase.replace(/^Gemini\s+/i, '') : rawBase;
  // No-thinking selections add nothing to the label — see use-composer-models.
  const effortRecord = { ...(selected || { provider, modelId: model, name: base }), thinkingLevel };
  const effort = isNonThinkingEffort(effortRecord) ? '' : getThinkingEffortLabel(effortRecord);
  return effort ? `${base} ${effort}` : base;
};

const formatScheduledDate = (value: string): string => {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  return date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
};

/**
 * Spark's agent saving a schedule or a skill (`create_schedule`, `create_skill`), the way the
 * Schedules and Skills pages would. A schedule belongs to the task that made it, as Gemini's
 * does — that task's row carries the schedule's clock. `onCreated` puts the item's card and
 * its timeline row ("Created weekly science fact schedule") on the run's turn.
 */
const createLibraryCapability = (
  taskId: string,
  onCreated: (item: SparkCreatedItem, row: string) => void,
): SparkLibraryCapability => ({
  createSchedule(input, label) {
    const schedule = createSparkSchedule({ ...input, enabled: true, taskId, nextRunAt: getNextScheduleRunAt(input) });
    if (!schedule) return null;
    onCreated({
      kind: 'schedule',
      id: `created-${schedule.id}`,
      recordId: schedule.id,
      title: schedule.title,
      frequency: schedule.frequency === 'Weekly' ? 'Weekly' : 'Daily',
      weekdays: [...schedule.weekdays],
      time: schedule.time,
      instructions: schedule.instructions,
      createdAt: schedule.createdAt,
    }, label || 'Created a schedule');
    return { title: schedule.title, when: formatScheduleWhen(schedule) };
  },
  createSkill(input, label) {
    const skill = createSparkSkill({ ...input, source: 'gemini', enabled: true });
    if (!skill) return null;
    onCreated({
      kind: 'skill',
      id: `created-${skill.id}`,
      recordId: skill.id,
      name: skill.name,
      description: skill.description,
      instructions: skill.instructions,
      createdAt: skill.createdAt,
    }, label || 'Created a skill');
    return { name: skill.name };
  },
});

const appendDisplayableThinkingSteps = (steps: string[], thought: string): string[] => {
  const startsNewStep = /^\s*\n{2,}/.test(thought);
  const incoming = thought
    .split(/\n{2,}/)
    .map((step) => step.replace(/\s+/g, ' ').trim().slice(0, 600))
    .filter(Boolean);
  if (!incoming.length) return steps;
  const next = [...steps];
  incoming.forEach((step, index) => {
    const shouldStartNew = startsNewStep || index > 0 || next.length === 0;
    if (shouldStartNew) {
      if (next[next.length - 1] !== step) next.push(step);
      return;
    }
    const lastIndex = next.length - 1;
    const previous = next[lastIndex];
    if (step === previous || previous.endsWith(step)) return;
    if (step.startsWith(previous)) {
      next[lastIndex] = step;
      return;
    }
    const separator = /^[,.;:!?)}\]]/.test(step) ? '' : ' ';
    next[lastIndex] = `${previous}${separator}${step}`.slice(0, 600);
  });
  return next.slice(-12);
};

const appendSparkNarration = (entries: SparkActivityEntry[], text: string): SparkActivityEntry[] => {
  const next = [...entries];
  text
    .split(/\r?\n+/)
    .map((part) => part
      .replace(/\[([^\]]+)]\([^)]*\)/g, '$1')
      .replace(/\*\*|__|`+/g, '')
      .replace(/^\s{0,3}#{1,6}\s+/, '')
      .replace(/^\s*(?:[-+*]|\d+[.)])\s+/, '')
      .replace(/\s+/g, ' ')
      .trim())
    .filter(Boolean)
    .forEach((part) => {
      const last = next.at(-1);
      if (last?.kind === 'narration' && last.text === part) return;
      next.push({ id: `spark-activity-${Date.now()}-${next.length}`, kind: 'narration', text: part });
    });
  return next;
};

/**
 * A stored skill, as the harness needs it.
 *
 * `description` is the field that matters and it used to be dropped here: both
 * call sites passed `{ name, instructions }`, so the prompt's skill catalog
 * listed bare names and the model had no basis for picking one. `SparkSkill`
 * has carried a description all along — the skill importer even parses it out
 * of `SKILL.md` frontmatter — it just never reached the model.
 *
 * Declared once rather than inlined twice, because it was the two copies
 * drifting from the type that hid the omission in the first place.
 */
const toHarnessSkill = (skill: SparkSkill): {
  name: string;
  description?: string;
  instructions: string;
} => ({
  name: skill.name,
  description: skill.description,
  instructions: skill.instructions,
});

const normalizeRuntimeToolName = (name: string): string => {
  const raw = name.trim();
  if (raw.toLowerCase().startsWith('skill:')) return `skill:${raw.slice(6).trim()}`;
  if (raw.toLowerCase().startsWith('mcp:')) return `mcp:${raw.slice(4).trim()}`;
  const normalized = raw.toLowerCase();
  if (!normalized) return '';
  if (normalized === 'search' || normalized === 'search_files') return 'search';
  if (normalized === 'web_search' || normalized === 'google_search' || normalized === 'grounding') return 'web_search';
  if (normalized === 'code_execution') return 'code_execution';
  if (normalized === 'computer' || normalized.includes('browser')) return 'computer';
  if (normalized.includes('gmail') || normalized.includes('email')) return 'app:gmail';
  if (normalized.includes('calendar')) return 'app:google-calendar';
  if (normalized.includes('drive')) return 'app:google-drive';
  if (normalized.includes('docs')) return 'app:google-docs';
  if (normalized.includes('keep')) return 'app:google-keep';
  if (normalized.includes('google chat')) return 'app:google-chat';
  if (normalized.includes('youtube')) return 'app:youtube';
  if (normalized.includes('spotify')) return 'app:spotify';
  if (normalized.includes('github')) return 'app:github';
  if (normalized.includes('contact')) return 'app:contacts';
  if (normalized.includes('opentable')) return 'app:opentable';
  if (normalized.includes('task')) return 'app:google-tasks';
  if (normalized.includes('code') || normalized.includes('execute')) return 'code_execution';
  if (normalized.startsWith('app:')) return normalized;
  if (normalized.includes('image')) return 'images';
  if (normalized.includes('research')) return 'research';
  return normalized;
};

const subagentStatus = (status: SubAgent['status']): SparkSubAgent['status'] => status;

const subagentCallLabel = (call: ToolCall): string => {
  if ('path' in call && typeof call.path === 'string') return call.path;
  if ('query' in call && typeof call.query === 'string') return call.query;
  if ('objective' in call && typeof call.objective === 'string') return call.objective;
  if ('action' in call && typeof call.action === 'string') return call.action;
  if ('command' in call && typeof call.command === 'string') return call.command;
  return call.kind.replaceAll('_', ' ');
};

/** A skill, app or MCP call is keyed by its timeline row, so a sub-agent's reads the same as the main agent's. */
const toSparkSubagentCall = (call: ToolCall): SparkSubAgent['calls'][number] => {
  const row = timelineRowForCall(call);
  return {
    id: call.id,
    kind: row?.tool ?? call.kind,
    status: subagentStatus(call.status),
    label: row?.label ?? subagentCallLabel(call),
  };
};

const toSparkSubagent = (agent: SubAgent): SparkSubAgent => ({
  id: agent.id,
  name: agent.name,
  kind: agent.kind,
  objective: agent.objective,
  status: subagentStatus(agent.status),
  startedAt: agent.startedAt,
  endedAt: agent.endedAt,
  progress: agent.progress,
  calls: agent.calls.map(toSparkSubagentCall),
  timeline: agent.timeline.map((entry) => ({ ...entry })),
  activity: agent.activity,
  result: agent.result,
  model: agent.model,
  tokensUsed: agent.tokensUsed,
});

const patchSparkSubagents = (
  current: readonly SparkSubAgent[],
  incoming: readonly SubAgent[],
): SparkSubAgent[] => {
  const next = new Map(current.map((agent) => [agent.id, agent]));
  incoming.forEach((agent) => next.set(agent.id, toSparkSubagent(agent)));
  return [...next.values()];
};

const updateSparkSubagent = (
  current: readonly SparkSubAgent[],
  id: string,
  patch: Partial<SubAgent>,
): SparkSubAgent[] => {
  const existing = current.find((agent) => agent.id === id);
  if (!existing) return current.slice();
  const updated: SparkSubAgent = {
    ...existing,
    ...patch,
    status: patch.status ? subagentStatus(patch.status) : existing.status,
    calls: patch.calls ? patch.calls.map(toSparkSubagentCall) : existing.calls,
    timeline: patch.timeline ? patch.timeline.map((entry) => ({ ...entry })) : existing.timeline,
  };
  return current.map((agent) => agent.id === id ? updated : agent);
};

const cancelRunningSubagents = (current: readonly SparkSubAgent[]): SparkSubAgent[] => {
  const endedAt = Date.now();
  return current.map((agent) => agent.status === 'running' || agent.status === 'queued'
    ? { ...agent, status: 'cancelled', endedAt, activity: undefined }
    : agent);
};

const getTaskAttachmentIds = (task: SparkTask): string[] => [
  ...(task.attachments ?? []).map((attachment) => attachment.id),
  ...task.turns.flatMap((turn) => (turn.attachments ?? []).map((attachment) => attachment.id)),
];

const sparkRunControllers = new Map<string, AbortController>();

/*
 * Each run is also a background job, so closing this tab mid-run hands it to
 * another open Willow tab, which runs it again from the start (see
 * `@willow/core/background-jobs`). `turnId` says whether that is the task or one
 * of its follow-ups.
 */
export const SPARK_RUN_JOB = 'spark-run';
interface SparkRunJob { taskId: string; turnId?: string }
const sparkRunJobs = new Map<string, BackgroundJobHandle<SparkRunJob>>();

const beginSparkRun = (scopeId: string, taskId: string, turnId?: string) => {
  const key = `${scopeId}:${taskId}`;
  sparkRunControllers.get(key)?.abort();
  const controller = new AbortController();
  sparkRunControllers.set(key, controller);
  sparkRunJobs.set(key, startBackgroundJob<SparkRunJob>({
    id: sparkRunJobId(scopeId, taskId),
    kind: SPARK_RUN_JOB,
    scopeId,
    payload: turnId ? { taskId, turnId } : { taskId },
  }));
  return { controller, key };
};

const finishSparkRun = (key: string, controller: AbortController) => {
  if (sparkRunControllers.get(key) !== controller) return;
  sparkRunControllers.delete(key);
  sparkRunJobs.get(key)?.finish();
  sparkRunJobs.delete(key);
};

/* What loading a task saved mid-run shows (`normalizeTask`), for a run no tab picked up in time. */
const settleInterruptedSparkRun = ({ taskId, turnId }: SparkRunJob) => {
  const task = sparkState.get().tasks.find((candidate) => candidate.id === taskId);
  if (!task || (task.status !== 'running' && task.status !== 'queued')) return;
  const turn = turnId ? task.turns.find((candidate) => candidate.id === turnId) : undefined;
  if (turn) {
    updateSparkTaskTurn(taskId, turn.id, {
      response: turn.response || 'This follow-up was interrupted when Willow closed. Retry it to continue.',
      activityPhase: undefined,
    });
  }
  updateSparkTask(taskId, {
    status: 'failed',
    description: 'Run interrupted',
    progressLabel: 'Interrupted',
    activityPhase: undefined,
    ...(!turn && !task.response ? { response: 'This task was interrupted when Willow closed. Retry it to continue.' } : {}),
  });
};

const updateLinkedScheduleRunStatus = (
  taskId: string,
  lastRunLabel: string,
  finished = false,
) => {
  const linkedSchedule = sparkState.get().schedules.find((schedule) => schedule.taskId === taskId);
  if (!linkedSchedule) return;
  updateSparkSchedule(linkedSchedule.id, {
    lastRunLabel,
    ...(finished ? { lastRunAt: new Date().toISOString() } : {}),
  });
};

/** A page kept mounted while another is on show: laid out, never painted or hit, as the studio's kept tabs are. */
const KEPT_PAGE_STYLE: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  opacity: 0,
  visibility: 'hidden',
  pointerEvents: 'none',
  zIndex: -1,
  overflow: 'hidden',
};
const SHOWN_PAGE_STYLE: React.CSSProperties = { display: 'contents' };

export const SparkWorkspace: React.FC<SparkWorkspaceProps> = ({
  onOpenChat,
  backgroundOnly = false,
  modelConfig,
  selectedModelId = '',
  setSelectedModelId,
}) => {
  const isUltra = useStore(sparkUltraEngaged);
  const { user, workspaceColor } = useAuth();
  const { isLight } = useThemeMode();
  const {
    chatScopeId,
    generateChatTitle,
    generateChatDescription,
    isLocalFolderConnected,
    isLocalFolderAuthorized,
    writeLocalFSConversationFiles,
    readLocalFSConversationFile,
    deleteLocalFSConversationFolder,
  } = useLocalFS();
  const { apiKeys } = useUserDataContext();
  const { connections, customApps, location: liveLocation, schedules, skills, tasks } = useStore(sparkState);
  /*
   * Bots is a tab of its own (the rail's Bots), beside the rest of Spark. Once opened its page stays
   * mounted, hidden while another Spark page is on show; and while it is on show, the rest of the
   * workspace keeps to the page Spark last showed, hidden. Going back to either finds it as it was.
   */
  const isDotsShown = liveLocation.page === 'dots';
  const lastSparkPageRef = useRef<SparkLocation | null>(null);
  if (!isDotsShown) lastSparkPageRef.current = liveLocation;
  const location = isDotsShown && lastSparkPageRef.current ? lastSparkPageRef.current : liveLocation;
  const dotsOpenedRef = useRef(false);
  const shownDotIdRef = useRef<string | undefined>(undefined);
  if (isDotsShown) {
    dotsOpenedRef.current = true;
    shownDotIdRef.current = liveLocation.dotId;
  }
  const isCompact = useCompactViewport();
  const hydratedScope = useStore(sparkHydrationScope);
  const scopeId = chatScopeId || user?.uid || 'guest';
  const [loadedCustomisePages, setLoadedCustomisePages] = useState<Record<'skills' | 'schedules', boolean>>({
    skills: false,
    schedules: false,
  });
  const loadedCustomiseScopeRef = useRef(scopeId);
  const [uploadedSkillDraft, setUploadedSkillDraft] = useState<SparkSkillDraft | null>(null);
  const [sparkInitialPrompt, setSparkInitialPrompt] = useState<string | null>(null);
  const [sharedComposerSubmitting, setSharedComposerSubmitting] = useState(false);
  const [sharedComposerError, setSharedComposerError] = useState('');
  const workspaceShellRef = useRef<HTMLDivElement>(null);
  const sharedComposerRef = useRef<ComposerHandle | null>(null);
  // In the desktop app, the folder the shared composer's new task will work in. Beside an
  // open task the composer is a narrow column, so the chip shows the folder by its glyph.
  const sharedFolderChip = useSparkFolderChip(location.page === 'task');
  const sharedComposerRouteRef = useRef('');
  /** True once the composer glow has played its reveal, so it plays only the once. */
  const glowRevealedRef = useRef(false);
  const [sharedComposerHost] = useState<HTMLDivElement | null>(() => {
    if (typeof document === 'undefined') return null;
    const host = document.createElement('div');
    host.className = 'spark-connected-composer';
    return host;
  });
  const [sharedGlowHost] = useState<HTMLDivElement | null>(() => {
    if (typeof document === 'undefined') return null;
    const host = document.createElement('div');
    host.className = 'spark-connected-glow';
    return host;
  });
  const customisePage = location.page === 'skills' || location.page === 'schedules'
    ? location.page
    : null;

  useEffect(() => {
    if (loadedCustomiseScopeRef.current === scopeId) return;
    loadedCustomiseScopeRef.current = scopeId;
    setLoadedCustomisePages({ skills: false, schedules: false });
  }, [scopeId]);

  useEffect(() => {
    if (!customisePage || loadedCustomisePages[customisePage] || hydratedScope !== scopeId) return;
    let cancelled = false;
    const minimumVisibleTime = new Promise<void>((resolve) => {
      window.setTimeout(resolve, 950);
    });
    const collectionRead = loadSparkCustomiseCollection(customisePage, scopeId);
    void Promise.all([collectionRead, minimumVisibleTime]).then(() => {
      if (cancelled) return;
      setLoadedCustomisePages((current) => ({ ...current, [customisePage]: true }));
    });
    return () => {
      cancelled = true;
    };
  }, [customisePage, hydratedScope, loadedCustomisePages, scopeId]);

  const isCustomiseLoading = customisePage !== null && !loadedCustomisePages[customisePage];
  const schedulerBusyRef = useRef(false);
  const orderedTasks = useMemo(() => [...tasks].sort((left, right) => {
    if (left.isPinned !== right.isPinned) return left.isPinned ? -1 : 1;
    return new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime();
  }), [tasks]);
  const task = location.page === 'task'
    ? tasks.find((candidate) => candidate.id === location.taskId)
    : undefined;
  const taskSchedule = task
    ? schedules.find((candidate) => candidate.taskId === task.id)
    : undefined;
  const schedule = location.page === 'schedule-editor' && location.scheduleId
    ? schedules.find((candidate) => candidate.id === location.scheduleId)
    : undefined;
  const skill = location.page === 'skill-editor' && location.skillId
    ? skills.find((candidate) => candidate.id === location.skillId)
    : undefined;
  const locationKey = location.page === 'task'
    ? `${location.page}:${location.taskId}`
    : location.page;
  sharedComposerRouteRef.current = locationKey;

  const attachSharedComposer = useCallback(() => {
    const shell = workspaceShellRef.current;
    if (!shell || !sharedComposerHost) return;
    const anchor = shell.querySelector<HTMLElement>('[data-spark-new-composer-anchor]');
    if (anchor && sharedComposerHost.parentElement !== anchor) anchor.appendChild(sharedComposerHost);
  }, [sharedComposerHost]);

  const workspaceTheme = getWorkspaceTheme(workspaceColor);
  const glowLight = workspaceTheme.id === 'blue'
    ? 'rgb(157, 210, 255)'
    : workspaceTheme.glowAccentLight;
  const resolvedGlow = isLight ? glowLight : workspaceTheme.glowAccent;

  const attachSharedGlow = useCallback(() => {
    const shell = workspaceShellRef.current;
    if (!shell || !sharedGlowHost) return;
    sharedGlowHost.style.setProperty('--spark-task-detail-accent', resolvedGlow);
    const anchor = shell.querySelector<HTMLElement>('[data-spark-glow-anchor]');
    if (!anchor || sharedGlowHost.parentElement === anchor) return;
    anchor.appendChild(sharedGlowHost);
    /*
     * Moving the node restarts its CSS animations, so every later re-parent has to
     * settle the reveal instead of replaying it. Anchors are recreated more often
     * than the route changes — opening a task swaps in a loading branch that has no
     * anchor, then mounts a new pane — which is what made the glow re-ignite on
     * each task switch. See `.spark-connected-glow.is-settled`.
     */
    if (glowRevealedRef.current) sharedGlowHost.classList.add('is-settled');
    else glowRevealedRef.current = true;
  }, [sharedGlowHost, resolvedGlow]);

  useEffect(() => {
    if (!sharedGlowHost) return;
    sharedGlowHost.style.setProperty('--spark-task-detail-accent', resolvedGlow);
  }, [sharedGlowHost, resolvedGlow]);

  useLayoutEffect(() => {
    attachSharedComposer();
    attachSharedGlow();
  }, [attachSharedComposer, attachSharedGlow, locationKey, task?.bodyLoaded]);

  useEffect(() => {
    if (!sparkInitialPrompt) return;
    sharedComposerRef.current?.setPrompt(sparkInitialPrompt);
    setSparkInitialPrompt(null);
  }, [sparkInitialPrompt]);
  const computerUseApiKey = useMemo(() => (
    (apiKeys as unknown as Record<string, string[] | undefined> | undefined)?.gemini
      ?.find((key) => key.trim())
      ?.trim()
  ), [apiKeys]);
  // Read at the moment a browser run starts, so the run callbacks need not be rebuilt for it.
  const computerUseApiKeyRef = useRef(computerUseApiKey);
  computerUseApiKeyRef.current = computerUseApiKey;

  /**
   * One run's remote browser, for the harness's `computer` tool.
   *
   * `turnId` is the turn the run writes to (`null` is the root task): a request
   * raised here is recorded on it, because that turn's answer is the card.
   */
  const createComputerCapability = useCallback((
    taskId: string,
    turnId: string | null,
    onRequested: () => void,
  ): SparkComputerCapability => ({
    isAllowed: () => sparkState.get().tasks.find((candidate) => candidate.id === taskId)?.browserPermission === 'allowed',
    requestPermission: (request) => {
      const browserRequest: SparkBrowserRequest = {
        id: `browser-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        title: request.title,
        task: request.task,
        url: request.url,
        status: 'pending',
        createdAt: new Date().toISOString(),
      };
      if (turnId) updateSparkTaskTurn(taskId, turnId, { browserRequest });
      else updateSparkTask(taskId, { browserRequest });
      onRequested();
    },
    run: (request, signal) => runRemoteBrowserTask({
      taskId,
      request,
      apiKey: computerUseApiKeyRef.current,
      signal,
    }),
  }), []);

  /*
   * Each task's files beside it in the user's folder (`spark-disk.ts`): its
   * attachments, and what its remote browser saw. Re-attached when the folder's
   * permission comes back, which writes anything saved while it was away.
   */
  const [sparkDiskReady, setSparkDiskReady] = useState(false);
  useEffect(() => {
    if (!isLocalFolderConnected || !isLocalFolderAuthorized) {
      attachSparkDisk(null);
      setSparkDiskReady(false);
      return undefined;
    }
    attachSparkDisk({
      write: (taskId, files) => writeLocalFSConversationFiles(SPARK_TASKS_FOLDER, taskId, files),
      read: (taskId, path) => readLocalFSConversationFile(SPARK_TASKS_FOLDER, taskId, path),
      remove: (taskId) => deleteLocalFSConversationFolder(SPARK_TASKS_FOLDER, taskId),
    });
    setSparkDiskReady(true);
    return () => attachSparkDisk(null);
  }, [isLocalFolderConnected, isLocalFolderAuthorized, writeLocalFSConversationFiles, readLocalFSConversationFile, deleteLocalFSConversationFolder]);

  useEffect(() => {
    if (sparkDiskReady) mirrorSparkTaskAttachments(tasks, getActiveSparkStorageScope());
  }, [tasks, sparkDiskReady]);

  /*
   * Remember where each task's browser was, so its pane can be reopened after a reload.
   * A page reopened after a reload reports the place already saved; saving it again
   * would redraw the whole workspace while the pane is still growing in.
   */
  useEffect(() => onRemoteBrowserPage((taskId, page) => {
    if (!page.url) return;
    const favicon = page.favicon || undefined;
    const saved = getSparkTaskById(taskId)?.remoteBrowser;
    if (saved?.url === page.url && saved.title === page.title && saved.favicon === favicon) return;
    updateSparkTask(taskId, { remoteBrowser: { url: page.url, title: page.title, favicon } });
  }), []);

  useEffect(() => {
    const scopeId = chatScopeId || user?.uid || 'guest';
    if (!isSparkStateHydratedForScope(scopeId)) hydrateSparkState(scopeId);
    try {
      const hydratedLocation = sparkState.get().location;
      window.history.replaceState(
        { ...(window.history.state ?? {}), [SPARK_HISTORY_STATE_KEY]: hydratedLocation },
        '',
        window.location.href,
      );
    } catch {
      // History state is optional in embedded previews.
    }
  }, [chatScopeId, user?.uid]);

  useEffect(() => {
    if (location.page !== 'task' || !task || task.bodyLoaded !== false) return;
    void loadSparkTaskBody(task.id);
  }, [location.page, task?.id, task?.bodyLoaded]);

  useEffect(() => {
    const restoreFromHistory = (event: PopStateEvent) => {
      restoreSparkLocation(event.state?.[SPARK_HISTORY_STATE_KEY]);
    };
    window.addEventListener('popstate', restoreFromHistory);
    return () => window.removeEventListener('popstate', restoreFromHistory);
  }, []);

  useEffect(() => {
    // Behind Bots the page is the one Spark last showed: replacing it would take the user off Bots.
    if (isDotsShown) return;
    if (location.page === 'task' && !task) replaceSparkLocation({ page: 'all-tasks' });
    if (location.page === 'schedule-editor' && location.scheduleId && !schedule) {
      replaceSparkLocation({ page: 'schedules' });
    }
    if (location.page === 'skill-editor' && location.skillId && !skill) {
      replaceSparkLocation({ page: 'skills' });
    }
  }, [isDotsShown, location, schedule, skill, task]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      document.querySelector<HTMLElement>('.spark-studio-scroll')?.scrollTo({
        top: 0,
        left: 0,
        behavior: 'auto',
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [locationKey]);

  const resolveExecutionModel = useCallback(() => {
    const availableModels = [
      ...(modelConfig?.gemini?.savedModels ?? []).map((model: any) => ({ ...model, provider: 'gemini' })),
      ...(modelConfig?.openai?.savedModels ?? []).map((model: any) => ({ ...model, provider: 'openai' })),
      ...(modelConfig?.anthropic?.savedModels ?? []).map((model: any) => ({ ...model, provider: 'anthropic' })),
      ...(modelConfig?.moonshot?.savedModels ?? []).map((model: any) => ({ ...model, provider: 'moonshot' })),
      ...(modelConfig?.spacexai?.savedModels ?? []).map((model: any) => ({ ...model, provider: 'spacexai' })),
      ...(modelConfig?.zhipuai?.savedModels ?? []).map((model: any) => ({ ...model, provider: 'zhipuai' })),
    ];
    const selectedBaseId = selectedModelId.split('::effort-')[0];
    const selected = availableModels.find((model) => model.id === selectedModelId || model.id === selectedBaseId) ?? availableModels[0];
    const provider = selected?.provider ?? 'gemini';
    const model = selected?.modelId ?? modelConfig?.[provider]?.model ?? 'gemini-3.8-flash';
    /* Endpoint, wire format and tool policy come from the live profile, never from
       the saved model — see `resolveProviderBinding`. */
    const binding = resolveProviderBinding(modelConfig, provider as ProviderId, selected);
    const bucketKeys = apiKeysForBinding(
      binding,
      provider as ProviderId,
      apiKeys as unknown as Record<string, string[] | undefined> | undefined,
    );
    const apiKey = bucketKeys[0];

    const selectedThinkingLevel = selectedModelId.includes('::effort-')
      ? Number(selectedModelId.split('::effort-')[1])
      : Number(selected?.thinkingLevel ?? modelConfig?.[provider]?.thinkingLevel ?? 0);
    const requestedEffort = isUltra ? 'ultra' : levelToEffort(selectedThinkingLevel);
    const effort = resolveEffort(requestedEffort, {
      providerId: provider,
      modelId: model,
      name: selected?.name,
      reasoningEfforts: selected?.reasoningEfforts,
      multiAgentVersion: selected?.multiAgentVersion,
      supportsMultiAgent: selected?.supportsMultiAgent,
    });
    return {
      provider,
      model,
      apiKey,
      apiKeyFallbacks: bucketKeys.slice(1),
      thinkingLevel: effort.level,
      reasoningEffort: effort.effective,
      effort,
      modelLabel: getExecutionModelLabel(
        selected,
        provider,
        model,
        effort.level,
      ),
      ...binding,
    };
  }, [apiKeys, isUltra, modelConfig, selectedModelId]);

  const getExecutionSettings = useCallback((prompt: string, tools: readonly string[]) => {
    const execution = resolveExecutionModel();
    const selectedTools = new Set(tools);
    const needsMoreThinking = selectedTools.has('thinking') || selectedTools.has('research');
    const thinkingLevel = needsMoreThinking
      ? Math.max(execution.thinkingLevel, selectedTools.has('research') ? 3 : 2)
      : execution.thinkingLevel;
    return {
      ...execution,
      thinkingLevel,
      modelLabel: getExecutionModelLabel(
        null,
        execution.provider,
        execution.model,
        thinkingLevel,
      ),
      // Spark is a general-purpose agent. Google Search is available to the
      // model by default and remains model-selected: offering the tool does
      // not force a search on every task.
      enableSearch: true,
      enableCodeExecution: selectedTools.has('canvas') || selectedTools.has('github'),
    };
  }, [resolveExecutionModel]);

  const executeTask = useCallback(async (
    taskId: string,
    prompt: string,
    history: AiChatMessage[] = [],
    tools: string[] = [],
    attachments: SparkTaskAttachment[] = [],
  ) => {
    const executionScope = getActiveSparkStorageScope();
    const execution = getExecutionSettings(prompt, tools);
    const { controller, key: runKey } = beginSparkRun(executionScope, taskId);
    const isCurrentRun = () => sparkRunControllers.get(runKey) === controller
      && getActiveSparkStorageScope() === executionScope
      && sparkState.get().tasks.some((candidate) => candidate.id === taskId);
    if (!execution.apiKey) {
      updateSparkTask(taskId, {
        status: 'failed',
        description: 'A model API key is required',
        progressLabel: 'Could not start',
        response: `Add an API key for ${execution.provider} in Settings > Models, then retry this task.`,
        activityPhase: undefined,
        modelLabel: execution.modelLabel,
        reaction: undefined,
      });
      updateLinkedScheduleRunStatus(taskId, 'Failed', true);
      finishSparkRun(runKey, controller);
      return;
    }

    updateSparkTask(taskId, {
      status: 'running',
      description: 'Working on your task',
      progressLabel: 'Thinking it through…',
      activityPhase: 'queued',
      response: '',
      modelLabel: execution.modelLabel,
      thinkingSteps: [],
      activityTitle: undefined,
      activityLog: [],
      subagents: [],
      usedTools: [],
      generatedFiles: [],
      createdItems: undefined,
      reaction: undefined,
      browserRequest: undefined,
      tools,
    });

    let response = '';
    let thinkingSteps: string[] = [];
    let activityTitle: string | undefined;
    let plan: SparkPlanStep[] = [];
    let activityLog: SparkActivityEntry[] = [];
    let subagents: SparkSubAgent[] = [];
    let usedTools: string[] = [];
    let generatedFiles: SparkGeneratedFile[] = [];
    let subagentMarkerAdded = false;
    let activityPhase: SparkActivityPhase | undefined = 'queued';
    let publishTimer: ReturnType<typeof setTimeout> | undefined;
    const publishResponse = () => {
      publishTimer = undefined;
      if (isCurrentRun()) updateSparkTaskResponseTransient(taskId, response);
    };
    const queueResponsePublish = () => {
      if (!publishTimer) publishTimer = setTimeout(publishResponse, 80);
    };
    const publishNarration = (text: string) => {
      activityLog = appendSparkNarration(activityLog, text);
      // A streamed answer chunk can temporarily clear the phase between
      // harness batches. Any later work narration means the agent is active
      // again, regardless of the previous phase value.
      if (activityPhase !== 'working' && activityPhase !== 'planning') activityPhase = 'thinking';
      if (isCurrentRun()) updateSparkTaskActivityTransient(taskId, activityLog);
      if (isCurrentRun()) updateSparkTask(taskId, { activityPhase, progressLabel: 'Thinking it through…' });
    };
    const publishUsedTool = (name: string, label?: string, command?: Pick<SparkToolEntry, 'callId' | 'status'>) => {
      const tool = normalizeRuntimeToolName(name);
      if (!tool) return;
      if (!usedTools.includes(tool)) usedTools = [...usedTools, tool];
      activityLog = [...activityLog, { id: `spark-activity-${Date.now()}-${activityLog.length}`, kind: 'tool', tool, ...(label ? { label } : {}), ...command }];
      activityPhase = 'working';
      if (isCurrentRun()) {
        updateSparkTaskActivityTransient(taskId, activityLog);
        updateSparkTask(taskId, { usedTools, activityPhase: 'working', progressLabel: 'Working on it…' });
      }
    };
    const publishCommandStatus = (callId: string, status: unknown) => {
      const next = withCommandRowStatus(activityLog, callId, status);
      if (!next) return;
      activityLog = next;
      if (isCurrentRun()) updateSparkTaskActivityTransient(taskId, activityLog);
    };
    /**
     * The `request_user_input` timeline row, appended then rewritten in place.
     *
     * Deliberately not routed through `publishUsedTool`: that also records the
     * name in `usedTools`, which drives the capability chips, and the encoded
     * question name is a timeline detail rather than a capability the user
     * picked. It also *replaces* rather than appends on the second call, so the
     * turn shows one row that changes from "Asking question" to "Asked 1
     * question" instead of two rows contradicting each other.
     */
    const publishQuestionRecord = (count: number, answered: boolean) => {
      const tool = questionTimelineTool(answered, count);
      const existing = activityLog.findIndex(
        (entry) => entry.kind === 'tool' && entry.tool.startsWith('request_user_input:'),
      );
      activityLog = existing === -1
        ? [...activityLog, { id: `spark-activity-${Date.now()}-${activityLog.length}`, kind: 'tool', tool }]
        : activityLog.map((entry, index) => (index === existing ? { ...entry, tool } : entry));
      if (isCurrentRun()) updateSparkTaskActivityTransient(taskId, activityLog);
    };
    const publishCapability = (name: string) => {
      const tool = normalizeRuntimeToolName(name);
      if (!tool) return;
      if (!usedTools.includes(tool)) usedTools = [...usedTools, tool];
      activityPhase = 'working';
      if (isCurrentRun()) updateSparkTask(taskId, { usedTools, activityPhase: 'working', progressLabel: 'Working on it…' });
    };
    /** The `computer` row: the step's own label beside the monitor glyph, as Gemini shows it. */
    const publishComputerRecord = (title: string) => {
      if (!usedTools.includes('computer')) usedTools = [...usedTools, 'computer'];
      activityLog = [...activityLog, { id: `spark-activity-${Date.now()}-${activityLog.length}`, kind: 'tool', tool: computerTimelineTool(title) }];
      activityPhase = 'thinking';
      if (isCurrentRun()) {
        updateSparkTaskActivityTransient(taskId, activityLog);
        updateSparkTask(taskId, { usedTools, activityPhase, progressLabel: 'Thinking it through…' });
      }
    };
    const publishPlan = (steps: SparkPlanStep[], announce: boolean) => {
      plan = steps.map((step) => ({ ...step }));
      if (!isCurrentRun()) return;
      updateSparkTask(taskId, announce
        ? { plan, activityPhase: 'planning', progressLabel: 'Planning…' }
        : { plan });
    };
    let browserRequested = false;
    const computer = createComputerCapability(taskId, null, () => {
      browserRequested = true;
    });
    let createdItems: SparkCreatedItem[] = [];
    const library = createLibraryCapability(taskId, (item, row) => {
      createdItems = [...createdItems, item];
      activityLog = [...activityLog, { id: `spark-activity-${Date.now()}-${activityLog.length}`, kind: 'tool', tool: createdTimelineTool(row) }];
      if (!isCurrentRun()) return;
      updateSparkTaskActivityTransient(taskId, activityLog);
      updateSparkTask(taskId, { createdItems });
    });

    try {
      const resolvedAttachments = await resolveSparkTaskAttachments(attachments, executionScope);
      if (attachments.length && resolvedAttachments.length !== attachments.length) {
        throw new Error('One or more attached files are no longer available. Reattach them and retry.');
      }
      const harnessResult = await runSparkHarnessTurn({
        prompt,
        history: [...history, { role: 'user', content: prompt, attachments: resolvedAttachments }],
        scope: executionScope,
        threadId: taskId,
        // In the desktop app, Codex's tools on this computer instead of the browser workspace.
        native: await sparkNativeRuntimeFor(taskId, controller.signal, publishCapability),
        goal: sparkState.get().tasks.find((candidate) => candidate.id === taskId)?.goal ?? null,
        onGoalChange: (goal) => {
          if (isCurrentRun()) updateSparkTask(taskId, { goal: goal ?? undefined });
        },
        /*
         * Plan mode's question tool. Without a sink the harness tells the model
         * the affordance is unwired and it proceeds on best judgement, which is
         * honest but means the user is never actually asked.
         */
        requestUserInput: createSparkQuestionSink(taskId),
        model: {
          provider: execution.provider,
          model: execution.model,
          apiKey: execution.apiKey,
          apiKeyFallbacks: execution.apiKeyFallbacks,
          thinkingLevel: execution.thinkingLevel,
          reasoningEffort: execution.reasoningEffort,
          includeThoughts: execution.thinkingLevel > 0,
          enableSearch: execution.enableSearch,
          enableCodeExecution: execution.enableCodeExecution,
          baseUrl: execution.baseUrl,
          apiFormat: execution.apiFormat,
          toolPolicy: execution.toolPolicy,
          profileId: execution.profileId,
          label: execution.modelLabel,
          effort: execution.effort,
        },
        capabilities: {
          skills: skills.filter((skill) => skill.enabled !== false).map(toHarnessSkill),
          // Only apps with something behind them: Willow's connectors and MCP servers.
          connectedApps: [],
          connectors: [...sparkConnectorTools(connections), ...petCreationTools(skills, modelConfig, apiKeys)],
          mcp: await sparkMcpTools(),
          selectedCapabilities: tools,
          computer,
          library,
          onCapability: publishCapability,
        },
        signal: controller.signal,
        onEvent: (event: HarnessEvent) => {
          if (!isCurrentRun()) return;
          if (event.type === 'text') {
            response += event.chunk;
            if (response.trim() && activityPhase !== undefined) {
              activityPhase = undefined;
              updateSparkTask(taskId, { activityPhase: undefined });
            }
            queueResponsePublish();
          } else if (event.type === 'work-title') {
            const title = event.title.trim();
            if (title && !activityTitle) {
              activityTitle = title;
              updateSparkTask(taskId, { activityTitle });
            }
          } else if (event.type === 'work-log') {
            publishNarration(event.text);
          } else if (event.type === 'thought') {
            // Provider reasoning is intentionally private in Spark.
          } else if (event.type === 'activity') {
            const activityLabel = event.label?.toLowerCase() ?? '';
            if (!activityLabel) {
              activityPhase = 'thinking';
              updateSparkTask(taskId, { activityPhase, progressLabel: 'Thinking it through…' });
            } else if (activityLabel.includes('planning')) {
              activityPhase = 'planning';
              updateSparkTask(taskId, { activityPhase, progressLabel: 'Planning…' });
            } else if (activityLabel && !activityLabel.includes('thinking')) {
              activityPhase = 'working';
              updateSparkTask(taskId, { activityPhase, progressLabel: 'Working on it…' });
            } else if (activityLabel.includes('thinking')) {
              activityPhase = 'thinking';
              updateSparkTask(taskId, { activityPhase, progressLabel: 'Thinking it through…' });
            }
          } else if (event.type === 'call-start') {
            if (event.call.kind === 'plan') {
              const isInitialPlan = plan.length === 0;
              if (isInitialPlan) publishUsedTool(event.call.kind);
              publishPlan(event.call.steps, isInitialPlan);
            } else if (event.call.kind === 'user-input') {
              // "Asking question(s)" while the turn waits; the same row is
              // rewritten to "Asked N questions" once it resolves.
              publishQuestionRecord(event.call.questions.length, false);
            } else if (event.call.kind === 'computer') {
              publishComputerRecord(event.call.title || 'Remote browser');
            } else {
              const row = timelineRowForCall(event.call);
              if (row) publishUsedTool(row.tool, row.label, row.callId ? { callId: row.callId, status: row.status } : undefined);
              else publishUsedTool(event.call.kind);
            }
          } else if (event.type === 'call-progress') {
            // The question resolved, however it resolved — answered, skipped or
            // dismissed all end the "Asking…" state.
            if ('answers' in event.patch && Array.isArray(event.patch.answers)) {
              publishQuestionRecord(event.patch.answers.length || 1, true);
            }
            // A command's row follows its call, from waiting for approval to finished.
            publishCommandStatus(event.id, event.patch.status);
            if ('steps' in event.patch && Array.isArray(event.patch.steps)) {
              const isInitialPlan = plan.length === 0;
              if (isInitialPlan) publishUsedTool('plan');
              publishPlan(event.patch.steps as SparkPlanStep[], isInitialPlan);
            }
            if (event.patch.status && event.patch.status !== 'running' && activityPhase === 'planning') {
              activityPhase = 'thinking';
              updateSparkTask(taskId, { activityPhase, progressLabel: 'Thinking it through…' });
            }
          } else if (event.type === 'generated-file') {
            generatedFiles = [
              ...generatedFiles.filter((file) => file.path !== event.file.path),
              event.file,
            ];
            updateSparkTask(taskId, { generatedFiles });
          } else if (event.type === 'agents-start') {
            if (!subagentMarkerAdded) {
              activityLog = [...activityLog, { id: `spark-activity-${Date.now()}-${activityLog.length}`, kind: 'subagents' }];
              subagentMarkerAdded = true;
              updateSparkTaskActivityTransient(taskId, activityLog);
            }
            subagents = patchSparkSubagents(subagents, event.agents);
            updateSparkTask(taskId, { subagents });
          } else if (event.type === 'agent-progress') {
            subagents = updateSparkSubagent(subagents, event.id, event.patch);
            updateSparkTask(taskId, { subagents });
          }
        },
      });
      if (harnessResult.reason === 'error') throw new Error(harnessResult.error || 'Spark harness failed.');

      if (publishTimer) clearTimeout(publishTimer);
      if (!isCurrentRun()) return;
      updateSparkTask(taskId, {
        // A browser request ends the turn on its permission card: the task now waits on the user.
        status: browserRequested ? 'needs-input' : 'complete',
        progressLabel: browserRequested ? 'Needs input' : 'Done',
        activityPhase: undefined,
        response: response.trim() || 'The task completed without a text response.',
        modelLabel: execution.modelLabel,
        thinkingSteps,
        activityTitle,
        plan,
        activityLog,
        subagents,
        usedTools,
        generatedFiles,
        createdItems: createdItems.length ? createdItems : undefined,
        tools,
      });
      updateLinkedScheduleRunStatus(taskId, browserRequested ? 'Waiting for approval' : 'Completed', true);
    } catch (error) {
      if (publishTimer) clearTimeout(publishTimer);
      if (isAbortError(error) || controller.signal.aborted) {
        /*
         * Finalise, rather than just marking the sub-agents cancelled and
         * leaving. An abort used to return with the status still 'running',
         * which is what the composer reads to decide it cannot take a
         * follow-up — so a stopped task stayed stopped-but-busy forever.
         *
         * `isCurrentRun()` is what makes this safe to do here. A user stop
         * leaves this run current, so it finalises. A *preempted* run does not:
         * `beginSparkRun` aborts the previous controller before installing the
         * new one, so the run being replaced sees `isCurrentRun() === false`
         * and leaves the status to whichever run took over.
         *
         * Whatever text streamed before the stop is kept, as Chat does.
         */
        if (isCurrentRun()) {
          updateSparkTask(taskId, {
            status: 'cancelled',
            description: 'Task stopped',
            progressLabel: 'Stopped',
            activityPhase: undefined,
            response: response.trim(),
            modelLabel: execution.modelLabel,
            thinkingSteps,
            activityTitle,
            plan,
            activityLog,
            subagents: cancelRunningSubagents(subagents),
            usedTools,
            generatedFiles,
            createdItems: createdItems.length ? createdItems : undefined,
          });
          updateLinkedScheduleRunStatus(taskId, 'Stopped', true);
        }
        return;
      }
      if (!isCurrentRun()) return;
      updateSparkTask(taskId, {
        status: 'failed',
        description: 'Task failed',
        progressLabel: 'Failed',
        activityPhase: undefined,
        response: response.trim() || `Something went wrong: ${error instanceof Error ? error.message : 'Unknown error.'}`,
        modelLabel: execution.modelLabel,
        thinkingSteps,
        activityTitle,
        plan,
        activityLog,
        subagents,
        usedTools,
        generatedFiles,
        createdItems: createdItems.length ? createdItems : undefined,
      });
      updateLinkedScheduleRunStatus(taskId, 'Failed', true);
    } finally {
      finishSparkRun(runKey, controller);
    }
  }, [apiKeys, connections, createComputerCapability, customApps, getExecutionSettings, modelConfig, skills]);

  /*
   * `options` exists for the task host (`spark-task-host.ts`): a task assigned
   * from outside Spark — by a bot — starts without opening, under its own
   * description. Spark's own composers pass none, so their behaviour is unchanged.
   */
  const createTask = useCallback((
    prompt: string,
    attachments: SparkTaskAttachment[] = [],
    tools: string[] = [],
    title?: string,
    options: { openTask?: boolean; description?: string; folder?: string } = {},
  ): string | null => {
    const execution = getExecutionSettings(prompt, tools);
    const createdTask = createSparkTask(prompt, {
      ...(options.openTask === false ? { openTask: false } : {}),
      title,
      description: options.description ?? 'Initialising task…',
      status: 'running',
      progressLabel: 'Planning the next steps',
      response: '',
      modelLabel: execution.modelLabel,
      isNaming: !title,
      attachments,
      tools,
    });
    if (createdTask && !title) {
      void Promise.all([
        generateChatTitle(prompt),
        generateChatDescription(prompt),
      ]).then(([generatedTitle, generatedDescription]) => {
        const current = sparkState.get().tasks.find((candidate) => candidate.id === createdTask.id);
        if (!current) return;
        updateSparkTask(createdTask.id, {
          title: generatedTitle || current.title,
          description: generatedDescription || 'Getting started',
          isNaming: false,
        });
      }).catch(() => {
        // Never leave the task in its transient naming state after an unexpected failure.
        updateSparkTask(createdTask.id, {
          description: 'Getting started',
          isNaming: false,
        });
      });
    }
    if (createdTask) {
      // A task from the composer works in the folder it is set to; one a bot assigns works in the folder it named,
      // or across the computer.
      if (isDesktopApp() && options.folder) fileSparkTaskInFolder(createdTask.id, options.folder);
      else if (isDesktopApp() && options.openTask !== false) claimSparkTaskProject(createdTask.id);
      void executeTask(createdTask.id, prompt, [], tools, attachments);
    }
    return createdTask?.id ?? null;
  }, [executeTask, generateChatDescription, generateChatTitle, getExecutionSettings]);

  /*
   * A task that opens already asking its question (`spark-create-with.ts`): no model runs
   * for its first reply. It streams in as a reply would — the task is running while it
   * does — and then waits for the user's answer, the first turn a model takes. It opens
   * with the list collapsed and Progress showing, as Gemini's does.
   */
  const createSeededTask = useCallback((prompt: string, reply: string, title: string): string | null => {
    const task = createSparkTask(prompt, {
      title,
      description: 'Initializing task',
      status: 'running',
      progressLabel: 'Initializing task…',
      response: '',
      isNaming: false,
    });
    if (!task) return null;
    requestSparkTaskListCollapsed(task.id);
    window.setTimeout(() => {
      updateSparkTask(task.id, { response: reply, activityPhase: undefined });
      window.setTimeout(() => {
        const current = sparkState.get().tasks.find((candidate) => candidate.id === task.id);
        // A follow-up sent while it streamed owns the task's state now.
        if (!current || current.turns.length > 0) return;
        updateSparkTask(task.id, { status: 'complete', progressLabel: 'Done', description: '' });
      }, SEEDED_REPLY_REVEAL_MS);
    }, SEEDED_REPLY_DELAY_MS);
    return task.id;
  }, []);

  const buildTurnHistory = useCallback(async (
    activeTask: SparkTask,
    targetTurnId: string,
    scopeId: string,
  ): Promise<AiChatMessage[]> => {
    const resolveRequiredAttachments = async (
      attachments: readonly SparkTaskAttachment[] | undefined,
    ) => {
      const resolved = await resolveSparkTaskAttachments(attachments, scopeId);
      if ((attachments?.length ?? 0) !== resolved.length) {
        throw new Error('A file from the task history is no longer available. Reattach it in a new follow-up.');
      }
      return resolved;
    };
    const history: AiChatMessage[] = [{
      role: 'user',
      content: activeTask.prompt,
      attachments: await resolveRequiredAttachments(activeTask.attachments),
    }];
    if (activeTask.response) history.push({ role: 'assistant', content: activeTask.response });

    for (const previousTurn of activeTask.turns) {
      if (previousTurn.id === targetTurnId) break;
      history.push({
        role: 'user',
        content: previousTurn.prompt,
        attachments: await resolveRequiredAttachments(previousTurn.attachments),
      });
      if (previousTurn.response) history.push({ role: 'assistant', content: previousTurn.response });
    }
    return history;
  }, []);

  const executeTurn = useCallback(async (taskId: string, turnId: string) => {
    const executionScope = getActiveSparkStorageScope();
    const activeTask = sparkState.get().tasks.find((candidate) => candidate.id === taskId);
    const turn = activeTask?.turns.find((candidate) => candidate.id === turnId);
    if (!activeTask || !turn) return;
    const tools = turn.tools ?? [];
    const execution = getExecutionSettings(turn.prompt, tools);
    const { controller, key: runKey } = beginSparkRun(executionScope, taskId, turnId);
    const isCurrentRun = () => sparkRunControllers.get(runKey) === controller
      && getActiveSparkStorageScope() === executionScope
      && Boolean(sparkState.get().tasks.find((candidate) => candidate.id === taskId)
        ?.turns.some((candidate) => candidate.id === turnId));

    updateSparkTaskTurn(taskId, turnId, {
      response: '',
      modelLabel: execution.modelLabel,
      thinkingSteps: [],
      activityTitle: undefined,
      activityLog: [],
      subagents: [],
      usedTools: [],
      generatedFiles: [],
      createdItems: undefined,
      activityPhase: 'queued',
      reaction: undefined,
      browserRequest: undefined,
    });
    updateSparkTask(taskId, {
      status: 'running',
      description: 'Working on your follow-up',
      progressLabel: 'Thinking it through…',
    });
    if (!execution.apiKey) {
      updateSparkTaskTurn(taskId, turnId, {
        response: `Add an API key for ${execution.provider} in Settings > Models, then retry this follow-up.`,
        modelLabel: execution.modelLabel,
        activityPhase: undefined,
      });
      updateSparkTask(taskId, {
        status: 'failed',
        description: 'A model API key is required',
        progressLabel: 'Could not start',
      });
      finishSparkRun(runKey, controller);
      return;
    }

    let response = '';
    let thinkingSteps: string[] = [];
    let activityTitle: string | undefined;
    let plan: SparkPlanStep[] = [];
    let activityLog: SparkActivityEntry[] = [];
    let subagents: SparkSubAgent[] = [];
    let usedTools: string[] = [];
    let generatedFiles: SparkGeneratedFile[] = [];
    let subagentMarkerAdded = false;
    let activityPhase: SparkActivityPhase | undefined = 'queued';
    let publishTimer: ReturnType<typeof setTimeout> | undefined;
    const publishResponse = () => {
      publishTimer = undefined;
      if (isCurrentRun()) updateSparkTaskTurnResponseTransient(taskId, turnId, response);
    };
    const publishNarration = (text: string) => {
      activityLog = appendSparkNarration(activityLog, text);
      // A streamed answer chunk can temporarily clear the phase between
      // harness batches. Any later work narration means the agent is active
      // again, regardless of the previous phase value.
      if (activityPhase !== 'working' && activityPhase !== 'planning') activityPhase = 'thinking';
      if (isCurrentRun()) {
        updateSparkTaskTurnActivityTransient(taskId, turnId, activityLog);
        updateSparkTaskTurn(taskId, turnId, { activityPhase });
        updateSparkTask(taskId, { progressLabel: 'Thinking it through…' });
      }
    };
    const publishUsedTool = (name: string, label?: string, command?: Pick<SparkToolEntry, 'callId' | 'status'>) => {
      const tool = normalizeRuntimeToolName(name);
      if (!tool) return;
      if (!usedTools.includes(tool)) usedTools = [...usedTools, tool];
      activityLog = [...activityLog, { id: `spark-activity-${Date.now()}-${activityLog.length}`, kind: 'tool', tool, ...(label ? { label } : {}), ...command }];
      activityPhase = 'working';
      if (isCurrentRun()) {
        updateSparkTaskTurnActivityTransient(taskId, turnId, activityLog);
        updateSparkTaskTurn(taskId, turnId, { usedTools, activityPhase: 'working' });
        updateSparkTask(taskId, { progressLabel: 'Working on it…' });
      }
    };
    const publishCommandStatus = (callId: string, status: unknown) => {
      const next = withCommandRowStatus(activityLog, callId, status);
      if (!next) return;
      activityLog = next;
      if (isCurrentRun()) updateSparkTaskTurnActivityTransient(taskId, turnId, activityLog);
    };
    /**
     * The `request_user_input` timeline row, appended then rewritten in place.
     *
     * Deliberately not routed through `publishUsedTool`: that also records the
     * name in `usedTools`, which drives the capability chips, and the encoded
     * question name is a timeline detail rather than a capability the user
     * picked. It also *replaces* rather than appends on the second call, so the
     * turn shows one row that changes from "Asking question" to "Asked 1
     * question" instead of two rows contradicting each other.
     */
    const publishQuestionRecord = (count: number, answered: boolean) => {
      const tool = questionTimelineTool(answered, count);
      const existing = activityLog.findIndex(
        (entry) => entry.kind === 'tool' && entry.tool.startsWith('request_user_input:'),
      );
      activityLog = existing === -1
        ? [...activityLog, { id: `spark-activity-${Date.now()}-${activityLog.length}`, kind: 'tool', tool }]
        : activityLog.map((entry, index) => (index === existing ? { ...entry, tool } : entry));
      if (isCurrentRun()) updateSparkTaskActivityTransient(taskId, activityLog);
    };
    const publishCapability = (name: string) => {
      const tool = normalizeRuntimeToolName(name);
      if (!tool) return;
      if (!usedTools.includes(tool)) usedTools = [...usedTools, tool];
      activityPhase = 'working';
      if (isCurrentRun()) {
        updateSparkTaskTurn(taskId, turnId, { usedTools, activityPhase: 'working' });
        updateSparkTask(taskId, { progressLabel: 'Working on it…' });
      }
    };
    const publishPlan = (steps: SparkPlanStep[], announce: boolean) => {
      plan = steps.map((step) => ({ ...step }));
      if (isCurrentRun()) {
        updateSparkTaskTurn(taskId, turnId, announce
          ? { plan, activityPhase: 'planning' }
          : { plan });
        updateSparkTask(taskId, announce
          ? { plan, progressLabel: 'Planning…' }
          : { plan });
      }
    };
    /** The `computer` row: the step's own label beside the monitor glyph, as Gemini shows it. */
    const publishComputerRecord = (title: string) => {
      if (!usedTools.includes('computer')) usedTools = [...usedTools, 'computer'];
      activityLog = [...activityLog, { id: `spark-activity-${Date.now()}-${activityLog.length}`, kind: 'tool', tool: computerTimelineTool(title) }];
      activityPhase = 'thinking';
      if (isCurrentRun()) {
        updateSparkTaskTurnActivityTransient(taskId, turnId, activityLog);
        updateSparkTaskTurn(taskId, turnId, { usedTools, activityPhase });
        updateSparkTask(taskId, { progressLabel: 'Thinking it through…' });
      }
    };
    let browserRequested = false;
    const computer = createComputerCapability(taskId, turnId, () => {
      browserRequested = true;
    });
    let createdItems: SparkCreatedItem[] = [];
    const library = createLibraryCapability(taskId, (item, row) => {
      createdItems = [...createdItems, item];
      activityLog = [...activityLog, { id: `spark-activity-${Date.now()}-${activityLog.length}`, kind: 'tool', tool: createdTimelineTool(row) }];
      if (!isCurrentRun()) return;
      updateSparkTaskTurnActivityTransient(taskId, turnId, activityLog);
      updateSparkTaskTurn(taskId, turnId, { createdItems });
    });
    // "Allow" / "Don't allow" answers a card earlier in the thread; the harness acts on it first.
    const answered = turn.browserDecision ? findBrowserRequest(activeTask, turn.browserDecision.requestId) : null;
    const browserDecision = turn.browserDecision && answered
      ? {
          allowed: turn.browserDecision.allowed,
          request: { title: answered.request.title, task: answered.request.task, url: answered.request.url },
        }
      : undefined;

    try {
      const history = await buildTurnHistory(activeTask, turnId, executionScope);
      const resolvedAttachments = await resolveSparkTaskAttachments(turn.attachments, executionScope);
      if ((turn.attachments?.length ?? 0) !== resolvedAttachments.length) {
        throw new Error('One or more attached files are no longer available. Reattach them and retry.');
      }
      const harnessResult = await runSparkHarnessTurn({
        prompt: turn.prompt,
        history: [...history, { role: 'user', content: turn.prompt, attachments: resolvedAttachments }],
        scope: executionScope,
        threadId: taskId,
        native: await sparkNativeRuntimeFor(taskId, controller.signal, publishCapability),
        goal: sparkState.get().tasks.find((candidate) => candidate.id === taskId)?.goal ?? null,
        onGoalChange: (goal) => {
          if (isCurrentRun()) updateSparkTask(taskId, { goal: goal ?? undefined });
        },
        /*
         * Plan mode's question tool. Without a sink the harness tells the model
         * the affordance is unwired and it proceeds on best judgement, which is
         * honest but means the user is never actually asked.
         */
        requestUserInput: createSparkQuestionSink(taskId),
        model: {
          provider: execution.provider,
          model: execution.model,
          apiKey: execution.apiKey,
          apiKeyFallbacks: execution.apiKeyFallbacks,
          thinkingLevel: execution.thinkingLevel,
          reasoningEffort: execution.reasoningEffort,
          includeThoughts: execution.thinkingLevel > 0,
          enableSearch: execution.enableSearch,
          enableCodeExecution: execution.enableCodeExecution,
          baseUrl: execution.baseUrl,
          apiFormat: execution.apiFormat,
          toolPolicy: execution.toolPolicy,
          profileId: execution.profileId,
          label: execution.modelLabel,
          effort: execution.effort,
        },
        capabilities: {
          skills: skills.filter((skill) => skill.enabled !== false).map(toHarnessSkill),
          // Only apps with something behind them: Willow's connectors and MCP servers.
          connectedApps: [],
          connectors: [...sparkConnectorTools(connections), ...petCreationTools(skills, modelConfig, apiKeys)],
          mcp: await sparkMcpTools(),
          selectedCapabilities: tools,
          computer,
          library,
          onCapability: publishCapability,
        },
        browserDecision,
        signal: controller.signal,
        onEvent: (event: HarnessEvent) => {
          if (!isCurrentRun()) return;
          if (event.type === 'text') {
            response += event.chunk;
            if (response.trim() && activityPhase !== undefined) {
              activityPhase = undefined;
              updateSparkTaskTurn(taskId, turnId, { activityPhase: undefined });
            }
            if (!publishTimer) publishTimer = setTimeout(publishResponse, 80);
          } else if (event.type === 'work-title') {
            const title = event.title.trim();
            if (title && !activityTitle) {
              activityTitle = title;
              updateSparkTaskTurn(taskId, turnId, { activityTitle });
            }
          } else if (event.type === 'work-log') {
            publishNarration(event.text);
          } else if (event.type === 'thought') {
            // Provider reasoning is intentionally private in Spark.
          } else if (event.type === 'activity') {
            const activityLabel = event.label?.toLowerCase() ?? '';
            if (!activityLabel) {
              activityPhase = 'thinking';
              updateSparkTaskTurn(taskId, turnId, { activityPhase });
              updateSparkTask(taskId, { progressLabel: 'Thinking it through…' });
            } else if (activityLabel.includes('planning')) {
              activityPhase = 'planning';
              updateSparkTaskTurn(taskId, turnId, { activityPhase });
              updateSparkTask(taskId, { progressLabel: 'Planning…' });
            } else if (activityLabel && !activityLabel.includes('thinking')) {
              activityPhase = 'working';
              updateSparkTaskTurn(taskId, turnId, { activityPhase });
              updateSparkTask(taskId, { progressLabel: 'Working on it…' });
            } else if (activityLabel.includes('thinking')) {
              activityPhase = 'thinking';
              updateSparkTaskTurn(taskId, turnId, { activityPhase });
              updateSparkTask(taskId, { progressLabel: 'Thinking it through…' });
            }
          } else if (event.type === 'call-start') {
            if (event.call.kind === 'plan') {
              const isInitialPlan = plan.length === 0;
              if (isInitialPlan) publishUsedTool(event.call.kind);
              publishPlan(event.call.steps, isInitialPlan);
            } else if (event.call.kind === 'user-input') {
              // "Asking question(s)" while the turn waits; the same row is
              // rewritten to "Asked N questions" once it resolves.
              publishQuestionRecord(event.call.questions.length, false);
            } else if (event.call.kind === 'computer') {
              publishComputerRecord(event.call.title || 'Remote browser');
            } else {
              const row = timelineRowForCall(event.call);
              if (row) publishUsedTool(row.tool, row.label, row.callId ? { callId: row.callId, status: row.status } : undefined);
              else publishUsedTool(event.call.kind);
            }
          } else if (event.type === 'call-progress') {
            // The question resolved, however it resolved — answered, skipped or
            // dismissed all end the "Asking…" state.
            if ('answers' in event.patch && Array.isArray(event.patch.answers)) {
              publishQuestionRecord(event.patch.answers.length || 1, true);
            }
            // A command's row follows its call, from waiting for approval to finished.
            publishCommandStatus(event.id, event.patch.status);
            if ('steps' in event.patch && Array.isArray(event.patch.steps)) {
              const isInitialPlan = plan.length === 0;
              if (isInitialPlan) publishUsedTool('plan');
              publishPlan(event.patch.steps as SparkPlanStep[], isInitialPlan);
            }
            if (event.patch.status && event.patch.status !== 'running' && activityPhase === 'planning') {
              activityPhase = 'thinking';
              updateSparkTaskTurn(taskId, turnId, { activityPhase });
              updateSparkTask(taskId, { progressLabel: 'Thinking it through…' });
            }
          } else if (event.type === 'generated-file') {
            generatedFiles = [
              ...generatedFiles.filter((file) => file.path !== event.file.path),
              event.file,
            ];
            updateSparkTaskTurn(taskId, turnId, { generatedFiles });
          } else if (event.type === 'agents-start') {
            if (!subagentMarkerAdded) {
              activityLog = [...activityLog, { id: `spark-activity-${Date.now()}-${activityLog.length}`, kind: 'subagents' }];
              subagentMarkerAdded = true;
              updateSparkTaskTurnActivityTransient(taskId, turnId, activityLog);
            }
            subagents = patchSparkSubagents(subagents, event.agents);
            updateSparkTaskTurn(taskId, turnId, { subagents });
          } else if (event.type === 'agent-progress') {
            subagents = updateSparkSubagent(subagents, event.id, event.patch);
            updateSparkTaskTurn(taskId, turnId, { subagents });
          }
        },
      });
      if (harnessResult.reason === 'error') throw new Error(harnessResult.error || 'Spark harness failed.');
      if (publishTimer) clearTimeout(publishTimer);
      if (!isCurrentRun()) return;
      updateSparkTaskTurn(taskId, turnId, {
        response: response.trim() || 'The follow-up completed without a text response.',
        modelLabel: execution.modelLabel,
        thinkingSteps,
        activityTitle,
        activityLog,
        subagents,
        usedTools,
        generatedFiles,
        createdItems: createdItems.length ? createdItems : undefined,
        activityPhase: undefined,
      });
      updateSparkTask(taskId, {
        status: browserRequested ? 'needs-input' : 'complete',
        progressLabel: browserRequested ? 'Needs input' : 'Done',
      });
    } catch (error) {
      if (publishTimer) clearTimeout(publishTimer);
      if (isAbortError(error) || controller.signal.aborted) {
        // Same reasoning as the root run above, including why `isCurrentRun()`
        // keeps a preempted turn from writing a status it does not own.
        if (isCurrentRun()) {
          updateSparkTaskTurn(taskId, turnId, {
            response: response.trim(),
            modelLabel: execution.modelLabel,
            thinkingSteps,
            activityTitle,
            activityLog,
            subagents: cancelRunningSubagents(subagents),
            usedTools,
            generatedFiles,
            createdItems: createdItems.length ? createdItems : undefined,
            activityPhase: undefined,
          });
          updateSparkTask(taskId, {
            status: 'cancelled',
            description: 'Follow-up stopped',
            progressLabel: 'Stopped',
          });
        }
        return;
      }
      if (!isCurrentRun()) return;
      updateSparkTaskTurn(taskId, turnId, {
        response: response.trim() || `Something went wrong: ${error instanceof Error ? error.message : 'Unknown error.'}`,
        modelLabel: execution.modelLabel,
        thinkingSteps,
        activityTitle,
        activityLog,
        subagents,
        usedTools,
        generatedFiles,
        createdItems: createdItems.length ? createdItems : undefined,
        activityPhase: undefined,
      });
      updateSparkTask(taskId, {
        status: 'failed',
        description: 'Follow-up failed',
        progressLabel: 'Failed',
      });
    } finally {
      finishSparkRun(runKey, controller);
    }
  }, [apiKeys, buildTurnHistory, connections, createComputerCapability, customApps, getExecutionSettings, modelConfig, skills]);

  /**
   * Allow / Don't allow on a permission card.
   *
   * As in Gemini, the answer is the user's next message: an "Allow" bubble, then a
   * turn that acts on it. The card stays where it was, answered. Allowing also
   * allows the thread, so later browser calls run without asking.
   */
  const respondToBrowserRequest = useCallback((taskId: string, requestId: string, allowed: boolean) => {
    const activeTask = sparkState.get().tasks.find((candidate) => candidate.id === taskId);
    if (!activeTask) return;
    const located = findBrowserRequest(activeTask, requestId);
    if (!located || located.request.status !== 'pending') return;
    const answered = { ...located.request, status: allowed ? 'allowed' as const : 'denied' as const };
    if (located.turnId) updateSparkTaskTurn(taskId, located.turnId, { browserRequest: answered });
    else updateSparkTask(taskId, { browserRequest: answered });
    if (allowed) updateSparkTask(taskId, { browserPermission: 'allowed' });
    const turn = appendSparkTaskTurn(taskId, {
      prompt: allowed ? 'Allow' : "Don't allow",
      response: '',
      browserDecision: { requestId, allowed },
    });
    if (turn) void executeTurn(taskId, turn.id);
  }, [executeTurn]);

  const submitFollowUp = useCallback((
    taskId: string,
    prompt: string,
    attachments: SparkTaskAttachment[] = [],
    tools: string[] = [],
  ) => {
    const activeTask = sparkState.get().tasks.find((candidate) => candidate.id === taskId);
    if (!activeTask || activeTask.status === 'running' || activeTask.status === 'queued') return false;
    const awaitingBrowser = isAwaitingBrowserPermission(activeTask);
    if (activeTask.status === 'needs-input' && !awaitingBrowser) return false;
    // Gemini leaves the box open under a permission card. Writing instead of
    // answering it turns the request down: the browser only runs on an explicit Allow.
    const pending = awaitingBrowser ? pendingBrowserRequest(activeTask) : null;
    if (pending) {
      const declined = { ...pending.request, status: 'denied' as const };
      if (pending.turnId) updateSparkTaskTurn(taskId, pending.turnId, { browserRequest: declined });
      else updateSparkTask(taskId, { browserRequest: declined });
    }
    const turn = appendSparkTaskTurn(taskId, { prompt, response: '', attachments, tools });
    if (!turn) return false;
    void executeTurn(taskId, turn.id);
    return true;
  }, [executeTurn]);

  const retryTask = useCallback((taskId: string) => {
    const retryTarget = sparkState.get().tasks.find((candidate) => candidate.id === taskId);
    if (!retryTarget) return;
    if (!getExecutionSettings(retryTarget.prompt, retryTarget.tools ?? []).apiKey) {
      void executeTask(
        taskId,
        retryTarget.prompt,
        [],
        retryTarget.tools ?? [],
        retryTarget.attachments ?? [],
      );
      return;
    }
    const removedAttachmentIds = retryTarget.turns
      .flatMap((turn) => (turn.attachments ?? []).map((attachment) => attachment.id));
    if (retryTarget.turns.length) updateSparkTask(taskId, { turns: [] });
    if (removedAttachmentIds.length) {
      void deleteSparkAttachmentPayloads(
        removedAttachmentIds,
        getActiveSparkStorageScope(),
      ).catch(() => undefined);
    }
    void executeTask(
      taskId,
      retryTarget.prompt,
      [],
      retryTarget.tools ?? [],
      retryTarget.attachments ?? [],
    );
  }, [executeTask, getExecutionSettings]);

  const retryTurn = useCallback((taskId: string, turnId: string) => {
    const retryTarget = sparkState.get().tasks.find((candidate) => candidate.id === taskId);
    const turnIndex = retryTarget?.turns.findIndex((turn) => turn.id === turnId) ?? -1;
    if (!retryTarget || turnIndex < 0) return;
    const retryTurnTarget = retryTarget.turns[turnIndex];
    if (!getExecutionSettings(retryTurnTarget.prompt, retryTarget.tools ?? []).apiKey) {
      void executeTurn(taskId, turnId);
      return;
    }
    const removedTurns = retryTarget.turns.slice(turnIndex + 1);
    if (removedTurns.length) {
      updateSparkTask(taskId, { turns: retryTarget.turns.slice(0, turnIndex + 1) });
      void deleteSparkAttachmentPayloads(
        removedTurns.flatMap((turn) => (turn.attachments ?? []).map((attachment) => attachment.id)),
        getActiveSparkStorageScope(),
      ).catch(() => undefined);
    }
    void executeTurn(taskId, turnId);
  }, [executeTurn, getExecutionSettings]);

  const retryRef = useRef({ retryTask, retryTurn });
  retryRef.current = { retryTask, retryTurn };
  useEffect(() => registerBackgroundJobKind<SparkRunJob>(SPARK_RUN_JOB, {
    canTakeOver: (job) => job.scopeId === getActiveSparkStorageScope()
      && sparkState.get().tasks.some((task) => task.id === job.payload.taskId),
    takeOver: ({ payload: { taskId, turnId } }) => {
      if (!ensureSparkTaskBodyLoaded(taskId)) return;
      if (turnId) retryRef.current.retryTurn(taskId, turnId);
      else retryRef.current.retryTask(taskId);
    },
    abandon: (job) => settleInterruptedSparkRun(job.payload),
  }), []);

  const changeResponseReaction = useCallback((
    taskId: string,
    turnId: string | null,
    reaction: SparkReaction,
  ) => {
    if (turnId) setSparkTaskTurnReaction(taskId, turnId, reaction);
    else setSparkTaskReaction(taskId, reaction);
  }, []);

  const editSparkMessage = useCallback((taskId: string, turnId: string | null, nextPrompt: string) => {
    const prompt = nextPrompt.trim();
    if (!prompt) return;
    if (turnId) updateSparkTaskTurn(taskId, turnId, { prompt });
    else updateSparkTask(taskId, { prompt, title: prompt });
  }, []);

  /*
   * Stops the in-flight run for a task. The abort is all this does; the run's
   * own catch block is what settles the task to 'cancelled', so a stop reaches
   * the same finalisation whether the user asked for it or the tab went away.
   *
   * Scope comes from `getActiveSparkStorageScope()` rather than the `scopeId`
   * above, because that is the key `beginSparkRun` was given.
   */
  const stopTask = useCallback((taskId: string) => {
    sparkRunControllers.get(`${getActiveSparkStorageScope()}:${taskId}`)?.abort();
  }, []);

  /*
   * The task host: the same callbacks, offered to code outside this component
   * (bots assign Spark tasks and run background helpers through it). Read
   * through a ref so the registration is made once per mount, not per render.
   * Exactly one workspace is mounted at a time, so there is one host.
   */
  const taskHostRef = useRef({ createTask, submitFollowUp, stopTask, getExecutionSettings, skills, connections });
  taskHostRef.current = { createTask, submitFollowUp, stopTask, getExecutionSettings, skills, connections };
  // A bot on Discord wears its look there too, kept in step as it changes here.
  useEffect(() => {
    let stop = () => {};
    let cancelled = false;
    void import('./dots/discord-look').then((module) => {
      if (!cancelled) stop = module.watchDiscordLooks();
    });
    return () => {
      cancelled = true;
      stop();
    };
  }, []);
  useEffect(() => {
    startDotsRuntime();
    return registerSparkTaskHost({
      executionModel: () => {
        const execution = taskHostRef.current.getExecutionSettings('', []);
        if (!execution.apiKey) return null;
        return {
          provider: execution.provider,
          model: execution.model,
          apiKey: execution.apiKey,
          apiKeyFallbacks: execution.apiKeyFallbacks,
          thinkingLevel: execution.thinkingLevel,
          reasoningEffort: execution.reasoningEffort,
          includeThoughts: execution.thinkingLevel > 0,
          enableSearch: execution.enableSearch,
          enableCodeExecution: execution.enableCodeExecution,
          baseUrl: execution.baseUrl,
          apiFormat: execution.apiFormat,
          toolPolicy: execution.toolPolicy,
          profileId: execution.profileId,
          label: execution.modelLabel,
          effort: execution.effort,
        };
      },
      capabilities: async () => ({
        skills: taskHostRef.current.skills.filter((skill) => skill.enabled !== false).map(toHarnessSkill),
        connectedApps: [],
        connectors: sparkConnectorTools(taskHostRef.current.connections),
        mcp: await sparkMcpTools(),
      }),
      startTask: (prompt, options = {}) =>
        taskHostRef.current.createTask(prompt, [], options.tools ?? [], options.title, { openTask: false, description: options.description, folder: options.folder }),
      followUp: (taskId, prompt) => taskHostRef.current.submitFollowUp(taskId, prompt),
      stop: (taskId) => taskHostRef.current.stopTask(taskId),
      scope: () => getActiveSparkStorageScope(),
    });
  }, []);

  const deleteTaskWithAttachments = useCallback((taskId: string) => {
    const deleteTarget = sparkState.get().tasks.find((candidate) => candidate.id === taskId);
    if (!deleteTarget) return;
    const scopeId = getActiveSparkStorageScope();
    sparkRunControllers.get(`${scopeId}:${taskId}`)?.abort();
    disposeRemoteBrowserSession(taskId);
    void loadSparkTaskBody(taskId).then((loadedTarget) => {
      const target = loadedTarget ?? deleteTarget;
      if (deleteSparkTask(taskId)) {
        void deleteSparkAttachmentPayloads(getTaskAttachmentIds(target), scopeId).catch(() => undefined);
        // Its screenshots, and the folder beside it with every file it kept.
        void deleteRemoteBrowserShots(taskId, scopeId).catch(() => undefined);
        void sparkDisk()?.remove(taskId);
        forgetSparkTaskFiles(taskId);
      }
    });
  }, []);

  const changeScheduleEnabled = useCallback((scheduleId: string, enabled: boolean) => {
    const activeSchedule = sparkState.get().schedules.find((candidate) => candidate.id === scheduleId);
    if (!activeSchedule) return;
    updateSparkSchedule(scheduleId, {
      enabled,
      ...(enabled ? { nextRunAt: getNextScheduleRunAt(activeSchedule) } : {}),
    });
  }, []);

  const closeEditor = useCallback((editorPage: 'schedule-editor' | 'skill-editor', fallback: 'schedules' | 'skills') => {
    const historyLocation = window.history.state?.[SPARK_HISTORY_STATE_KEY] as { page?: string } | undefined;
    if (historyLocation?.page === editorPage && window.history.length > 1) {
      window.history.back();
      window.setTimeout(() => {
        if (sparkState.get().location.page === editorPage) {
          replaceSparkLocation({ page: fallback });
        }
      }, 160);
      return;
    }
    replaceSparkLocation({ page: fallback });
  }, []);

  const requestStructuredSuggestion = useCallback(async (prompt: string): Promise<Record<string, unknown>> => {
    const savedGeminiModels = modelConfig?.gemini?.savedModels ?? [];
    const selectedGeminiModel = savedGeminiModels.find((model: any) => model.id === selectedModelId)
      ?? savedGeminiModels[0];
    const apiKey = (apiKeys as unknown as Record<string, string[] | undefined> | undefined)?.gemini
      ?.find((key) => key.trim())
      ?.trim();
    if (!apiKey) throw new Error('Add a Gemini API key in Settings > Models first.');
    const model = selectedGeminiModel?.modelId ?? modelConfig?.gemini?.model ?? 'gemini-3.8-flash';
    const thinkingLevel = Number(
      selectedGeminiModel?.thinkingLevel ?? modelConfig?.gemini?.thinkingLevel ?? 0,
    );
    let response = '';
    await streamChat(
      [{ role: 'user', content: prompt }],
      {
        provider: 'gemini',
        model,
        apiKey,
        thinkingLevel,
        includeThoughts: false,
        enableSearch: false,
        enableCodeExecution: false,
        baseUrl: modelConfig?.gemini?.baseUrl,
      },
      (token: string) => { response += token; },
      () => undefined,
      'Return only one valid JSON object. Do not use Markdown fences or explanatory text.',
      undefined,
      async (name: string) => ({ status: 'unavailable', error: `${name} is unavailable.` }),
    );
    const start = response.indexOf('{');
    const end = response.lastIndexOf('}');
    if (start < 0 || end <= start) throw new Error('The model did not return a JSON object.');
    const parsed = JSON.parse(response.slice(start, end + 1));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('The model returned an invalid suggestion.');
    }
    return parsed as Record<string, unknown>;
  }, [apiKeys, modelConfig, selectedModelId]);

  const askGeminiForSchedule = useCallback(async (
    draft: SparkScheduleDraft,
  ): Promise<Partial<SparkScheduleDraft>> => {
    const suggestion = await requestStructuredSuggestion(
      `Improve this recurring schedule. Preserve the user's intent and return fields title, frequency (Daily or Weekly), `
      + `weekdays (full English weekday names), time (24-hour HH:mm), and instructions. Current draft: ${JSON.stringify(draft)}`,
    );
    const weekdays = Array.isArray(suggestion.weekdays)
      ? suggestion.weekdays.filter((weekday): weekday is SparkScheduleWeekday =>
          typeof weekday === 'string'
          && SPARK_SCHEDULE_WEEKDAYS.includes(weekday as SparkScheduleWeekday))
      : undefined;
    return {
      title: typeof suggestion.title === 'string' ? suggestion.title : draft.title,
      frequency: suggestion.frequency === 'Daily' ? 'Daily' : suggestion.frequency === 'Weekly' ? 'Weekly' : draft.frequency,
      weekdays: weekdays?.length ? weekdays : draft.weekdays,
      time: typeof suggestion.time === 'string' && /^(?:[01]\d|2[0-3]):(?:00|30)$/.test(suggestion.time)
        ? suggestion.time
        : draft.time,
      instructions: typeof suggestion.instructions === 'string' ? suggestion.instructions : draft.instructions,
    };
  }, [requestStructuredSuggestion]);

  const askGeminiForSkill = useCallback(async (
    draft: SparkSkillDraft,
  ): Promise<Partial<SparkSkillDraft>> => {
    const suggestion = await requestStructuredSuggestion(
      `Improve this reusable AI skill. Return fields name, description, and instructions. Make the instructions specific, `
      + `practical, and reusable. Current draft: ${JSON.stringify(draft)}`,
    );
    return {
      name: typeof suggestion.name === 'string' ? suggestion.name : draft.name,
      description: typeof suggestion.description === 'string' ? suggestion.description : draft.description,
      instructions: typeof suggestion.instructions === 'string' ? suggestion.instructions : draft.instructions,
    };
  }, [requestStructuredSuggestion]);

  const importSkill = useCallback(async (files: File[], onStatus?: (status: string) => void): Promise<SparkSkillDraft> => {
    const file = files.find((candidate) => /^skill\.md$/i.test(candidate.name)
      || /(?:^|[\\/])skill\.md$/i.test((candidate as File & { webkitRelativePath?: string }).webkitRelativePath ?? ''))
      ?? (files.length === 1 && (/\.zip$/i.test(files[0].name) ? files[0] : undefined));
    if (!file) throw new Error('One of the uploaded files must be a SKILL.md file.');
    const importScope = getActiveSparkStorageScope();
    const isZip = file.type === 'application/zip' || /\.zip$/i.test(file.name);
    let instructions = '';
    let sourceName = file.name;
    const zippingStartedAt = performance.now();
    onStatus?.('Zipping files…');
    if (isZip) {
      if (file.size > 5_000_000) throw new Error('The skill ZIP is too large.');
      const { default: JSZip } = await import('jszip');
      const archive = await JSZip.loadAsync(file);
      const candidates = Object.values(archive.files)
        .filter((entry) => !entry.dir && /(?:^|\/)skill\.md$/i.test(entry.name));
      const entry = candidates[0];
      if (!entry) throw new Error('One of the uploaded files must be a SKILL.md file.');
      const expandedSize = Number((entry as any)._data?.uncompressedSize ?? 0);
      if (expandedSize > 500_000) throw new Error('The skill instructions in this ZIP are too large.');
      instructions = await entry.async('string');
      sourceName = entry.name.split('/').pop() || entry.name;
    } else {
      if (file.size > 1_000_000) throw new Error('The skill file is too large.');
      instructions = await file.text();
    }
    instructions = instructions.trim();
    if (!instructions || instructions.length > 500_000) throw new Error('The skill instructions are empty or too large.');
    if (getActiveSparkStorageScope() !== importScope) {
      throw new Error('The active account changed before the skill could be imported.');
    }
    if (onStatus) {
      const remainingZippingMs = Math.max(0, 1_600 - (performance.now() - zippingStartedAt));
      if (remainingZippingMs) {
        await new Promise((resolve) => window.setTimeout(resolve, remainingZippingMs));
      }
    }
    onStatus?.('Uploading… 100%');
    if (onStatus) {
      await new Promise((resolve) => window.setTimeout(resolve, 1_000));
    }

    const frontmatterMatch = instructions.match(/^---\s*\n([\s\S]*?)\n---\s*(?:\n|$)/);
    const frontmatter = frontmatterMatch?.[1] ?? '';
    const readFrontmatter = (field: string) => {
      const value = frontmatter.match(new RegExp(`^${field}:\\s*(.+)$`, 'im'))?.[1]?.trim() ?? '';
      return value.replace(/^(?:"([\s\S]*)"|'([\s\S]*)')$/, '$1$2').trim();
    };
    const frontmatterName = readFrontmatter('name');
    const frontmatterDescription = readFrontmatter('description');
    if (!frontmatterMatch || !frontmatterName || !frontmatterDescription) {
      throw new Error("SKILL.md is missing frontmatter. It must start with '---' followed by name and description fields.");
    }
    if (frontmatterMatch) instructions = instructions.slice(frontmatterMatch[0].length).trim();
    const heading = instructions.match(/^#\s+(.+)$/m)?.[1]?.trim();
    const fallbackName = sourceName.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim() || 'Imported skill';
    onStatus?.('Upload successful! Saving metadata…');
    return {
      name: frontmatterName || heading || fallbackName,
      description: frontmatterDescription || `Imported from ${file.name}`,
      instructions,
      source: 'upload',
      fileName: file.name,
    };
  }, []);

  const replaceSkill = useCallback(async (
    skillId: string,
    files: File[],
    onStatus?: (status: string) => void,
  ) => {
    const draft = await importSkill(files, onStatus);
    if (!updateSparkSkill(skillId, draft)) throw new Error('Could not replace the skill.');
  }, [importSkill]);

  useEffect(() => {
    let disposed = false;
    const checkSchedules = async () => {
      if (disposed || schedulerBusyRef.current) return;
      schedulerBusyRef.current = true;
      try {
        const now = new Date();
        const currentSchedules = sparkState.get().schedules;
        for (const currentSchedule of currentSchedules) {
          if (!currentSchedule.enabled || currentSchedule.completedAt) continue;
          const nextRunTime = currentSchedule.nextRunAt
            ? new Date(currentSchedule.nextRunAt).getTime()
            : Number.NaN;
          if (!Number.isFinite(nextRunTime)) {
            const nextRunAt = getNextScheduleRunAt(currentSchedule, now);
            updateSparkSchedule(currentSchedule.id, nextRunAt ? { nextRunAt } : { completedAt: now.toISOString() });
            continue;
          }
          if (nextRunTime > now.getTime()) continue;

          const expectedNextRunAt = currentSchedule.nextRunAt!;
          const claimAndRun = async () => {
            if (disposed || !isSparkScheduleRunClaimCurrent(currentSchedule.id, expectedNextRunAt)) return;
            const claimedAt = new Date();
            const nextRunAt = getNextScheduleRunAt(
              currentSchedule,
              new Date(claimedAt.getTime() + 1000),
            );
            // Its last run: a once-only schedule, or one whose end comes before another.
            updateSparkSchedule(currentSchedule.id, {
              lastRunLabel: 'Running...',
              nextRunAt,
              ...(nextRunAt ? {} : { completedAt: claimedAt.toISOString() }),
            });
            // A scheduled run that needs the browser asks the same way an interactive
            // one does, and waits in "Needs input" until the user answers.
            const scheduledTask = createSparkTask(currentSchedule.instructions, {
              title: currentSchedule.title,
              description: 'Scheduled task started',
              status: 'running',
              response: '',
              progressLabel: 'Working',
              scheduledLabel: currentSchedule.title,
              scheduledTime: formatScheduledDate(expectedNextRunAt),
              openTask: false,
            });
            if (!scheduledTask) {
              updateSparkSchedule(currentSchedule.id, {
                lastRunLabel: 'Failed',
                lastRunAt: new Date().toISOString(),
              });
              return;
            }
            updateSparkSchedule(currentSchedule.id, { taskId: scheduledTask.id });
            void executeTask(scheduledTask.id, currentSchedule.instructions);
          };

          const locks = (navigator as Navigator & {
            locks?: { request: (name: string, callback: () => Promise<void>) => Promise<void> };
          }).locks;
          if (locks?.request) {
            await locks.request(
              `willow-spark-schedule:${getActiveSparkStorageScope()}:${currentSchedule.id}`,
              claimAndRun,
            );
          } else {
            await claimAndRun();
          }
        }
      } finally {
        schedulerBusyRef.current = false;
      }
    };

    void checkSchedules();
    const timer = window.setInterval(() => { void checkSchedules(); }, 30_000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [executeTask, user?.uid]);

  if (backgroundOnly) return null;

  /* Keep navigation as the only integration point between the full task list
   * and the opened-task view. The two existing components continue to own all
   * of their layout and local state; this helper only asks Chrome to capture
   * the old and new DOM around the route update. */
  const transitionTaskNavigation = (navigate: () => void) => {
    const transitionDocument = document as Document & {
      startViewTransition?: (callback: () => void) => unknown;
    };
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!transitionDocument.startViewTransition || reduceMotion) {
      navigate();
      return;
    }

    /*
     * Both rects have to be real for the delta to mean anything. An element
     * that is missing, or sitting in a subtree React has just unmounted,
     * measures 0×0 at the origin — which would set the translate to the
     * element's entire old offset and, for the composer, animate its inline
     * width down to zero. Skipping the animation is the correct fallback:
     * whatever the new route renders simply appears in place.
     */
    const isMeasurable = (rect: DOMRect | undefined): rect is DOMRect => (
      rect !== undefined && rect.width > 0 && rect.height > 0
    );

    const liveMove = (
      element: HTMLElement | null,
      from: DOMRect | undefined,
      moveY = true,
    ) => {
      if (!element || !element.isConnected || !isMeasurable(from)) return;
      const to = element.getBoundingClientRect();
      if (!isMeasurable(to)) return;
      const dx = from.left - to.left;
      const dy = moveY ? from.top - to.top : 0;
      const dw = from.width - to.width;
      element.style.setProperty('--spark-live-dx', `${dx}px`);
      element.style.setProperty('--spark-live-dy', `${dy}px`);
      /*
       * A DELTA, not a pixel width — for the same reason `dx` is one.
       *
       * `to` is measured in the commit that renders the task route, and the
       * layout is not final at that point: `App` collapses the global sidebar
       * when a task opens, and that rail animates 276px → 52px over 300ms, so
       * the workspace keeps widening for the whole first half of this
       * animation. A pinned `width: ${toWidth}px` freezes the composer at the
       * pre-collapse size — 98px too narrow at 1600px — and the 470ms cleanup
       * then snaps it out to its real width. That was the visible glitch, and
       * it only showed on the first open of a session because every later one
       * measured an already-collapsed rail.
       *
       * `calc(100% + var(--spark-live-dw))` sidesteps the stale measurement
       * instead of trying to predict it: `100%` tracks the anchor live while
       * the delta decays to zero, so the start is exactly the old width, the
       * end is exactly whatever the settled layout says, and nothing has to be
       * measured a second time. The transform already worked this way, which is
       * why the slide was right while the resize was wrong.
       */
      if (element === sharedComposerHost) element.style.setProperty('--spark-live-dw', `${dw}px`);
      void element.offsetWidth;
      requestAnimationFrame(() => {
        element.style.transition = 'transform 450ms cubic-bezier(0.2, 0, 0, 1), --spark-live-dw 450ms cubic-bezier(0.2, 0, 0, 1)';
        element.style.setProperty('--spark-live-dx', '0px');
        element.style.setProperty('--spark-live-dy', '0px');
        if (element === sharedComposerHost) element.style.setProperty('--spark-live-dw', '0px');
      });
      window.setTimeout(() => {
        element.style.transition = '';
        element.style.removeProperty('--spark-live-dx');
        element.style.removeProperty('--spark-live-dy');
        if (element === sharedComposerHost) element.style.removeProperty('--spark-live-dw');
      }, 470);
    };

    const composerFrom = sharedComposerHost?.getBoundingClientRect();
    const glowFrom = sharedGlowHost?.getBoundingClientRect();
    const taskListFrom = workspaceShellRef.current?.querySelector<HTMLElement>(
      '[role="list"][aria-label="Task list"]',
    )?.getBoundingClientRect();
    const taskFilterFrom = workspaceShellRef.current?.querySelector<HTMLElement>(
      '[data-spark-task-filter]',
    )?.getBoundingClientRect();

    try {
      transitionDocument.startViewTransition(() => {
        flushSync(navigate);
        attachSharedComposer();
        attachSharedGlow();
        liveMove(sharedComposerHost, composerFrom);
        liveMove(sharedGlowHost, glowFrom);
        liveMove(
          workspaceShellRef.current?.querySelector<HTMLElement>('[role="list"][aria-label="Task list"]') ?? null,
          taskListFrom,
          false,
        );
        liveMove(
          workspaceShellRef.current?.querySelector<HTMLElement>('[data-spark-task-filter]') ?? null,
          taskFilterFrom,
          false,
        );
      });
    } catch {
      // A second click can arrive while Chrome is finishing the previous
      // transition. The route must still change if that happens.
      navigate();
    }
  };

  const openTaskWithTransition = (taskId: string) => {
    // The detail shell is already mounted when switching tasks from its list.
    // Keep that shell and the adjacent Progress card stationary; the full
    // workspace slide is only for entering detail from the task-list route.
    if (location.page === 'task') {
      /*
       * Load the body *before* the route changes, for the same one-pass reason
       * the entering path below gives — this branch used to skip it and get the
       * "Loading task…" frame anyway.
       *
       * Keeping the shell mounted is the whole point of this branch, and the
       * loading frame defeated it: that tree is not the detail, so React
       * unmounted `SparkTaskDetail` and rebuilt it a microtask later. Two
       * entrance animations replay on a rebuild — the split root's own wide
       * glow (`.spark-task-detail::before`, which fades from nothing and reads
       * as the glow dimming on every switch) and the shared composer glow,
       * which gets re-parented into the newly built anchor.
       */
      ensureSparkTaskBodyLoaded(taskId);
      goToSparkTask(taskId);
      return;
    }
    /*
     * The body read happens inside the same `flushSync` as the navigation, so
     * the detail route renders in one pass. Left to its own effect it resolves a
     * microtask later, and the frame in between renders the "Loading task…"
     * branch below — a tree with no composer anchor, which detaches the shared
     * prompt box exactly when `liveMove` measures its destination. That is why a
     * task's first open used to animate the prompt box toward a zero width and
     * then snap; every later open skipped the branch and looked right.
     */
    transitionTaskNavigation(() => {
      ensureSparkTaskBodyLoaded(taskId);
      goToSparkTask(taskId);
    });
  };

  const closeTaskWithTransition = () => {
    transitionTaskNavigation(goToAllSparkTasks);
  };

  const submitSharedNewTask = async (rawPrompt: string, files: File[], tools: string[]) => {
    const prompt = rawPrompt.trim();
    if (!prompt || sharedComposerSubmitting) return;
    const sourceRoute = locationKey;
    setSharedComposerSubmitting(true);
    setSharedComposerError('');
    const submissionScope = getActiveSparkStorageScope();
    let attachments: SparkTaskAttachment[] = [];
    try {
      validateSparkAttachmentFiles(files);
      attachments = await createSparkTaskAttachments(files, submissionScope);
      const stillOnSourceRoute = sharedComposerRouteRef.current === sourceRoute;
      if (getActiveSparkStorageScope() !== submissionScope || !stillOnSourceRoute) {
        await deleteSparkAttachmentPayloads(attachments.map((attachment) => attachment.id), submissionScope).catch(() => undefined);
        return;
      }
      createTaskWithTransition(prompt, attachments, tools);
    } catch (error) {
      if (attachments.length) {
        await deleteSparkAttachmentPayloads(attachments.map((attachment) => attachment.id), submissionScope).catch(() => undefined);
      }
      setSharedComposerError(error instanceof Error ? error.message : 'One or more files could not be prepared.');
    } finally {
      setSharedComposerSubmitting(false);
    }
  };

  const createTaskWithTransition = (
    prompt: string,
    attachments?: SparkTaskAttachment[],
    tools?: string[],
  ) => {
    transitionTaskNavigation(() => createTask(prompt, attachments, tools));
  };

  /* At 960px and below every Spark page carries Gemini's `remy-badges` Beta label in the
   * top-right corner, as the home page does at every width — the editors included. */
  const compactBetaBadge = isCompact ? (
    <div className="spark-top-controls" aria-label="Spark release information">
      <span className="spark-beta-label">Beta</span>
    </div>
  ) : null;

  /* The page on show, and Bots beside it once opened (`isDotsShown`): each in a layer of its own,
   * the one not on show hidden, so neither is built again when the user goes back to it. */
  const withBots = (page: React.ReactNode) => (
    <>
      {page !== null && (
        <div key="spark" style={isDotsShown ? KEPT_PAGE_STYLE : SHOWN_PAGE_STYLE} inert={isDotsShown} aria-hidden={isDotsShown || undefined}>
          {page}
        </div>
      )}
      {dotsOpenedRef.current && (
        <div key="bots" style={isDotsShown ? SHOWN_PAGE_STYLE : KEPT_PAGE_STYLE} inert={!isDotsShown} aria-hidden={!isDotsShown || undefined}>
          {compactBetaBadge}
          <SparkDotsPage
            dotId={shownDotIdRef.current}
            modelConfig={modelConfig}
            selectedModelId={selectedModelId}
            setSelectedModelId={setSelectedModelId}
          />
        </div>
      )}
    </>
  );

  const wrapConnectedPage = (content: React.ReactNode) => withBots(
    <div
      ref={workspaceShellRef}
      className="spark-connected-surface"
      style={sparkAccentVars(workspaceColor)}
    >
      {content}
      {sharedGlowHost && createPortal(null, sharedGlowHost)}
      {sharedComposerHost && createPortal(
        <>
          <SparkComposer
            composerRef={sharedComposerRef}
            draftKey="spark:new-task"
            onSubmitFiles={submitSharedNewTask}
            disabled={sharedComposerSubmitting}
            /* Gemini's narrow task list asks "Describe task", without the article. */
            placeholder={isCompact && location.page === 'all-tasks' ? 'Describe task' : undefined}
            modelConfig={modelConfig}
            selectedModelId={selectedModelId}
            setSelectedModelId={setSelectedModelId}
            workspaceColor={workspaceColor}
            leadingChip={sharedFolderChip}
          />
          {sharedComposerError && (
            <p className="spark-composer-host__error" role="alert">{sharedComposerError}</p>
          )}
        </>,
        sharedComposerHost,
      )}
    </div>
  );

  if (location.page === 'task' && task && task.bodyLoaded === false) {
    return wrapConnectedPage(
      <div className="spark-connected-loading" aria-live="polite">
        Loading task...
      </div>,
    );
  }

  if (location.page === 'task' && task) {
    return wrapConnectedPage(
      <SparkTaskDetail
        task={task}
        tasks={orderedTasks}
        schedule={taskSchedule}
        onOpenTask={openTaskWithTransition}
        onBack={closeTaskWithTransition}
        onRenameTask={renameSparkTask}
        onDeleteTask={deleteTaskWithAttachments}
        onTogglePin={toggleSparkTaskPinned}
        onEditMessage={editSparkMessage}
        onSubmitFollowUp={submitFollowUp}
        onStopTask={stopTask}
        onResponseReactionChange={changeResponseReaction}
        onRetryTask={retryTask}
        onRetryTurn={retryTurn}
        modelConfig={modelConfig}
        selectedModelId={selectedModelId}
        setSelectedModelId={setSelectedModelId}
        onRespondToBrowserRequest={respondToBrowserRequest}
      />,
    );
  }

  if (location.page === 'all-tasks') {
    return wrapConnectedPage(
      <SparkAllTasks
        tasks={orderedTasks}
        onOpenTask={openTaskWithTransition}
        onRenameTask={renameSparkTask}
        onTogglePin={toggleSparkTaskPinned}
        onDeleteTask={deleteTaskWithAttachments}
      />,
    );
  }

  if (location.page === 'schedule-editor') {
    return withBots(
      <>
      {compactBetaBadge}
      <SparkScheduleEditor
        recordKey={schedule?.id ?? 'new-schedule'}
        isEditing={Boolean(schedule)}
        initialDraft={schedule ? {
          title: schedule.title,
          // The old editor knows only these two; the Scheduled tab edits the rest.
          frequency: schedule.frequency === 'Weekly' ? 'Weekly' : 'Daily',
          weekdays: schedule.weekdays as SparkScheduleWeekday[],
          time: schedule.time,
          instructions: schedule.instructions,
          enabled: schedule.enabled,
        } : undefined}
        onBack={() => closeEditor('schedule-editor', 'schedules')}
        onAskGemini={askGeminiForSchedule}
        onDelete={schedule ? () => {
          deleteSparkSchedule(schedule.id);
          closeEditor('schedule-editor', 'schedules');
        } : undefined}
        onLearnMore={() => window.open('https://support.google.com/gemini?p=scheduled_actions', '_blank', 'noopener,noreferrer')}
        onSubmit={(draft) => {
          const input = {
            title: draft.title,
            frequency: draft.frequency,
            weekdays: draft.weekdays,
            time: draft.time,
            instructions: draft.instructions,
            enabled: draft.enabled,
            taskId: schedule?.taskId,
            lastRunLabel: schedule?.lastRunLabel,
            lastRunAt: schedule?.lastRunAt,
            nextRunAt: getNextScheduleRunAt(draft),
          };
          if (schedule) {
            updateSparkSchedule(schedule.id, input);
          } else {
            createSparkSchedule(input);
          }
          closeEditor('schedule-editor', 'schedules');
        }}
      />
      </>
    );
  }

  if (location.page === 'skill-editor') {
    const recommended = location.template ? recommendedSkillByTitle(location.template.trim()) : undefined;
    // A recommended card opens the editor already holding Gemini's skill, ready to create.
    const templateDraft = recommended ? {
      name: recommended.name,
      description: recommended.description,
      instructions: recommended.instructions,
      source: 'recommended' as const,
    } : undefined;

    const uploadDraft = location.mode === 'upload' ? uploadedSkillDraft : null;

    // No Beta badge here: Gemini's skill editor covers `remy-badges` with its own header.
    return withBots(
      <SparkSkillEditor
        recordKey={skill?.id ?? `new-skill:${location.mode}:${location.template ?? ''}`}
        mode={location.mode === 'recommended' ? 'recommended' : location.mode}
        isEditing={Boolean(skill)}
        initialDraft={skill ? {
          name: skill.name,
          description: skill.description,
          instructions: skill.instructions,
          source: skill.source,
          fileName: skill.fileName,
        } : uploadDraft ?? templateDraft}
        onBack={() => {
          if (location.mode === 'upload') setUploadedSkillDraft(null);
          closeEditor('skill-editor', 'skills');
        }}
        onAskGemini={askGeminiForSkill}
        onDelete={skill ? () => {
          deleteSparkSkill(skill.id);
          closeEditor('skill-editor', 'skills');
        } : undefined}
        onLearnMore={() => window.open('https://support.google.com/gemini?p=skills', '_blank', 'noopener,noreferrer')}
        onSubmit={(draft) => {
          if (skill) updateSparkSkill(skill.id, draft);
          else createSparkSkill(draft);
          if (location.mode === 'upload') setUploadedSkillDraft(null);
          closeEditor('skill-editor', 'skills');
        }}
      />
    );
  }

  if (location.page === 'schedules') {
    return withBots(
      <>
      {compactBetaBadge}
      <SchedulesPage
        isLoading={isCustomiseLoading}
        schedules={schedules}
        onCreateManually={() => goToSparkScheduleEditor()}
        onCreateWithGemini={() => createSeededTask(SCHEDULE_SEED_PROMPT, SCHEDULE_SEED_REPLY, SCHEDULE_SEED_TITLE)}
        onDeleteSchedule={deleteSparkSchedule}
        onScheduleEnabledChange={changeScheduleEnabled}
        onLearnMore={() => window.open('https://support.google.com/gemini?p=scheduled_actions', '_blank', 'noopener,noreferrer')}
        onOpenSchedule={goToSparkScheduleEditor}
      />
      </>
    );
  }

  if (location.page === 'skills') {
    return withBots(
      <>
      {compactBetaBadge}
      <SkillsPage
        isLoading={isCustomiseLoading}
        skills={skills}
        onCreateManually={() => goToSparkSkillEditor('manual')}
        onCreateWithGemini={() => requestSeededChat({ prompt: SKILL_SEED_PROMPT, reply: SKILL_SEED_REPLY })}
        onDeleteSkill={deleteSparkSkill}
        onLearnMore={() => window.open('https://support.google.com/gemini?p=skills', '_blank', 'noopener,noreferrer')}
        onOpenSkill={(skillId) => goToSparkSkillEditor('manual', { skillId })}
        onEditSkillWithGemini={(skillId) => goToSparkSkillEditor('gemini', { skillId })}
        onUseSkill={(skill) => {
          setSparkInitialPrompt(`/${skill.name}`);
          goToAllSparkTasks();
        }}
        onReplaceSkill={replaceSkill}
        onToggleSkill={(skillId, enabled) => setSparkSkillEnabled(skillId, enabled)}
        onRecommendedSkillSelect={(template) => goToSparkSkillEditor('recommended', { template })}
        onUploadSkill={async (files, onStatus) => {
          const draft = await importSkill(files, onStatus);
          await new Promise((resolve) => window.setTimeout(resolve, 500));
          setUploadedSkillDraft(draft);
          goToSparkSkillEditor('upload');
        }}
      />
      </>
    );
  }

  if (location.page === 'pets' && isDesktopApp()) {
    return withBots(
      <>
      {compactBetaBadge}
      <React.Suspense fallback={null}>
        <PetsPage />
      </React.Suspense>
      </>
    );
  }

  // Bots on show before any other Spark page has been: Bots alone.
  if (location.page === 'dots') return withBots(null);

  if (location.page === 'pages') {
    return withBots(
      <>
      {compactBetaBadge}
      <React.Suspense fallback={null}>
        <SparkPagesPage path={location.path} />
      </React.Suspense>
      </>
    );
  }

  if (location.page === 'apps') {
    return withBots(
      <>
      {compactBetaBadge}
      <ConnectedAppsPage
        connections={connections}
        customApps={customApps}
        onAddCustomApp={(url) => Boolean(createSparkCustomApp({ name: '', url }))}
        onConnectionChange={setSparkAppConnection}
        onCustomAppConnectionChange={setSparkCustomAppConnected}
        onDeleteCustomApp={deleteSparkCustomApp}
        onPhotosSettings={() => window.open('https://photos.google.com/settings', '_blank', 'noopener,noreferrer')}
        onPromptSelect={(prompt, appId) => createTask(prompt, [], [`app:${appId}`])}
      />
      </>
    );
  }

  return withBots(
    <SparkHome
      onOpenChat={onOpenChat}
      tasks={orderedTasks.slice(0, 3)}
      onSubmitTask={createTask}
      onOpenTask={goToSparkTask}
      onViewAllTasks={goToAllSparkTasks}
      onOpenWhatsNew={() => window.open('https://gemini.google.com/updates', '_blank', 'noopener,noreferrer')}
      onSuggestedSelect={() => undefined}
      modelConfig={modelConfig}
      selectedModelId={selectedModelId}
      setSelectedModelId={setSelectedModelId}
      onTogglePinTask={toggleSparkTaskPinned}
      onDeleteTask={deleteSparkTask}
      onRenameTask={renameSparkTask}
      workspaceColor={workspaceColor}
    />
  );
};

export const sparkWorkspaceNavigation = {
  home: goToSparkHome,
  tasks: goToAllSparkTasks,
  schedules: goToSparkSchedules,
  skills: goToSparkSkills,
  apps: goToSparkApps,
};

export default SparkWorkspace;
