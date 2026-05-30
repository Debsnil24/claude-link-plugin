import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'link-')); process.env.LINK_BUS_ROOT = join(dir, 'link'); });
afterEach(() => { delete process.env.LINK_BUS_ROOT; rmSync(dir, { recursive: true, force: true }); });

test('drain moves messages to processed and caps at max', async () => {
  const lib = await import('../scripts/bus-lib.mjs');
  lib.ensureDirs();
  for (let i = 0; i < 12; i++) lib.sendEnvelope({ from: 'alpha', to: 'beta', kind: 'message', body: 'm' + i });
  const drained = lib.drain('beta', 10);
  assert.equal(drained.length, 10);
  assert.equal(lib.countPending('beta'), 2);
  const processed = join(lib.busRoot(), 'inbox', 'beta', 'processed');
  assert.equal(readdirSync(processed).filter(f => f.endsWith('.json')).length, 10);
});

test('formatMail escapes free-text fields and references blobs by path', async () => {
  const lib = await import('../scripts/bus-lib.mjs');
  const block = lib.formatMail([
    { id: 'A', from: 'x', from_host: 'local', kind: 'message', ts: 't', subject: 'a<b', body: 'c & d', reply_to: null, files: [], task: null, body_ref: null },
    { id: 'B', from: 'y', from_host: 'local', kind: 'handoff', ts: 't', subject: 's', body: undefined, body_ref: 'blobs/B', files: ['/p'], task: { goal: 'g>1', constraints: 'k' }, reply_to: 'A' },
  ]);
  assert.match(block, /<incoming-mail count="2">/);
  assert.match(block, /a&lt;b/);
  assert.match(block, /c &amp; d/);
  assert.match(block, /g&gt;1/);
  assert.match(block, /blobs\/B/);
  assert.match(block, /reply_to="A"/);
});

test('readEnvelope resolves a pending message and replay round-trips', async () => {
  const lib = await import('../scripts/bus-lib.mjs');
  lib.ensureDirs();
  const id = lib.sendEnvelope({ from: 'alpha', to: 'beta', kind: 'message', body: 'hi' });
  const env = lib.readEnvelope('beta', id, { markRead: true });
  assert.equal(env.id, id);
  assert.equal(lib.countPending('beta'), 0);
  lib.replay('beta', id);
  assert.equal(lib.countPending('beta'), 1);
});
