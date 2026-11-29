import type { HarnessEvent, PlanStep, ToolCall } from './harness/runtime/protocol';

export type TaskOutcome = 'complete' | 'cancelled' | 'error';
export interface TaskProgress {
  title: string;
  steps: { id: string; text: string }[];
  plan: PlanStep[];
  outcome?: TaskOutcome;
  error?: string;
}

export const initialProgress = (): TaskProgress => ({ title: '', steps: [], plan: [] });

export function savedReplyProgress(message: { progress?: TaskProgress; summary?: string; complete?: boolean }, error?: string): TaskProgress {
  if (message.progress) return message.progress;
  // Older threads recorded only a summary and a boolean. Their error belonged to the last turn.
  const outcome = error === 'Stopped.' || (message.complete === false && !error) ? 'cancelled' : error ? 'error' : 'complete';
  return { ...initialProgress(), title: message.summary || '', outcome };
}

function publicCallLabel(call: ToolCall): string {
  switch (call.kind) {
    case 'edit': return `Editing ${call.path}`;
    case 'create': return `Creating ${call.path}`;
    case 'delete': return `Deleting ${call.path}`;
    case 'list': return `Listing ${call.path}`;
    case 'read': return `Reading ${call.path}`;
    case 'search': return `Searching for ${call.query}`;
    case 'web_search': return call.query ? `Searching the web for ${call.query}` : 'Searching the web';
    case 'command': return 'Running a command';
    case 'code_execution': return 'Running code';
    case 'computer': return call.title || call.objective;
    case 'mcp': return call.title || call.tool;
    case 'app': return call.title || call.action;
    case 'skill': return `Using ${call.skill}`;
    case 'dependency': return `Installing ${call.name}`;
    default: return '';
  }
}

export function taskProgressEvent(progress: TaskProgress, event: HarnessEvent): TaskProgress {
  switch (event.type) {
    case 'work-title':
      return { ...progress, title: event.title };
    case 'work-log': {
      const text = event.text.trim();
      if (!text || progress.steps.at(-1)?.text === text) return progress;
      return { ...progress, steps: [...progress.steps, { id: `log:${progress.steps.length}`, text }] };
    }
    case 'call-start': {
      if (event.call.kind === 'plan') return { ...progress, plan: event.call.steps };
      const text = publicCallLabel(event.call);
      if (!text) return progress;
      return { ...progress, steps: [...progress.steps, { id: event.call.id, text }] };
    }
    case 'call-progress':
    case 'call-end': {
      const { patch } = event;
      if ('steps' in patch && patch.steps) return { ...progress, plan: patch.steps };
      if ('title' in patch && patch.title && progress.steps.some(step => step.id === event.id)) {
        return { ...progress, steps: progress.steps.map(step => step.id === event.id ? { ...step, text: patch.title! } : step) };
      }
      return progress;
    }
    default: return progress;
  }
}

export function progressPlan(progress: TaskProgress): PlanStep[] {
  if (progress.plan.length) return progress.plan;
  if (!progress.title) return [];
  return [{ text: progress.title, status: progress.outcome === 'complete' ? 'completed' : progress.outcome ? 'pending' : 'in_progress' }];
}

export function progressStatus(progress: TaskProgress): string {
  switch (progress.outcome) {
    case 'complete': return 'Complete';
    case 'cancelled': return 'Stopped';
    case 'error': return 'Failed';
    default: return 'In progress';
  }
}
