import React from 'react';
import { MaterialSymbol } from '@willow/ui/MaterialSymbol';
import { useThemeMode } from '@willow/core/theme-mode';
import darkHero from '@willow/assets/tasks/onboarding-dark.svg';
import lightHero from '@willow/assets/tasks/onboarding-light.svg';

const examples = [
  ['mail', 'Summarize your inbox and automatically draft email replies'],
  ['grocery', 'Create weekly meal plans and buy the ingredients you need'],
  ['beach_access', 'Research nearby trips and coordinate weekend itineraries'],
];

export function TasksIntro({ onStart, onClose }: { onStart: () => void; onClose: () => void }) {
  const { isLight } = useThemeMode();
  return (
    <section className="tasks-intro" aria-labelledby="tasks-intro-heading">
      <div className="tasks-intro-content">
        <header>
          <img width="282" height="132" src={isLight ? lightHero : darkHero} alt="" />
          <h1 id="tasks-intro-heading">Hand off tasks to Willow</h1>
          <p>Automate daily tasks with your personal AI assistant</p>
        </header>
        <ul>
          {examples.map(([icon, label]) => (
            <li key={icon}>
              <span className="tasks-example-icon"><MaterialSymbol family="luminous" name={icon} size={24} /></span>
              <p>{label}</p>
            </li>
          ))}
        </ul>
      </div>
      <div className="tasks-intro-actions">
        <button type="button" onClick={onStart}>Get started</button>
        <button type="button" onClick={onClose}>Not now</button>
      </div>
    </section>
  );
}
