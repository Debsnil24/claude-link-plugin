import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'link-')); process.env.LINK_BUS_ROOT = join(dir, 'link'); });
afterEach(() => { delete process.env.LINK_BUS_ROOT; rmSync(dir, { recursive: true, force: true }); });

test('appendLog writes one valid JSON line per call with LF endings', async () => {
  const { appendLog, ensureDirs, busRoot } = await import('../scripts/bus-lib.mjs');
  ensureDirs();
  appendLog({ actor: 'alpha', action: 'join', target: null, msgid: null });
  appendLog({ actor: 'alpha', action: 'send', target: 'beta', msgid: 'X' });
  const logDir = join(busRoot(), 'log');
  const file = join(logDir, readdirSync(logDir)[0]);
  const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
  assert.equal(lines.length, 2);
  for (const l of lines) { const o = JSON.parse(l); assert.ok(o.ts && o.actor && o.action); }
});
