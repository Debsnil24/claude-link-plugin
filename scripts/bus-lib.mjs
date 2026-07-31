// claude-link shared library — pure Node stdlib, zero deps.
export const VERSION = 1;

import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';

export function busRoot() {
  return process.env.LINK_BUS_ROOT || join(homedir(), '.claude', 'link');
}
export function configPath() {
  return join(dirname(busRoot()), 'link.config.json');
}
export function now() { return new Date().toISOString(); }

const SUBDIRS = ['sessions', 'bindings', 'inbox', 'blobs', 'status', 'log', 'locks'];
export function ensureDirs() {
  const root = busRoot();
  mkdirSync(root, { recursive: true });
  for (const s of SUBDIRS) mkdirSync(join(root, s), { recursive: true });
}

const DEFAULT_CONFIG = { v: 1, transport: 'fs', host: 'local', remote: null, original_statusline: null };
export function readConfig() {
  const p = configPath();
  if (!existsSync(p)) return { ...DEFAULT_CONFIG };
  try { return { ...DEFAULT_CONFIG, ...JSON.parse(readFileSync(p, 'utf8')) }; }
  catch { return { ...DEFAULT_CONFIG }; }
}
export function writeConfig(cfg) {
  mkdirSync(dirname(configPath()), { recursive: true });
  atomicWrite(configPath(), JSON.stringify(cfg, null, 2) + '\n');
}

import { randomBytes } from 'node:crypto';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function encodeBase32(bytes, length) {
  // big-endian bit stream → Crockford base32, left-padded to `length` chars
  let bits = 0n;
  for (const b of bytes) bits = (bits << 8n) | BigInt(b);
  let out = '';
  for (let i = 0; i < length; i++) {
    out = CROCKFORD[Number(bits & 31n)] + out;
    bits >>= 5n;
  }
  return out;
}
export function ulid() {
  const time = Date.now();                       // 48-bit ms timestamp
  const timeBytes = Buffer.alloc(6);
  timeBytes.writeUIntBE(time, 0, 6);
  const timePart = encodeBase32(timeBytes, 10);  // 10 chars
  const randPart = encodeBase32(randomBytes(10), 16); // 80 bits → 16 chars
  return timePart + randPart;
}

const NICK_RE = /^[a-z][a-z0-9-]{0,31}$/;
export function validateNick(nick) {
  if (typeof nick !== 'string' || !NICK_RE.test(nick)) {
    throw new Error(`invalid nick '${nick}': must match ${NICK_RE}`);
  }
  return nick;
}
export function xmlEscape(s) {
  return String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

import { renameSync, chmodSync, writeFileSync as fsWriteFileSync } from 'node:fs';
import { basename, dirname as pathDirname } from 'node:path';

export function atomicWrite(target, content) {
  const tmp = join(pathDirname(target), '.' + basename(target) + '.' + randomBytes(4).toString('hex') + '.tmp');
  fsWriteFileSync(tmp, content);
  try { chmodSync(tmp, 0o600); } catch { /* no-op on Windows */ }
  renameSync(tmp, target);
}

// For overwrite-in-place files (status, count, session heartbeat): Windows can throw
// EPERM/EACCES if another process has the target open. Retry with backoff.
export function atomicWriteRetry(target, content, tries = 5) {
  let delay = 10;
  for (let i = 0; i < tries; i++) {
    try { atomicWrite(target, content); return; }
    catch (e) {
      if (i === tries - 1) throw e;
      const start = Date.now(); while (Date.now() - start < delay) { /* spin */ }
      delay *= 2;
    }
  }
}

import { mkdirSync as fsMkdirSync, rmdirSync, statSync } from 'node:fs';

const STALE_LOCK_MS = 60_000;
export function withLock(name, fn) {
  const lockDir = join(busRoot(), 'locks', name + '.lock');
  // The parent must exist or the atomic mkdir below fails with ENOENT on a bus
  // root that was never created — e.g. the first command after a fresh install.
  try { mkdirSync(join(busRoot(), 'locks'), { recursive: true }); } catch {}
  try {
    fsMkdirSync(lockDir); // atomic create; throws EEXIST if held
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    // stale-lock breaker: remove if older than threshold, then retry once
    try {
      if (Date.now() - statSync(lockDir).mtimeMs > STALE_LOCK_MS) {
        rmdirSync(lockDir);
        fsMkdirSync(lockDir);
      } else {
        return false; // held + fresh → skip (best-effort)
      }
    } catch { return false; }
  }
  try { fn(); return true; }
  finally { try { rmdirSync(lockDir); } catch { /* ignore */ } }
}

import { appendFileSync } from 'node:fs';

export function appendLog(entry) {
  const date = now().slice(0, 10); // YYYY-MM-DD
  const file = join(busRoot(), 'log', date + '.jsonl');
  const line = JSON.stringify({ ts: now(), target: null, msgid: null, ...entry }) + '\n';
  appendFileSync(file, line); // LF newline, append-only
}

import { readdirSync, unlinkSync } from 'node:fs';

const REAP_MS = 5 * 60_000;

function sessionPath(nick) { return join(busRoot(), 'sessions', nick + '.json'); }
function bindingPath(sid) { return join(busRoot(), 'bindings', sid + '.nick'); }

export function getSession(nick) {
  const p = sessionPath(nick);
  if (!existsSync(p)) return null;
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; }
}
export function listSessions() {
  const d = join(busRoot(), 'sessions');
  if (!existsSync(d)) return [];
  return readdirSync(d).filter(f => f.endsWith('.json'))
    .map(f => { try { return JSON.parse(readFileSync(join(d, f), 'utf8')); } catch { return null; } })
    .filter(Boolean);
}
export function writeSession(s) { atomicWriteRetry(sessionPath(s.nick), JSON.stringify(s, null, 2)); }

