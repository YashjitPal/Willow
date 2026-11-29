import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useCompactViewport } from '@willow/chat/use-compact-viewport';
import { ResponseActions } from '@willow/chat/ChatResponseChrome';
import { UserMessageBubble } from '@willow/chat/UserMessageBubble';
import { showCopyToast } from '@willow/ui/copy-toast-store';
import { StreamingMarkdown } from '@willow/ui/StreamingMarkdown';
import { animateTurnEntrance } from '@willow/ui/turn-entrance';
import { TaskTimeline, TaskProgressPanel, TaskStatusFooter } from './TaskProgress';
import { TaskConversationMenu } from './TaskConversationMenu';
import { initialProgress, progressStatus, savedReplyProgress } from './task-progress';
import { setTaskReaction, type getTask, type taskRun, type TaskThread } from './tasks-store';
import './TaskSession.css';

interface SessionProps {
  id: string;
  scope: string;
  thread: ReturnType<typeof getTask>;
  run: ReturnType<typeof taskRun>;
  startedHere: boolean;
  composer: React.ReactNode;
  error: string;
  setError: (error: string) => void;
}

export default function TaskSession({ id, scope, thread, run, startedHere, composer, error, setError }: SessionProps) {
  const navigate = useNavigate();
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const footer = useRef<HTMLDivElement>(null);
  const latestTurn = useRef<HTMLDivElement>(null);
  const compact = useCompactViewport();
  const [panelOpen, setPanelOpen] = useState(false);
  const pill = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const dock = footer.current;
    const scroller = scroll.current;
    if (!dock || !scroller) return;
    const measure = () => {
      scroller.style.setProperty('--chat-footer-height', `${dock.offsetHeight}px`);
      scroller.style.setProperty('--task-reading-height', `${scroller.clientHeight - dock.offsetHeight}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(dock);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [!!thread]);
  const closePanel = useCallback(() => {
    setPanelOpen(false);
    requestAnimationFrame(() => pill.current?.focus({ preventScroll: true }));
  }, []);
  const [listening, setListening] = useState<number | null>(null);
  // A fast first answer can already be saved while this session's lazy import is pending.
  const [initialHistoryLength] = useState(() => startedHere ? 0 : thread?.messages.length ?? 0);
  const [revealed, setRevealed] = useState(-1);
  useEffect(() => () => { window.speechSynthesis?.cancel(); }, [id]);
  const lastReply = thread?.messages.filter(message => message.role === 'assistant').at(-1);
  const messages: TaskThread['messages'] = thread?.messages ?? [];
  const turns: { start: number; messages: TaskThread['messages'] }[] = [];
  for (const [index, message] of messages.entries()) {
    if (message.role === 'user' || !turns.length) turns.push({ start: index, messages: [] });
    turns[turns.length - 1].messages.push(message);
  }
  const latest = turns.at(-1);
  if (latest && run) latest.messages.push({ role: 'assistant', content: run.text, progress: run.progress });
  const latestStart = latest?.start;
  useLayoutEffect(() => {
    const turn = latestTurn.current;
    const scroller = scroll.current;
    const dock = footer.current;
    if (!turn || !scroller || !dock || latestStart === undefined) return;
    const target = () => turn.offsetTop - parseFloat(getComputedStyle(turn).scrollMarginTop);
    const fresh = latestStart >= initialHistoryLength;
    if (!fresh) {
      // Earlier replies can rewrap as their fonts load. Keep the reopened
      // prompt aligned during initial layout, until the reader takes control.
      const settle = () => { scroller.scrollTop = target(); };
      settle();
      const observer = new ResizeObserver(settle);
      observer.observe(turn.parentElement!);
      const frame = requestAnimationFrame(settle);
      const stop = () => {
        observer.disconnect();
        cancelAnimationFrame(frame);
        for (const event of inputs) scroller.removeEventListener(event, stop);
      };
      const inputs = ['wheel', 'pointerdown', 'touchstart', 'keydown'];
      for (const event of inputs) scroller.addEventListener(event, stop, { passive: true });
      return stop;
    }
    if (latestStart === 0 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      scroller.scrollTop = target();
      return;
    }
    const lift = Math.round(scroller.clientHeight - dock.offsetHeight - (turn.offsetTop - scroller.scrollTop));
    if (lift <= 0) {
      scroller.scrollTo({ top: target(), behavior: 'smooth' });
      return;
    }
    return animateTurnEntrance(scroller, [turn], target, lift);
  }, [latestStart, initialHistoryLength]);
  const progress = run?.progress ?? (thread?.error && thread.messages.at(-1)?.role === 'user'
    ? savedReplyProgress({}, thread.error)
    : lastReply ? savedReplyProgress(lastReply, thread?.error) : initialProgress());
  return (
    <section className="tasks-workspace tasks-thread" data-panel-open={panelOpen && !compact} aria-label="Tasks">
      <div className="tasks-conversation" key={id}>
      {thread && !panelOpen && <header className="tasks-thread-actions">
        {(run || lastReply || thread.error) && <button type="button" ref={pill} className="tasks-status-pill" aria-label={`Show progress: ${progressStatus(progress)}`} aria-expanded={panelOpen}
          onClick={() => setPanelOpen(true)}>{run && !progress.title && !progress.plan.length ? 'Getting started' : progressStatus(progress)}</button>}
        <TaskConversationMenu thread={thread} scope={scope} onDelete={() => navigate('/tasks', { replace: true })} onError={setError} />
      </header>}
      <div className="tasks-messages gemini-chat-scrollbar willow-chat-thread-scroller" ref={scroll}>
        <div className="tasks-transcript">
        {!thread && <p>Task unavailable. <Link to="/tasks">Back to tasks</Link></p>}
        {thread && turns.map(turn => <div key={turn.start} className="tasks-turn" ref={turn === latest ? latestTurn : undefined}
          data-first-send={startedHere && turn.start === 0 || undefined}>
        {turn.messages.map((message, index) => {
          const i = turn.start + index;
          const streaming = !!run && i === messages.length;
          const reveal = i >= initialHistoryLength && i > revealed;
          const showActions = !streaming && (!message.content || !reveal);
          return <div key={i} className={`tasks-message tasks-${message.role}`}>
          {message.role === 'user' ? <>{message.files?.map(f => <span className="tasks-attached-file" key={f.id}>{f.name}</span>)}{message.content && <UserMessageBubble content={message.content} />}</> : <>
            {(message.progress || message.summary) && <TaskTimeline progress={savedReplyProgress(message, i === thread.messages.length - 1 ? thread.error : undefined)} />}
            {message.content && <StreamingMarkdown text={message.content} isStreaming={streaming} animate={reveal} reveal={reveal}
              onRevealComplete={() => { if (!streaming && reveal) setRevealed(previous => Math.max(previous, i)); }} />}
            {message.progress?.error && <p role="alert">{message.progress.error}</p>}
            {showActions && <TaskStatusFooter progress={savedReplyProgress(message, i === thread.messages.length - 1 ? thread.error : undefined)} />}
            {showActions && message.content && <ResponseActions reaction={message.reaction ?? null} listening={listening === i} compact={compact}
              taskActions={{
                exportToDocs: async () => {
                  const { exportCanvasToDocs } = await import('@willow/chat/canvas/canvas-view');
                  await exportCanvasToDocs({ title: thread.title }, message.content);
                },
                draftInGmail: () => {
                  const url = new URL('https://mail.google.com/mail/');
                  url.search = new URLSearchParams({ view: 'cm', fs: '1', su: thread.title, body: message.content }).toString();
                  window.open(url.href, '_blank', 'noopener,noreferrer');
                },
              }}
              canRedo={false} canShowThinking={false} canShowSources={false}
              onLike={() => setTaskReaction(scope, id, i, 'like')} onDislike={() => setTaskReaction(scope, id, i, 'dislike')}
              onCopy={() => { void navigator.clipboard.writeText(message.content).then(() => showCopyToast('Copied to clipboard'), () => setError('Could not copy the reply.')); }}
              onListen={() => {
                window.speechSynthesis?.cancel();
                if (listening === i || !window.speechSynthesis) { setListening(null); return; }
                const utterance = new SpeechSynthesisUtterance(message.content);
                utterance.onend = utterance.onerror = () => setListening(null);
                setListening(i);
                window.speechSynthesis.speak(utterance);
              }}
              onRedo={() => {}} onShowThinking={() => {}} onShowSources={() => {}} />}
          </>}
        </div>;
        })}
        {turn === latest && <>
        {thread.error && <p role="status">{thread.error}</p>}
        {thread?.files?.map(name => <button type="button" className="tasks-file" key={name} onClick={async () => {
          const { readTasksWorkspaceFile } = await import('./harness/workspace/workspace');
          const text = await readTasksWorkspaceFile(encodeURIComponent(scope), name, id);
          if (text !== null) setFile({ name, text }); else setError('This file is unavailable.');
        }}>{name}</button>)}
        {file && <section className="tasks-file-preview"><button onClick={() => setFile(null)}>Close file</button><pre>{file.text}</pre></section>}
        </>}
        </div>)}
        </div>
      </div>
      {thread && <div ref={footer} className="tasks-composer-dock willow-chat-composer-overlay">{composer}</div>}
      </div>
      <TaskProgressPanel open={panelOpen && !!thread} progress={progress} compact={compact} onClose={closePanel} />
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
