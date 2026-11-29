import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { importTs } from './ts-module.mjs';

const root = new URL('../../../features/tasks/src/harness/', import.meta.url);

test('the Tasks harness retains every pinned Codex input', async () => {
  const manifest = JSON.parse(await readFile(new URL('upstream/MANIFEST.json', root), 'utf8'));
  for (const file of manifest.files) {
    const input = await readFile(new URL('upstream/' + file.local, root));
    assert.equal(createHash('sha256').update(input).digest('hex'), file.sha256, file.local);
  }
});

test('a Tasks turn uses its own profile and passes current and prior uploads to the provider', async () => {
  const { runTasksHarnessTurn } = await importTs(fileURLToPath(new URL('tasks-harness.ts', root)));
  const upload = { name: 'note.txt', type: 'text', mimeType: 'text/plain', data: 'original content' };
  const requests = [];
  const result = await runTasksHarnessTurn({
    scope: 'test', threadId: 'unit-test-task', prompt: 'Say hello',
    history: [{ role: 'user', content: 'Prior message', attachments: [upload] }],
    attachments: [upload],
    workspace: { root: '/workspace', readFiles: async () => ({}), writeFiles: async () => {} },
    model: { provider: 'gemini', model: 'fixture', apiKey: 'fixture', label: 'Fixture' },
    capabilities: { skills: [], connectedApps: [] }, onEvent() {},
    transport: async (messages, _options, token, start, system) => {
      requests.push({ messages, system });
      start(); token('Hello.');
    },
  });
  assert.equal(result.reason, 'complete');
  assert.equal(result.response, 'Hello.');
  assert.match(requests[0].system, /You are Willow Tasks/);
  assert.deepEqual(requests[0].messages.filter(message => message.role === 'user').map(message => message.attachments), [[upload], [upload]]);
});
