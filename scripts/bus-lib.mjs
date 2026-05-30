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
  writeFileSync(configPath(), JSON.stringify(cfg, null, 2) + '\n');
}
