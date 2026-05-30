import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('plugin.json has name claude-link', () => {
  const m = JSON.parse(readFileSync(new URL('../.claude-plugin/plugin.json', import.meta.url)));
  assert.equal(m.name, 'claude-link');
});

test('bus-lib exports VERSION 1', async () => {
  const lib = await import('../scripts/bus-lib.mjs');
  assert.equal(lib.VERSION, 1);
});