export function registerSession(nick, sid, cwd) {
  validateNick(nick);
  const s = {
    v: 1, nick, session_id: sid, cwd, host: readConfig().host || 'local',
    joined_at: now(), last_seen: now(), stop_hook_mode: 'off',
    autodeliver: { from: [], recent: [], consecutive: 0, last_human_prompt_at: now() },
  };
  writeSession(s);
  atomicWrite(bindingPath(sid), nick);
  return s;
}
export function setBinding(sid, nick) { atomicWrite(bindingPath(sid), nick); }
export function resolveNickBySession(sid) {
  const p = bindingPath(sid);
  if (!existsSync(p)) return null;
  try { return readFileSync(p, 'utf8').trim(); } catch { return null; }
}
export function isNickLive(nick) {
  const s = getSession(nick);
  return !!s && (Date.now() - new Date(s.last_seen).getTime() <= REAP_MS);
}
export function heartbeat(nick, { humanPrompt = false } = {}) {
  const s = getSession(nick);
  if (!s) return;
  s.last_seen = now();
  if (humanPrompt) { s.autodeliver.consecutive = 0; s.autodeliver.last_human_prompt_at = now(); }
  writeSession(s);
}
export function removeSession(nick) {
  const s = getSession(nick);
  if (s && s.session_id) { try { unlinkSync(bindingPath(s.session_id)); } catch {} }
  try { unlinkSync(sessionPath(nick)); } catch {}
  try { unlinkSync(join(busRoot(), 'status', nick + '.json')); } catch {}
}
export function reap() {
  for (const s of listSessions()) {
    if (Date.now() - new Date(s.last_seen).getTime() > REAP_MS) {
      try { unlinkSync(bindingPath(s.session_id)); } catch {}
      try { unlinkSync(sessionPath(s.nick)); } catch {}
      try { unlinkSync(join(busRoot(), 'status', s.nick + '.json')); } catch {}
      appendLog({ actor: s.nick, action: 'reap' });
    }
  }
}

const BODY_SPILL_BYTES = 8192;

export function countPending(nick) {
  const inbox = join(busRoot(), 'inbox', nick);
  if (!existsSync(inbox)) return 0;
  return readdirSync(inbox).filter(f => f.endsWith('.json') && !f.startsWith('.')).length;
}
export function writeCount(nick) {
  const inbox = join(busRoot(), 'inbox', nick);
  mkdirSync(inbox, { recursive: true });
  atomicWriteRetry(join(inbox, 'count'), String(countPending(nick)));
}

