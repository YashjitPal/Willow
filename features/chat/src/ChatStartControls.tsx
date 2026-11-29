import React, { useLayoutEffect, useRef, useState } from 'react';
import { MaterialSymbol } from '@willow/ui/MaterialSymbol';
import './ChatStartControls.css';

export function ChatTaskSwitch({ mode, onSwitch }: { mode: 'chat' | 'task'; onSwitch: () => void }) {
  return (
    <div className="chat-task-switch" role="group" aria-label="Chat or task">
      {(['chat', 'task'] as const).map(value => (
        <button type="button" key={value} aria-pressed={mode === value}
          onClick={mode === value ? undefined : onSwitch}>
          {value === 'chat' ? 'Chat' : 'Task'}
        </button>
      ))}
    </div>
  );
}

const starters = [
  { label: 'Rewrite this in a different voice', icon: 'edit', prompt: "I’m uploading a paragraph I wrote. Read it and act as a stylistic chameleon. Rewrite it in three distinct voices: 1) a gritty, noir detective, 2) a whimsical children's author, and 3) a minimalist poet. Contrast the word choices and sentence structures used for each." },
  { label: 'Tell me what’s wrong with my plant', icon: 'home', prompt: 'Act as a professional botanist and plant care advisor. I’ll attach a photo of my house plant, then look for signs of pests, nutrient deficiencies, or watering issues. Identify the likely problem, suggest a customized recovery plan, and list three specific things I should look for in the soil or on the undersides of leaves to confirm the issue.' },
  { label: 'Help me prep for my math test', icon: 'dictionary', prompt: 'Create an interactive quiz that will give me confidence that I’m fully prepared for my math test, based on my grade and the math course that I’m taking.' },
  { label: 'Write a letter to my future self', icon: 'edit', prompt: 'Guide me in writing a letter to myself one year from now. Instead of focusing on achievements, help me describe the feelings and daily rituals I want to be experiencing next year. Provide three future self prompts to help me visualize my ideal environment and social connections.' },
  { label: 'Help me outline my romantasy novel', icon: 'edit', prompt: 'Act as a specialized writing coach. I am planning a romantasy book about a world where court intrigue is settled through dragon racing. Instead of writing it for me, ask me three specific questions about my target audience and the primary enemy-to-lovers trope I want to use. Once I answer, guide me through a chapter blueprint framework (hook, problem, evidence, takeaway) to help me build the outline myself.' },
  { label: 'Code', icon: 'dynamic_view', prompt: 'Help me code something' },
  { label: 'Summarize', icon: 'guided_learning', prompt: 'Summarize something for me' },
  { label: 'Write', icon: 'edit', prompt: 'Help me write something' },
  { label: 'Plan', icon: 'prompt_suggestion', prompt: 'Help me plan something' },
  { label: 'Research', icon: 'prompt_suggestion', prompt: 'Help me research something' },
  { label: 'Learn', icon: 'prompt_suggestion', prompt: 'Help me learn something' },
  { label: 'Create', icon: 'prompt_suggestion', prompt: 'Help me create something' },
];

export function ChatStartControls({ onTask, onSend, scrollerRef, mode = 'chat', suggestions = starters }: {
  onTask: () => void;
  onSend: (text: string) => void;
  scrollerRef: React.RefObject<HTMLDivElement | null>;
  mode?: 'chat' | 'task';
  suggestions?: typeof starters;
}) {
  const controlsRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    const controls = controlsRef.current;
    const composerBox = controls?.parentElement;
    if (!scroller || !controls || !composerBox) return;
    const measure = () => {
      const space = controls.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      scroller.style.setProperty('--chat-start-greeting-room', `${Math.max(0, space)}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const element of [scroller, controls, composerBox]) observer.observe(element);
    return () => {
      observer.disconnect();
      scroller.style.removeProperty('--chat-start-greeting-room');
    };
  }, [scrollerRef]);
  const [available, setAvailable] = useState(() => {
    const queue = [...suggestions];
    for (let i = queue.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [queue[i], queue[j]] = [queue[j], queue[i]];
    }
    return queue;
  });
  const dismiss = (starter: typeof starters[number]) => setAvailable(previous => {
    const visible = previous.slice(0, 3);
    const rest = previous.slice(3);
    const index = visible.indexOf(starter);
    if (index < 0) return previous;
    visible.splice(index, 1, ...rest.splice(0, 1));
    return [...visible, ...rest];
  });
  return (
    <div ref={controlsRef} className="chat-start-controls">
      <ChatTaskSwitch mode={mode} onSwitch={onTask} />
      {available.length > 0 && (
        <div className="chat-start-suggestions" role="group" aria-label="Suggested prompts">
          {available.slice(0, 3).map(starter => (
            <div className="chat-start-row" key={starter.label}>
              <button className="chat-start-prompt" type="button" onClick={() => onSend(starter.prompt)}>
                <MaterialSymbol family="luminous" name={starter.icon} size={20} opticalSize={20} weight={320}
                  className={starter.icon === 'dictionary' ? 'chat-start-dictionary' : undefined} />
                <span>{starter.label}</span>
              </button>
              <button className="chat-start-dismiss" type="button" aria-label={`Dismiss suggestion: ${starter.label}`}
                onClick={() => dismiss(starter)}>
                <MaterialSymbol family="luminous" name="close" size={20} opticalSize={20} weight={320} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
