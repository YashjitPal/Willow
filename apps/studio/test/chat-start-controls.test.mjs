import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { importTs } from './ts-module.mjs';

const { ChatTaskSwitch, ChatStartControls } = await importTs(fileURLToPath(
  new URL('../../../features/chat/src/ChatStartControls.tsx', import.meta.url),
));

test('new chat offers three distinct, individually dismissible prompts', () => {
  const html = renderToStaticMarkup(createElement(ChatStartControls, { scrollerRef: { current: null }, onTask() {}, onSend() {} }));
  const dismiss = [...html.matchAll(/aria-label="Dismiss suggestion: ([^"]+)"/g)];
  assert.equal(dismiss.length, 3);
  assert.equal(new Set(dismiss.map(([, label]) => label)).size, 3);
  assert.match(html, /aria-pressed="true">Chat</);
});

test('the task composer marks Task as the selected mode', () => {
  const html = renderToStaticMarkup(createElement(ChatTaskSwitch, { mode: 'task', onSwitch() {} }));
  assert.match(html, /aria-pressed="false">Chat</);
  assert.match(html, /aria-pressed="true">Task</);
});

test('the empty Tasks route uses the measured glow and defers the session UI', async () => {
  const read = path => readFile(new URL(path, import.meta.url), 'utf8');
  const [page, css, shell] = await Promise.all([
    read('../../../features/tasks/src/TasksPage.tsx'),
    read('../../../features/tasks/src/Tasks.css'),
    read('../src/app/App.tsx'),
  ]);
  assert.match(page, /React\.lazy\(\(\) => import\('\.\/TaskSession'\)\)/);
  assert.doesNotMatch(shell, /reason="tasks-suspense"/);
  assert.doesNotMatch(page, /willow-home-glow-layer/);
  assert.match(shell, /<ComposerModeGlow workspaceColor=\{workspaceColor\} mode=\{chatFromTask \? 'chat' : 'task'\}/);
  assert.match(css, /--tasks-gradient: radial-gradient\(ellipse 42% 100% at 66% 81%/);
  assert.match(css, /transition: --tasks-glow-base 500ms cubic-bezier\(\.2, 0, 0, 1\), --tasks-glow-mid 500ms/);
});

test('Task shifts each workspace glow from its Chat accent and reproduces both measured blue stops', async () => {
  const {
    taskGlowColors, WORKSPACE_COLOR_HEX, homeGlowAccentLight, homeGlowMobileAccent, homeGlowDesktopAccent,
  } = await importTs(fileURLToPath(new URL('../../../features/media/src/home-glow.ts', import.meta.url)));
  for (const light of [false, true]) {
    for (const compact of [false, true]) {
      const blue = taskGlowColors('blue', light, compact);
      assert.equal(blue['--tasks-base'], light ? 'rgb(49, 134, 255)' : 'rgb(61, 40, 152)');
      assert.equal(blue['--tasks-mid'], 'rgb(82, 89, 253)');
      const chatAccent = light ? homeGlowAccentLight : compact ? homeGlowMobileAccent : homeGlowDesktopAccent;
      const colors = Object.keys(WORKSPACE_COLOR_HEX);
      const stops = colors.map(color => {
        const glow = taskGlowColors(color, light, compact);
        assert.equal(glow['--tasks-chat-start'], chatAccent(color));
        assert.notEqual(glow['--tasks-base'], chatAccent(color));
        return glow;
      });
      for (const property of ['--tasks-base', '--tasks-mid']) {
        assert.equal(new Set(stops.map(glow => glow[property])).size, colors.length);
      }
    }
  }
});
