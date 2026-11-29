import React, { useEffect, useRef, useState } from 'react';
import { useStore } from '@nanostores/react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@willow/auth/AuthContext';
import { useUserDataContext } from '@willow/auth/UserDataContext';
import { useLocalFS } from '@willow/storage/local-fs/LocalFSContext';
import { resolveChatModel } from '@willow/chat/chat-model';
import { ChatStartControls } from '@willow/chat/ChatStartControls';
import { useCompactViewport } from '@willow/chat/use-compact-viewport';
import { InputBar, type Attachment } from '@willow/chat/composer/Composer';
import { TasksIntro } from './TasksIntro';
import { taskSuggestions } from './task-suggestions';
import { getTask, submitTask, taskRun, tasksVersion } from './tasks-store';
import './Tasks.css';

const TaskSession = React.lazy(() => import('./TaskSession'));

interface TasksProps {
  modelConfig: any;
  selectedModelId: string;
  setSelectedModelId: (id: string) => void;
  onChat: () => void;
  onOpenSettings: () => void;
}

export default function TasksPage(props: TasksProps) {
  const { chatScopeId } = useLocalFS();
  return <TaskWorkspace key={chatScopeId} scope={chatScopeId} {...props} />;
}

function TaskWorkspace({ scope, modelConfig, selectedModelId, setSelectedModelId, onChat, onOpenSettings }: TasksProps & { scope: string }) {
  const { user, workspaceColor } = useAuth();
  const { apiKeys } = useUserDataContext();
  const navigate = useNavigate();
  const id = useLocation().pathname.split('/')[2];
  const startedThread = useRef<string | undefined>(undefined);
  const introKey = `willow:tasks:${encodeURIComponent(scope)}:started`;
  const [started, setStarted] = useState(() => localStorage.getItem(introKey) === '1');
  const [error, setError] = useState('');
  const home = useRef<HTMLDivElement>(null);
  const compact = useCompactViewport();
  useStore(tasksVersion);
  const thread = id ? getTask(scope, id) : null;
  const run = id ? taskRun(scope, id) : null;
  useEffect(() => {
    setError('');
    if (startedThread.current !== id) startedThread.current = undefined;
  }, [id]);

  const send = async (text: string, attachments: Attachment[] = []) => {
    const model = resolveChatModel({ modelConfig, selectedModelId, apiKeys });
    if (!model.apiKey) { onOpenSettings(); return; }
    const taskId = id || crypto.randomUUID();
    try {
      setError('');
      const promise = submitTask(scope, taskId, text, { ...model, apiKey: model.apiKey, label: model.modelLabel }, attachments, () => {
        if (!id) {
          startedThread.current = taskId;
          navigate(`/tasks/${taskId}`);
        }
      });
      await promise;
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
  };
  if (!user && !started && !id) return <TasksIntro onStart={() => {
    localStorage.setItem(introKey, '1'); setStarted(true);
  }} onClose={onChat} />;
  const composer = <InputBar key={id || 'new'} currentMode="chat" onModeChange={() => {}} chatVariant sparkMode docked={!!id} conversation={!!id} showDisclaimer={!!id}
    modelConfig={modelConfig} selectedModelId={selectedModelId} setSelectedModelId={setSelectedModelId}
    workspaceColor={workspaceColor} draftKey={`tasks:${scope}:${id || 'new'}`} placeholder={id ? 'Ask a follow-up' : compact ? 'Describe task' : 'Describe a task'}
    isGenerating={!!run} onStopGenerating={() => run?.controller.abort()} onAuthRequired={onOpenSettings}
    onSubmit={(text, _mode, attachments) => { void send(text, attachments); }} />;
  if (id) return <TaskSession key={id} id={id} scope={scope} thread={thread} run={run}
    startedHere={startedThread.current === id}
    composer={composer} error={error} setError={setError} />;
  return (
    <section className="tasks-workspace tasks-landing" aria-label="Tasks">
      <div ref={home} className="tasks-home">
        <div className="tasks-home-greeting"><h1>Send any task my way</h1></div>
        <div className="tasks-home-input">
          {composer}
          <ChatStartControls mode="task" suggestions={taskSuggestions} scrollerRef={home} onTask={onChat} onSend={text => { void send(text); }} />
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
