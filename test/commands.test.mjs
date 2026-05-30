import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

test('all 16 link commands exist and reference link.mjs', () => {
  const dir = new URL('../commands/link/', import.meta.url);
  const files = readdirSync(dir).filter(f => f.endsWith('.md'));
  const expected = ['join','leave','send','handoff','reply','status','who','inbox','read','replay','tail','gc','stop-hook','watch','enable-statusline','disable-statusline','enable-remote'];
  for (const v of expected) assert.ok(files.includes(`${v}.md`), `missing ${v}.md`);
  for (const f of files) {
    const body = readFileSync(new URL(f, dir), 'utf8');
    if (f === 'watch.md') assert.match(body, /\/loop/, 'watch.md should reference /loop');
    else assert.match(body, /link\.mjs/, `${f} should invoke link.mjs`);
  }
});
