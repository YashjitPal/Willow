import assert from 'node:assert/strict';
import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { importTs } from './ts-module.mjs';

const sidebar = new URL('../src/shell/sidebar/', import.meta.url);
const { SidebarDestinations } = await importTs(fileURLToPath(new URL('SidebarDestinations.tsx', sidebar)));
const { SidebarItem } = await importTs(fileURLToPath(new URL('SidebarPrimitives.tsx', sidebar)));

function render({ image = true, video = true, collapsed = false, extra = true } = {}) {
  const row = label => createElement(SidebarItem, { label, isCollapsed: collapsed, key: label });
  return renderToStaticMarkup(createElement(SidebarDestinations, { isCollapsed: collapsed },
    row('Library'), image && row('Images'), video && row('Videos'), row('Scheduled'),
    extra && createElement(Fragment, null, row('Code'), row('Media')), extra && row('Customize')));
}

test('keeps four visible destinations after the separate New chat button', () => {
  const [inline, menu] = render().split('role="menu"');
  for (const label of ['Library', 'Images', 'Videos', 'Scheduled']) assert.ok(inline.includes('>' + label + '<'));
  for (const label of ['Code', 'Media', 'Customize']) assert.ok(menu.includes('>' + label + '<'));
});

test('counts available rows, including rows within a fragment', () => {
  const [inline, menu] = render({ image: false, video: false }).split('role="menu"');
  for (const label of ['Library', 'Scheduled', 'Code', 'Media']) assert.ok(inline.includes('>' + label + '<'));
  assert.match(menu, />Customize</);
  assert.equal((menu.match(/role="menuitem"/g) ?? []).length, 1);
});

test('omits the overflow trigger when all destinations fit and on the collapsed rail', () => {
  assert.doesNotMatch(render({ extra: false }), /aria-haspopup="menu"/);
  const collapsed = render({ collapsed: true });
  assert.doesNotMatch(collapsed, /aria-haspopup="menu"/);
  assert.match(collapsed, /title="Customize"/);
});
