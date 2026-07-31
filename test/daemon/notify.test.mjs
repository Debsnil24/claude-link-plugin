import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'link-')); process.env.LINK_BUS_ROOT = join(dir, 'link'); });
afterEach(() => { delete process.env.LINK_BUS_ROOT; rmSync(dir, { recursive: true, force: true }); });

test('D8: trust prompt and permission prompt are detected as blocked', async () => {
  const { detectBlocked } = await import('../../scripts/daemon/notify.mjs');
  assert.match(detectBlocked('Is this a project you created or one you trust?'), /trust/i);
  assert.match(detectBlocked('Do you want to proceed?\n 1. Yes\n 2. No'), /permission/i);
  assert.equal(detectBlocked('⏵⏵ auto mode on (shift+tab to cycle)'), null);
});

test('D8: markBlocked writes status and attempts a notification', async () => {
  const bus = await import('../../scripts/bus-lib.mjs');
  bus.ensureDirs();
  const { markBlocked } = await import('../../scripts/daemon/notify.mjs');
  const calls = [];
  markBlocked('backend', 'trust-folder prompt', (cmd, args) => { calls.push([cmd, args]); });
  assert.equal(calls.length, 1);
  const st = bus.readStatus('backend');
  assert.match(st.text, /blocked/);
  assert.match(st.text, /trust-folder/);
});

test('D9: notification failure never throws', async () => {
  const { notify } = await import('../../scripts/daemon/notify.mjs');
  const boom = () => { throw new Error('osascript missing'); };
  assert.equal(notify('claude-link', 'hello', boom), false);
});
