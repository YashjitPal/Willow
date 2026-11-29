import assert from 'node:assert/strict';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { importTs } from './ts-module.mjs';

const { TopLoadingBar } = await importTs(fileURLToPath(
  new URL('../../../platform/ui/src/TopLoadingBar.tsx', import.meta.url),
));

it('renders an indeterminate page indicator only while the shell is loading', () => {
  const render = (active) => renderToStaticMarkup(
    React.createElement(TopLoadingBar, { active, leftOffset: 288, workspaceColor: 'blue' }),
  );

  assert.equal(render(false), '');
  const loading = render(true);
  assert.match(loading, /role="progressbar"/);
  assert.match(loading, /aria-label="Loading page"/);
  assert.doesNotMatch(loading, /aria-valuenow/);
  assert.match(loading, /willow-linear-progress-bar--primary/);
  assert.match(loading, /willow-linear-progress-bar--secondary/);
  assert.match(loading, /max\(288px, var\(--willow-frame-radius, 0px\)\)/);
});
