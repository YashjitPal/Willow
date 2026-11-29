import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { importTs } from './ts-module.mjs';

const feature = new URL('../../../features/tasks/src/', import.meta.url);
const { initialProgress, taskProgressEvent, progressPlan, progressStatus, savedReplyProgress } =
  await importTs(fileURLToPath(new URL('task-progress.ts', feature)));

test('task replies preserve public activity separately from the current plan', () => {
  const plan = [{ text: 'Review totals', status: 'in_progress' }];
  const done = [{ text: 'Review totals', status: 'completed' }];
  const events = [
    { type: 'work-title', title: 'Verify totals' },
    { type: 'work-log', text: ' Checking totals. ' },
    { type: 'work-log', text: 'Checking totals.' },
    { type: 'call-start', call: { kind: 'plan', id: 'p', steps: plan } },
    { type: 'call-start', call: { kind: 'computer', id: 'c', objective: 'Read totals', screenshot: 'private' } },
    { type: 'call-progress', id: 'c', patch: { title: 'Reading totals' } },
    { type: 'call-end', id: 'p', patch: { steps: done } },
    { type: 'thought', chunk: 'private' },
    { type: 'call-start', call: { kind: 'think', id: 't', title: 'private', lines: ['private'] } },
    { type: 'call-progress', id: 't', patch: { title: 'private' } },
  ];
  const progress = events.reduce(taskProgressEvent, initialProgress());
  assert.equal(progress.title, 'Verify totals');
  assert.deepEqual(progress.steps.map(step => step.text), ['Checking totals.', 'Reading totals']);
  assert.deepEqual(progressPlan(progress), done);
  assert.doesNotMatch(JSON.stringify(progress), /private/);
  assert.deepEqual(initialProgress().steps, []);
});

test('a task without a plan uses its actual title and retains its terminal outcome', () => {
  const progress = { ...initialProgress(), title: 'Calculate savings' };
  assert.equal(progressPlan(progress)[0].status, 'in_progress');
  for (const [outcome, label] of [['complete', 'Complete'], ['cancelled', 'Stopped'], ['error', 'Failed']]) {
    const ended = { ...progress, outcome };
    assert.equal(progressStatus(ended), label);
    assert.equal(progressPlan(ended)[0].status, outcome === 'complete' ? 'completed' : 'pending');
  }
  assert.deepEqual(progressPlan(initialProgress()), []);
});

test('saved replies from before activity history never return to the running state', () => {
  assert.equal(savedReplyProgress({ summary: 'Finished', complete: true }).outcome, 'complete');
  assert.equal(savedReplyProgress({ complete: false }, 'Stopped.').outcome, 'cancelled');
  assert.equal(savedReplyProgress({ complete: false }, 'Provider unavailable').outcome, 'error');
  assert.deepEqual(savedReplyProgress({ summary: 'Finished' }).steps, []);
});

test('progress uses the measured dock, sheet, and timeline dimensions', async () => {
  const css = await readFile(new URL('TaskSession.css', feature), 'utf8');
  assert.match(css, /\.tasks-progress-panel\s*\{[^}]*width: 400px;/);
  assert.match(css, /\.tasks-progress-sheet \.gemini-bottom-sheet\s*\{[^}]*height: 456px;/);
  assert.match(css, /\.tasks-step-scroll li\s*\{[^}]*min-height: 40px;/);
  assert.match(css, /\.tasks-collapse\s*\{[^}]*grid-template-rows 200ms ease-out/);
});
