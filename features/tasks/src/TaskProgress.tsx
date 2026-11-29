import React, { useEffect, useId, useRef, useState } from 'react';
import { useThemeMode } from '@willow/core/theme-mode';
import { GeminiBottomSheet } from '@willow/ui/GeminiBottomSheet';
import { MaterialSymbol } from '@willow/ui/MaterialSymbol';
import { GeminiThinkingVisualizer } from '@willow/chat/GeminiThinkingVisualizer';
import { progressPlan, progressStatus, type TaskProgress } from './task-progress';

export function TaskTimeline({ progress }: { progress: TaskProgress }) {
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const listId = useId();
  const running = !progress.outcome;
  const hasSteps = progress.steps.length > 0;
  const open = hasSteps && (expanded ?? running);
  const ticker = open && expanded === null && running;
  const label = running ? 'Thinking it through…' : progress.title || (hasSteps ? 'Task activity' : '');
  if (!label) return null;
  return <div className="tasks-timeline">
    {hasSteps && !running ? <button type="button" className="tasks-thinking-header" aria-controls={listId} aria-expanded={open}
      onClick={() => setExpanded(!open)}>{label}
      <MaterialSymbol family="luminous" name="chevron_right" size={28} weight={260} roundness={100} />
    </button> : <div className="tasks-thinking-header" role={running ? 'status' : undefined}>
      {running && <GeminiThinkingVisualizer />}{label}
    </div>}
    <div id={listId} className={`tasks-collapse${open ? ' is-open' : ''}${ticker ? ' is-ticker' : ''}`} aria-hidden={!open}>
      <div className="tasks-step-scroll"><ol>
        {progress.steps.map(step => <li key={step.id}><span className="tasks-marker" /><span>{step.text}</span></li>)}
        {progress.outcome && <li className="is-terminal"><span className="tasks-marker">
          <MaterialSymbol family="luminous" name={progress.outcome === 'complete' ? 'check_circle' : 'close'} size={16} weight={330} roundness={100} />
        </span><span>{progressStatus(progress)}</span></li>}
      </ol></div>
    </div>
  </div>;
}

export function TaskStatusFooter({ progress }: { progress: TaskProgress }) {
  if (!progress.outcome) return null;
  return <div className="tasks-complete" role="status" data-outcome={progress.outcome}>
    <MaterialSymbol family="google-symbols" name={progress.outcome === 'complete' ? 'check_circle' : 'close'} size={24}
      variationSettings='"FILL" 1, "GRAD" 0, "ROND" 100, "opsz" 24, "wght" 300' />
    <span>{progressStatus(progress)}</span>
  </div>;
}

interface PanelProps {
  progress: TaskProgress;
  open: boolean;
  compact: boolean;
  onClose: () => void;
}

export function TaskProgressPanel({ progress, open, compact, onClose }: PanelProps) {
  const { isLight } = useThemeMode();
  const [collapsed, setCollapsed] = useState(false);
  const closeButton = useRef<HTMLButtonElement>(null);
  const region = useId();
  useEffect(() => {
    if (!open) return;
    setCollapsed(false);
    // The shared sheet mounts its portal in an effect.
    const frame = requestAnimationFrame(() => closeButton.current?.focus({ preventScroll: true }));
    const handleKey = (event: KeyboardEvent) => {
      if (!compact && event.key === 'Escape') onClose();
      if (!compact || event.key !== 'Tab') return;
      const buttons = closeButton.current?.closest('[role="dialog"]')?.querySelectorAll<HTMLButtonElement>('button');
      if (!buttons?.length) return;
      const first = buttons[0], last = buttons[buttons.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', handleKey);
    return () => { cancelAnimationFrame(frame); document.removeEventListener('keydown', handleKey); };
  }, [open, compact, onClose]);
  const plan = progressPlan(progress);
  const content = <>
    <div className="tasks-panel-close"><button type="button" ref={closeButton} className="tasks-icon-button"
      aria-label="Close panel" title="Close panel" onClick={onClose}>
      <MaterialSymbol name="close" family="luminous" size={24} weight={300} roundness={100} />
    </button></div>
    {compact ? <button type="button" className="tasks-panel-heading" aria-controls={region} aria-expanded={!collapsed}
      onClick={() => setCollapsed(value => !value)}>Progress
      <MaterialSymbol family="luminous" name="expand_more" size={24} weight={300} roundness={100} />
    </button> : <h2 className="tasks-panel-heading">Progress</h2>}
    <ul className="tasks-plan" id={region} hidden={compact && collapsed}>
      {plan.map((step, index) => <li key={index} data-state={step.status}>
        <span className="tasks-plan-marker">{step.status === 'completed'
          ? <MaterialSymbol family="google-symbols" name="check" size={compact ? 12 : 16} weight={500} />
          : <span className={step.status === 'in_progress' && !progress.outcome ? 'tasks-plan-spinner' : 'tasks-plan-pending'} />}</span>
        <span>{step.text}</span>
      </li>)}
      {!plan.length && <li className="tasks-plan-empty">{progress.outcome ? progressStatus(progress) : 'Getting started'}</li>}
    </ul>
  </>;
  if (compact) return <GeminiBottomSheet className="tasks-progress-sheet" label="Progress" isOpen={open} onClose={onClose} isLight={isLight}>
    {content}
  </GeminiBottomSheet>;
  return <div className="tasks-panel-slot" inert={!open} aria-hidden={!open}><aside className="tasks-progress-panel" aria-label="Progress">
    {content}
  </aside></div>;
}
