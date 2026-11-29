import React, { useEffect, useRef, useState } from 'react';
import { GeminiDialog, GeminiDialogPill, GeminiOutlinedField } from '@willow/ui/GeminiDialog';
import { MaterialSymbol } from '@willow/ui/MaterialSymbol';
import { deleteTask, updateTask, type TaskThread } from './tasks-store';

export function TaskConversationMenu({ thread, scope, onDelete, onError }: {
  thread: TaskThread; scope: string; onDelete: () => void; onError: (message: string) => void;
}) {
  const [menu, setMenu] = useState(false);
  const [dialog, setDialog] = useState<'Rename' | 'Delete' | null>(null);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const closeMenu = () => { setMenu(false); trigger.current?.focus(); };
  const closeDialog = () => { setDialog(null); trigger.current?.focus(); };
  useEffect(() => {
    if (menu) menuRef.current?.querySelector('button')?.focus();
  }, [menu]);
  const rename = () => {
    if (!title.trim() || title.trim() === thread.title) return;
    updateTask(scope, thread.id, { title: title.trim() });
    closeDialog();
  };
  const remove = async () => {
    setBusy(true);
    try { await deleteTask(scope, thread.id); onDelete(); }
    catch (error) { onError(error instanceof Error ? error.message : String(error)); closeDialog(); }
    finally { setBusy(false); }
  };
  return <div className="tasks-conversation-menu">
    <button type="button" className="tasks-icon-button" ref={trigger} aria-label="Open menu for conversation actions."
      aria-expanded={menu} aria-haspopup="menu" onClick={() => setMenu(!menu)}>
      <MaterialSymbol name="more_vert" family="luminous" size={24} weight={300} roundness={100} />
    </button>
    {menu && <>
      <div className="tasks-menu-backdrop" onClick={closeMenu} />
      <div role="menu" ref={menuRef} className="tasks-menu-items" aria-label="Conversation actions"
        onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setMenu(false); }}
        onKeyDown={event => {
          if (event.key === 'Escape') { event.preventDefault(); closeMenu(); }
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
            const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
            buttons[(index + (event.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length].focus();
          }
        }}>
        {(['Pin', 'Rename', 'Delete'] as const).map(action => <button type="button" role="menuitem" key={action} onClick={() => {
          closeMenu();
          if (action === 'Pin') updateTask(scope, thread.id, { pinned: !thread.pinned });
          else { setTitle(thread.title); setDialog(action); }
        }}>
          <MaterialSymbol family="luminous" name={action === 'Rename' ? 'edit' : action === 'Delete' ? 'delete' : thread.pinned ? 'unpin' : 'push_pin'} size={20} roundness={100} />
          {action === 'Pin' && thread.pinned ? 'Unpin' : action}
        </button>)}
      </div>
    </>}
    {dialog && <GeminiDialog title={dialog === 'Rename' ? 'Rename this chat' : 'Delete chat?'}
      width={332} message={dialog === 'Delete'} onDismiss={closeDialog} actions={<>
        <GeminiDialogPill onClick={closeDialog}>Cancel</GeminiDialogPill>
        <GeminiDialogPill disabled={busy || (dialog === 'Rename' && (!title.trim() || title.trim() === thread.title))}
          onClick={dialog === 'Rename' ? rename : () => { void remove(); }}>{dialog}</GeminiDialogPill>
      </>}>
      {dialog === 'Rename' ? <div className="tasks-rename">
        <GeminiOutlinedField ariaLabel="Chat name" value={title} onChange={value => setTitle(value.slice(0, 128))}
          onKeyDown={event => { if (event.key === 'Enter') rename(); }} />
        <span>{title.length}/128</span>
      </div> : <p>This will delete this task’s prompts, responses, feedback, and files from Willow.</p>}
    </GeminiDialog>}
  </div>;
}