export function sendEnvelope(partial) {
  validateNick(partial.to);
  validateNick(partial.from);
  const id = ulid();
  const cfg = readConfig();
  const env = {
    v: 1, id, from: partial.from, from_host: cfg.host || 'local', to: partial.to,
    kind: partial.kind || 'message', ts: now(), reply_to: partial.reply_to ?? null,
    subject: partial.subject ?? '', body: partial.body ?? '', body_ref: null,
    files: partial.files ?? [], task: partial.task ?? null,
  };
  const inbox = join(busRoot(), 'inbox', env.to);
  mkdirSync(inbox, { recursive: true });
  if (typeof env.body === 'string' && Buffer.byteLength(env.body, 'utf8') > BODY_SPILL_BYTES) {
    atomicWrite(join(busRoot(), 'blobs', id), env.body);
    env.body_ref = `blobs/${id}`;
    delete env.body;
  }
  atomicWrite(join(inbox, `${id}-${env.from}.json`), JSON.stringify(env));
  writeCount(env.to);
  return id;
}

function inboxDir(nick) { return join(busRoot(), 'inbox', nick); }
function processedDir(nick) { return join(inboxDir(nick), 'processed'); }

export function listPending(nick) {
  const d = inboxDir(nick);
  if (!existsSync(d)) return [];
  return readdirSync(d).filter(f => f.endsWith('.json') && !f.startsWith('.')).sort(); // ULID prefix = chronological
}
export function readEnvelopeFile(path) { return JSON.parse(readFileSync(path, 'utf8')); }

export function drain(nick, max = 10) {
  mkdirSync(processedDir(nick), { recursive: true });
  const files = listPending(nick).slice(0, max);
  const out = [];
  for (const f of files) {
    const src = join(inboxDir(nick), f);
    let env;
    try { env = readEnvelopeFile(src); } catch { continue; }
    const dest = join(processedDir(nick), env.id + '.json');
    try { renameSync(src, dest); } catch { continue; } // move BEFORE emit (crash-safe)
    out.push(env);
  }
  writeCount(nick);
  return out;
}

export function readEnvelope(nick, msgid, { markRead = false } = {}) {
  const pPath = join(processedDir(nick), msgid + '.json');
  if (existsSync(pPath)) return readEnvelopeFile(pPath);
  const match = listPending(nick).find(f => f.startsWith(msgid + '-'));
  if (!match) return null;
  const src = join(inboxDir(nick), match);
  const env = readEnvelopeFile(src);
  if (markRead) {
    mkdirSync(processedDir(nick), { recursive: true });
    try { renameSync(src, pPath); writeCount(nick); } catch {}
  }
  return env;
}

export function replay(nick, msgid) {
  const pPath = join(processedDir(nick), msgid + '.json');
  if (!existsSync(pPath)) throw new Error(`no processed message '${msgid}'`);
  const env = readEnvelopeFile(pPath);
  const dest = join(inboxDir(nick), `${env.id}-${env.from}.json`);
  renameSync(pPath, dest);
  writeCount(nick);
  return env;
}


export function formatMail(envs) {
  const parts = [`<incoming-mail count="${envs.length}">`];
  for (const e of envs) {
    const attrs = [`id="${xmlEscape(e.id)}"`, `from="${xmlEscape(e.from)}@${xmlEscape(e.from_host || 'local')}"`,
      `kind="${xmlEscape(e.kind)}"`, `ts="${xmlEscape(e.ts)}"`];
    if (e.reply_to) attrs.push(`reply_to="${xmlEscape(e.reply_to)}"`);
    parts.push(`<message ${attrs.join(' ')}>`);
    if (e.subject) parts.push(`<subject>${xmlEscape(e.subject)}</subject>`);
    if (Array.isArray(e.files) && e.files.length) parts.push(`<files>${e.files.map(xmlEscape).join(', ')}</files>`);
    if (e.task) parts.push(`<task><goal>${xmlEscape(e.task.goal || '')}</goal><constraints>${xmlEscape(e.task.constraints || '')}</constraints></task>`);
    if (e.body_ref) parts.push(`<body ref="${xmlEscape(e.body_ref)}">[large body — read file]</body>`);
    else parts.push(`<body>${xmlEscape(e.body || '')}</body>`);
    parts.push(`</message>`);
  }
  parts.push(`</incoming-mail>`);
  return parts.join('\n');
}

const PROCESSED_TTL_MS = 30 * 86400_000;
const TMP_TTL_MS = 5 * 60_000;

export function writeStatus(nick, text) {
  mkdirSync(join(busRoot(), 'status'), { recursive: true });
  atomicWriteRetry(join(busRoot(), 'status', nick + '.json'),
    JSON.stringify({ v: 1, nick, text, ts: now() }));
}
export function readStatus(nick) {
  const p = join(busRoot(), 'status', nick + '.json');
  if (!existsSync(p)) return null;
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; }
}

