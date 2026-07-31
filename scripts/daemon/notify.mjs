// scripts/daemon/notify.mjs — best-effort user notification. Never throws.
import { execFileSync } from 'node:child_process';
import { platform } from 'node:os';
import * as bus from '../bus-lib.mjs';

function defaultSpawn(cmd, args) {
  execFileSync(cmd, args, { stdio: 'ignore' });
}

// Tolerant matchers — TUI copy changes between Claude Code versions (spec §15).
export const BLOCK_SIGNATURES = [
  { re: /is this a project you created or one you trust/i, reason: 'trust-folder prompt' },
  { re: /do you want to (proceed|continue|allow)/i, reason: 'permission prompt' },
  { re: /denied by the claude code auto mode classifier/i, reason: 'auto mode classifier denial' },
];

export function detectBlocked(paneText) {
  for (const { re, reason } of BLOCK_SIGNATURES) if (re.test(paneText)) return reason;
  return null;
}

export function notify(title, message, spawn = defaultSpawn) {
  try {
    if (platform() === 'darwin') {
      spawn('osascript', ['-e', `display notification ${JSON.stringify(message)} with title ${JSON.stringify(title)}`]);
    } else {
      spawn('notify-send', [title, message]);
    }
    return true;
  } catch { return false; }
}

export function markBlocked(nick, reason, spawn = defaultSpawn) {
  try { bus.writeStatus(nick, `blocked: ${reason}`); } catch {}
  notify('claude-link', `${nick} is blocked — ${reason}`, spawn);
}
