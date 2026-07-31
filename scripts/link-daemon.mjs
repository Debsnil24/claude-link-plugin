// scripts/link-daemon.mjs — CLI entry. Separate binary from /link; v1 stays zero-install.
import { pathToFileURL } from 'node:url';
import * as bus from './bus-lib.mjs';
import { readDaemonConfig, startFleet, stopFleet, workerSessionName } from './daemon/fleet.mjs';
import { injectableSessions, pruneStale } from './daemon/registry.mjs';
import { listPanes, capturePane } from './daemon/tmux.mjs';
import { deliverPending, watchInbox } from './daemon/watch.mjs';
import { detectBlocked, markBlocked } from './daemon/notify.mjs';

function tick(deps = {}) {
  const panes = deps.panes || listPanes(deps.run);
  pruneStale(panes, deps);
  for (const s of injectableSessions()) {
    const text = capturePane(s.tmux.pane_id, deps.run);
    const reason = detectBlocked(text);
    if (reason) { markBlocked(s.nick, reason, deps.spawn); continue; }
    deliverPending(s, { ...deps, panes });
  }
}

const handlers = {
  async start(deps = {}) {
    bus.ensureDirs();
    const cfg = readDaemonConfig();
    if (!cfg.workers.length) return { code: 2, stderr: 'no workers in daemon.json' };
    let started;
    try { started = startFleet(cfg, deps).started; }
    catch (e) { return { code: 2, stderr: e.message }; }

    const stops = [];
    for (const s of injectableSessions()) stops.push(watchInbox(s.nick, () => tick(deps)));
    tick(deps);
    process.on('SIGINT', () => { stops.forEach(fn => fn()); process.exit(0); });
    return { code: 0, stdout: `daemon started — workers: ${started.join(', ')}` };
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

  async log(deps = {}) {
    return { code: 0, stdout: bus.tailLog(deps.n || 50).join('\n') };
  },
};

export async function runDaemon(verb, deps) {
  const h = handlers[verb];
  if (!h) return { code: 2, stderr: `unknown verb '${verb}' — expected start|stop|status|log` };
  try { return await h(deps || {}); }
  catch (e) { return { code: 2, stderr: e.message }; }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const verb = process.argv[2];
  const r = await runDaemon(verb);
  if (r.stdout) process.stdout.write(r.stdout + '\n');
  if (r.stderr) process.stderr.write(r.stderr + '\n');
  // `start` stays resident: the fs.watch handles keep the event loop alive.
  if (verb !== 'start' || r.code !== 0) process.exit(r.code);
}