export function whoList() {
  withLock('_reaper', () => reap());
  return listSessions().map(s => ({
    nick: s.nick, cwd: s.cwd,
    age_s: Math.round((Date.now() - new Date(s.last_seen).getTime()) / 1000),
    status: readStatus(s.nick)?.text ?? null,
    pending: countPending(s.nick),
  }));
}

export function gc() {
  const referenced = new Set();
  const inboxRoot = join(busRoot(), 'inbox');
  const nicks = existsSync(inboxRoot) ? readdirSync(inboxRoot) : [];
  for (const nick of nicks) {
    for (const sub of ['', 'processed']) {
      const d = sub ? join(inboxRoot, nick, sub) : join(inboxRoot, nick);
      if (!existsSync(d)) continue;
      for (const f of readdirSync(d).filter(x => x.endsWith('.json'))) {
        const fp = join(d, f);
        let env; try { env = readEnvelopeFile(fp); } catch { continue; }
        if (env.body_ref) referenced.add(env.body_ref.replace(/^blobs\//, ''));
        if (sub === 'processed' && Date.now() - statSync(fp).mtimeMs > PROCESSED_TTL_MS) {
          try { unlinkSync(fp); } catch {}
        }
      }
    }
  }
  const blobsDir = join(busRoot(), 'blobs');
  if (existsSync(blobsDir)) {
    for (const b of readdirSync(blobsDir)) {
      if (!referenced.has(b)) { try { unlinkSync(join(blobsDir, b)); } catch {} }
    }
  }
  for (const nick of nicks) {
    const d = join(inboxRoot, nick);
    for (const f of readdirSync(d).filter(x => x.startsWith('.') && x.endsWith('.tmp'))) {
      const fp = join(d, f);
      try { if (Date.now() - statSync(fp).mtimeMs > TMP_TTL_MS) unlinkSync(fp); } catch {}
    }
  }
}

import { existsSync as fsExistsSync } from 'node:fs';
export function fileExists(p) { try { return fsExistsSync(p); } catch { return false; } }

export function tailLog(n = 20) {
  const logDir = join(busRoot(), 'log');
  if (!existsSync(logDir)) return [];
  const files = readdirSync(logDir).filter(f => f.endsWith('.jsonl')).sort();
  let lines = [];
  for (const f of files) lines = lines.concat(readFileSync(join(logDir, f), 'utf8').split('\n').filter(Boolean));
  return lines.slice(-n);
}

export function removeBinding(sid) { try { unlinkSync(join(busRoot(), 'bindings', sid + '.nick')); } catch {} }

export function drainSpecific(nick, ids, max = 10) {
  mkdirSync(processedDir(nick), { recursive: true });
  const wanted = new Set(ids);
  const out = [];
  for (const f of listPending(nick)) {
    if (out.length >= max) break;
    const id = f.split('-')[0];
    if (!wanted.has(id)) continue;
    const src = join(inboxDir(nick), f);
    let env; try { env = readEnvelopeFile(src); } catch { continue; }
    try { renameSync(src, join(processedDir(nick), env.id + '.json')); } catch { continue; }
    out.push(env);
  }
  writeCount(nick);
  return out;
}

function settingsPath() { return join(dirname(busRoot()), 'settings.json'); }
function readSettings() { const p = settingsPath(); if (!existsSync(p)) return {}; try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return {}; } }
function writeSettings(o) { atomicWriteRetry(settingsPath(), JSON.stringify(o, null, 2)); }

export function installStatusline(linkCommand) {
  const settings = readSettings();
  const current = settings.statusLine?.command ?? null;
  const cfg = readConfig();
  // Only capture the original if we're not already installed — otherwise a second
  // enable would save our own command as the "original" and spawn ourselves recursively.
  const alreadyInstalled = typeof current === 'string' && current.includes('statusline-link.mjs');
  if (!alreadyInstalled) { cfg.original_statusline = current; writeConfig(cfg); }
  settings.statusLine = { type: 'command', command: linkCommand };
  writeSettings(settings);
  return { warned: typeof cfg.original_statusline === 'string' && /\$\{CLAUDE_/.test(cfg.original_statusline) };
}
export function uninstallStatusline() {
  const settings = readSettings();
  const cfg = readConfig();
  if (cfg.original_statusline) settings.statusLine = { type: 'command', command: cfg.original_statusline };
  else delete settings.statusLine;
  writeSettings(settings);
  cfg.original_statusline = null; writeConfig(cfg);
}
