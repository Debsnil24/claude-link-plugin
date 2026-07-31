import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

test('plugin.json has name cclink', () => {
  const m = JSON.parse(readFileSync(new URL('../.claude-plugin/plugin.json', import.meta.url)));
  assert.equal(m.name, 'cclink');
});

test('bus-lib exports VERSION 1', async () => {
  const lib = await import('../scripts/bus-lib.mjs');
  assert.equal(lib.VERSION, 1);
});

test('marketplace plugin name matches plugin.json, and commands are flat', () => {
  const pj = JSON.parse(readFileSync('.claude-plugin/plugin.json', 'utf8'));
  const mp = JSON.parse(readFileSync('.claude-plugin/marketplace.json', 'utf8'));
  // A mismatch here means `/plugin install <name>` resolves to nothing.
  assert.equal(mp.plugins[0].name, pj.name);
  // Commands must sit directly in commands/ — a subdirectory would add a second
  // namespace segment back into every command name (/cclink:link:send).
  const entries = readdirSync('commands', { withFileTypes: true });
  assert.equal(entries.some(e => e.isDirectory()), false, 'commands/ must be flat');
  assert.equal(entries.filter(e => e.name.endsWith('.md')).length, 17);
});
