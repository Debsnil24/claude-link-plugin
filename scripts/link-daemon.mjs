// scripts/link-daemon.mjs — CLI entry. Separate binary from /link; v1 stays zero-install.
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { watch, mkdirSync } from 'node:fs';
import * as bus from './bus-lib.mjs';
import { readDaemonConfig, startFleet, stopFleet, workerSessionName, bootstrapPending } from './daemon/fleet.mjs';
import { injectableSessions, pruneStale } from './daemon/registry.mjs';
import { listPanes, capturePane } from './daemon/tmux.mjs';
import { deliverPending, watchInbox } from './daemon/watch.mjs';
import { detectBlocked, markBlocked } from './daemon/notify.mjs';
import { adoptSession, releaseSession } from './daemon/adopt.mjs';

function tick(deps = {}) {
  const panes = deps.panes || listPanes(deps.run);
  // Fleet workers boot as a bare `claude` and have not joined the bus; type the
  // join for them so they become injectable without a human attaching.
  try { bootstrapPending(readDaemonConfig(), { ...deps, panes }); } catch {}
  pruneStale(panes, deps);
  for (const s of injectableSessions()) {
    const text = capturePane(s.tmux.pane_id, deps.run);
    const reason = detectBlocked(text);
    if (reason) {
      // Notify once per distinct block, not once per tick — a blocked worker with a
      // busy inbox would otherwise become a notification storm.
      const prev = bus.readStatus(s.nick);
      if (!prev || prev.text !== `blocked: ${reason}`) markBlocked(s.nick, reason, deps.spawn);
      continue;
    }
    deliverPending(s, { ...deps, panes, readCommand: readDaemonConfig().read_command });
  }
}

const handlers = {
  async start(deps = {}) {
    bus.ensureDirs();
    const cfg = readDaemonConfig();
    if (!cfg.workers.length) return { code: 2, stderr: 'no workers in daemon.json' };
    let started, adopted;
    try { ({ started, adopted } = startFleet(cfg, deps)); }
    catch (e) { return { code: 2, stderr: e.message }; }

    // A freshly launched fleet worker has NOT run `/cclink:join --injectable` yet, so
    // injectableSessions() is empty right now. Watchers must be (re)attached as nicks
    // register, and the daemon must stay resident meanwhile — hence the sessions
    // watcher plus a periodic tick, not a one-shot scan.
    const inboxStops = new Map();

    function syncWatchers() {
      for (const s of injectableSessions()) {
        if (inboxStops.has(s.nick)) continue;
        inboxStops.set(s.nick, watchInbox(s.nick, () => tick(deps)));
      }
      tick(deps);
    }

    const sessionsDir = join(bus.busRoot(), 'sessions');
    mkdirSync(sessionsDir, { recursive: true });
    const sessionsWatcher = watch(sessionsDir, () => { try { syncWatchers(); } catch {} });
    const interval = setInterval(() => { try { syncWatchers(); } catch {} },
      deps.tickMs || 15_000);

    const stop = () => {
      clearInterval(interval);
      sessionsWatcher.close();
      for (const fn of inboxStops.values()) fn();
      inboxStops.clear();
    };

    syncWatchers();
    if (!deps.detached) process.on('SIGINT', () => { stop(); process.exit(0); });
    return {
      code: 0, resident: true, stop,
      stdout: `daemon started — launched: ${started.join(', ') || '(none)'}`
        + `${adopted.length ? `, adopted: ${adopted.join(', ')}` : ''}`,
    };
  },

  async stop(deps = {}) {
    const cfg = readDaemonConfig();
    const { stopped } = stopFleet(cfg, deps);
    return { code: 0, stdout: `stopped: ${stopped.join(', ') || '(none)'}` };
  },

  async status(deps = {}) {
    const cfg = readDaemonConfig();
    const panes = deps.panes || listPanes(deps.run);
    const lines = cfg.workers.map(w => {
      const s = bus.getSession(w.nick);
      const alive = panes.some(p => p.session_name === workerSessionName(w.nick));
      const pending = bus.listPending(w.nick).length;
      const st = bus.readStatus(w.nick);
      const blocked = st && /^blocked/.test(st.text || '') ? `  ⚠ ${st.text}` : '';
      return `${w.nick}  ${alive ? 'alive' : 'down'}  ${pending} pending  ${s?.injectable ? 'injectable' : '-'}${blocked}`;
    });
    return { code: 0, stdout: lines.join('\n') || '(no workers configured)' };
  },

  // Register a hand-started tmux session (see the `cclink` shell wrapper).
  async adopt(deps = {}) {
    bus.ensureDirs();
    if (!deps.nick) return { code: 2, stderr: 'usage: link-daemon adopt <nick> [--from a,b]' };
    const r = await adoptSession(deps.nick, { from: deps.from, session: deps.session }, deps);
    if (!r.ok) return { code: 2, stderr: r.reason };
    return {
      code: 0,
      stdout: `${deps.nick} joined as injectable`
        + (r.allowlisted.length ? `, allowlisted: ${r.allowlisted.join(', ')}` : ' (no allowlist — nobody can drive it yet)'),
    };
  },

  // Tear down a session started with `cclink` (see the `ccend` shell wrapper).
  async release(deps = {}) {
    bus.ensureDirs();
    if (!deps.nick) return { code: 2, stderr: 'usage: link-daemon release <nick>' };
    const r = releaseSession(deps.nick, deps);
    return { code: 0, stdout: `killed ${r.killed}${r.deregistered ? `, ${deps.nick} left the bus` : ' (was not on the bus)'}` };
  },

  async log(deps = {}) {
    return { code: 0, stdout: bus.tailLog(deps.n || 50).join('\n') };
  },
};

export async function runDaemon(verb, deps) {
  const h = handlers[verb];
  if (!h) return { code: 2, stderr: `unknown verb '${verb}' — expected ${Object.keys(handlers).join('|')}` };
  try { return await h(deps || {}); }
  catch (e) { return { code: 2, stderr: e.message }; }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const verb = process.argv[2];
  const argv = process.argv.slice(3);
  const flag = (name) => { const i = argv.indexOf(name); return i === -1 ? undefined : argv[i + 1]; };
  const deps = {
    nick: argv[0] && !argv[0].startsWith('--') ? argv[0] : undefined,
    from: (flag('--from') || '').split(',').filter(Boolean),
    session: flag('--session'),
    n: Number(flag('--n')) || 50,
  };
  const r = await runDaemon(verb, deps);
  if (r.stdout) process.stdout.write(r.stdout + '\n');
  if (r.stderr) process.stderr.write(r.stderr + '\n');
  // `start` stays resident: the fs.watch handles keep the event loop alive.
  if (verb !== 'start' || r.code !== 0) process.exit(r.code);
}
