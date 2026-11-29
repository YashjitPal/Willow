import { atom } from 'nanostores';
import type { ChatMessage } from '@willow/ai/chat';
import type { ComposerAttachment } from '@willow/core/attachments';
import { createTaskAttachments, deleteTaskAttachmentPayloads, resolveTaskAttachments, type TaskAttachment } from './task-attachments';
import { initialProgress, taskProgressEvent, type TaskProgress } from './task-progress';
import type { TasksHarnessOptions } from './harness/tasks-harness';
import type { TasksThreadGoal } from './harness/runtime/goal';

export interface TaskThread {
  id: string;
  title: string;
  updated: number;
  pinned?: boolean;
  messages: (ChatMessage & { files?: TaskAttachment[]; progress?: TaskProgress; summary?: string; complete?: boolean; reaction?: 'like' | 'dislike' | null })[];
  goal?: TasksThreadGoal | null;
  files?: string[];
  error?: string;
}

const prefix = (scope: string) => `willow:tasks:${encodeURIComponent(scope)}:thread:`;
const threadKey = (scope: string, id: string) => prefix(scope) + id;
export const tasksVersion = atom(0);
export const taskHistoryVersion = atom(0);
const changed = () => tasksVersion.set(tasksVersion.get() + 1);
const historyChanged = () => { taskHistoryVersion.set(taskHistoryVersion.get() + 1); changed(); };
interface LiveTurn { controller: AbortController; text: string; progress: TaskProgress }
const running = new Map<string, LiveTurn>();

export function getTask(scope: string, id: string): TaskThread | null {
  const raw = localStorage.getItem(threadKey(scope, id));
  if (!raw) return null;
  try {
    const thread: TaskThread = JSON.parse(raw);
    return thread.id === id && Array.isArray(thread.messages) ? thread : null;
  } catch { return null; }
}

export function listTasks(scope: string): TaskThread[] {
  const start = prefix(scope);
  return Object.keys(localStorage).filter(key => key.startsWith(start))
    .map(key => getTask(scope, key.slice(start.length))).filter((task): task is TaskThread => !!task)
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updated - a.updated);
}

function save(scope: string, thread: TaskThread) {
  localStorage.setItem(threadKey(scope, thread.id), JSON.stringify(thread));
  historyChanged();
}

if (typeof window !== 'undefined') window.addEventListener('storage', event => {
  if (event.key === null || event.key.startsWith('willow:tasks:')) historyChanged();
});

export const taskRun = (scope: string, id: string) => running.get(threadKey(scope, id));

export function updateTask(scope: string, id: string, patch: Pick<Partial<TaskThread>, 'pinned' | 'title'>) {
  const thread = getTask(scope, id);
  if (thread) save(scope, { ...thread, ...patch });
}

export async function deleteTask(scope: string, id: string) {
  const key = threadKey(scope, id);
  const remove = async () => {
    if (running.has(key)) throw new Error('Stop the task before deleting it.');
    const thread = getTask(scope, id);
    if (!thread) return;
    const { deleteTasksWorkspace } = await import('./harness/workspace/workspace');
    await deleteTasksWorkspace(encodeURIComponent(scope), id);
    await deleteTaskAttachmentPayloads(thread.messages.flatMap(m => m.files?.map(f => f.id) ?? []), scope);
    localStorage.removeItem(key);
    historyChanged();
  };
  if (!navigator.locks) return remove();
  await navigator.locks.request(key, { ifAvailable: true }, async lock => {
    if (!lock) throw new Error('Stop the task before deleting it.');
    await remove();
  });
}

export function setTaskReaction(scope: string, id: string, index: number, reaction: 'like' | 'dislike') {
  const thread = getTask(scope, id);
  const message = thread?.messages[index];
  if (!thread || message?.role !== 'assistant') return;
  message.reaction = message.reaction === reaction ? null : reaction;
  save(scope, thread);
}

export async function submitTask(scope: string, id: string, prompt: string, model: TasksHarnessOptions['model'], attachments: ComposerAttachment[], onStart: () => void) {
  const key = threadKey(scope, id);
  if (running.has(key)) return;
  const execute = async () => {
    const thread: TaskThread = getTask(scope, id) ?? { id, title: prompt || attachments[0]?.name || 'Task', messages: [], updated: Date.now() };
    const files = attachments.map(attachment => {
      if (!attachment.file) throw new Error(`Reattach ${attachment.name} and try again.`);
      return attachment.file;
    });
    const uploaded = await createTaskAttachments(files, scope);
    const savedFiles = uploaded.map(({ data, ...metadata }) => metadata);
    const history = [...thread.messages];
    const run: LiveTurn = { controller: new AbortController(), text: '', progress: initialProgress() };
    thread.messages.push({ role: 'user', content: prompt, files: savedFiles });
    thread.updated = Date.now();
    thread.error = undefined;
    running.set(key, run);
    try {
      save(scope, thread);
      onStart();
      const { runTasksHarnessTurn } = await import('./harness/tasks-harness');
      const { taskCapabilities } = await import('./task-capabilities');
      const result = await runTasksHarnessTurn({
        scope: encodeURIComponent(scope), threadId: id, prompt, model,
        history: await Promise.all(history.filter(message => message.role === 'user' || message.content).map(async message => ({
          role: message.role, content: message.content, attachments: await resolveTaskAttachments(message.files, scope),
        }))),
        attachments: await resolveTaskAttachments(uploaded, scope),
        goal: thread.goal, onGoalChange: goal => { thread.goal = goal; },
        capabilities: await taskCapabilities(scope), askOutsidePlanMode: false,
        signal: run.controller.signal,
        onEvent(event) {
          if (event.type === 'text') run.text += event.chunk;
          else {
            const next = taskProgressEvent(run.progress, event);
            if (next === run.progress) return;
            run.progress = next;
          }
          changed();
        },
      });
      run.text = result.response || run.text;
      run.progress.outcome = run.controller.signal.aborted ? 'cancelled' : result.reason;
      thread.files = Object.keys(result.files);
      if (result.reason === 'error') run.progress.error = result.error || 'The task could not finish.';
    } catch (error) {
      run.progress.outcome = run.controller.signal.aborted ? 'cancelled' : 'error';
      if (run.progress.outcome === 'error') run.progress.error = error instanceof Error ? error.message : String(error);
    } finally {
      const saved = getTask(scope, id);
      running.delete(key);
      if (saved) {
        saved.messages.push({ role: 'assistant', content: run.text, progress: run.progress });
        save(scope, { ...saved, goal: thread.goal, files: thread.files, updated: Date.now() });
      } else changed();
    }
  };
  if (!navigator.locks) return execute();
  await navigator.locks.request(key, { ifAvailable: true }, async lock => {
    if (!lock) throw new Error('This task is running in another tab.');
    await execute();
  });
}
