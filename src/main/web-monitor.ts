// Built-in Live Web Station Monitor (zero external dependencies, Node HTTP + Server-Sent Events).
// Lets supervisors watch live FPY, socket progress, SPC drift alerts, Pareto, and recent UUTs from any browser/tablet.
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { networkInterfaces } from 'node:os';
import type { ExecControl, WebMonitorOptions, WebMonitorStatus } from '../shared/ipc/station';
import type { StationCore } from './station-core';

function lanAddresses(): string[] {
  const out: string[] = [];
  const nets = networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const ni of list ?? []) {
      if (ni.family === 'IPv4' && !ni.internal) out.push(ni.address);
    }
  }
  return out;
}

const ALLOWED_CONTROLS = new Set<string>(['break', 'resume', 'terminate', 'abort']);

function dashboardHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>STAF Sequencer — Live Station Monitor</title>
<style>
  :root {
    --bg: #181b20; --card: #21252c; --border: #323842; --fg: #e6ebf2; --muted: #8b95a5;
    --accent: #4c9aff; --ok: #2ecc71; --warn: #f5a623; --bad: #e74c3c;
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--fg); }
  header { display: flex; justify-content: space-between; align-items: center; padding: 14px 20px; background: var(--card); border-bottom: 1px solid var(--border); gap: 12px; flex-wrap: wrap; }
  header h1 { margin: 0; font-size: 16px; font-weight: 600; }
  .pill { font-size: 11px; padding: 3px 8px; border-radius: 999px; background: rgba(76,154,255,.15); color: var(--accent); border: 1px solid rgba(76,154,255,.35); }
  .pill.ok { background: rgba(46,204,113,.15); color: var(--ok); border-color: rgba(46,204,113,.35); }
  .pill.bad { background: rgba(231,76,60,.15); color: var(--bad); border-color: rgba(231,76,60,.35); }
  .pill.warn { background: rgba(245,166,35,.15); color: var(--warn); border-color: rgba(245,166,35,.35); }
  main { padding: 16px 20px; display: grid; gap: 14px; max-width: 1440px; margin: 0 auto; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: 8px; padding: 14px; }
  .kpi-label { font-size: 11px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); margin-bottom: 6px; }
  .kpi-val { font-size: 26px; font-weight: 700; }
  .grid2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(360px, 1fr)); gap: 14px; }
  h2 { margin: 0 0 10px 0; font-size: 13px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--border); }
  th { color: var(--muted); font-weight: 600; }
  .bar-bg { background: #13161a; border-radius: 4px; height: 10px; overflow: hidden; margin-top: 6px; }
  .bar-fill { height: 100%; background: var(--accent); transition: width .25s ease; }
  .row { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  .exec-item { padding: 10px; border: 1px solid var(--border); border-radius: 6px; margin-bottom: 8px; background: #1c2026; }
  button { background: #2c333e; color: var(--fg); border: 1px solid var(--border); border-radius: 4px; padding: 4px 10px; font-size: 11px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  .muted { color: var(--muted); font-size: 12px; }
  input { background: #13161a; color: var(--fg); border: 1px solid var(--border); border-radius: 4px; padding: 4px 8px; font-size: 12px; }
</style>
</head>
<body>
<header>
  <div>
    <h1>STAF Sequencer — Live Station Monitor</h1>
    <div id="stationMeta" class="muted">Connecting...</div>
  </div>
  <div class="row">
    <span id="connPill" class="pill warn">Connecting</span>
    <span id="ctrlBox" style="display:none" class="row">
      <input id="tokenInput" type="password" placeholder="Control token" size="12" />
    </span>
  </div>
</header>
<main>
  <section class="kpis" id="kpis"></section>
  <section class="grid2">
    <div class="card">
      <h2>Active & Recent Executions</h2>
      <div id="executions" class="muted">No active executions.</div>
    </div>
    <div class="card">
      <h2>SPC Drift Alerts & Failure Pareto</h2>
      <div id="spcAlerts" class="muted">No SPC samples recorded yet.</div>
    </div>
  </section>
  <section class="grid2">
    <div class="card">
      <h2>Per-Socket Yield</h2>
      <div id="sockets" class="muted">Single-socket station or no units tested yet.</div>
    </div>
    <div class="card">
      <h2>Recent UUTs</h2>
      <div id="recentUuts" class="muted">No UUTs completed yet.</div>
    </div>
  </section>
</main>
<script>
let allowControl = false;
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function statusPill(st) {
  const cls = st === 'Passed' ? 'ok' : (st === 'Failed' || st === 'Error' ? 'bad' : 'warn');
  return '<span class="pill ' + cls + '">' + esc(st) + '</span>';
}
async function sendCtrl(executionId, action) {
  const token = document.getElementById('tokenInput').value.trim();
  const r = await fetch('/api/control', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-staf-token': token },
    body: JSON.stringify({ executionId, action })
  });
  if (!r.ok) {
    const j = await r.json().catch(() => ({ error: r.statusText }));
    alert('Control failed: ' + (j.error || r.statusText));
  }
}
function render(snap) {
  allowControl = !!snap.allowControl;
  document.getElementById('ctrlBox').style.display = allowControl ? 'flex' : 'none';
  document.getElementById('stationMeta').textContent =
    (snap.config?.stationId || 'Station') + ' · Model: ' + (snap.config?.modelKind || '-') +
    ' · Task: ' + (snap.config?.activeTaskName || 'None') + ' · Updated ' + new Date(snap.serverTime || Date.now()).toLocaleTimeString();

  const m = snap.metrics || {};
  const spc = snap.spc || {};
  const kpis = [
    ['FPY', (m.fpyPercent ?? 0).toFixed(1) + '%', m.fpyPercent >= 95 ? 'var(--ok)' : (m.fpyPercent >= 85 ? 'var(--warn)' : 'var(--bad)')],
    ['Final Yield', (m.finalYieldPercent ?? 0).toFixed(1) + '%', 'var(--accent)'],
    ['Pass / Fail', (m.passCount ?? 0) + ' / ' + (m.failCount ?? 0), 'var(--fg)'],
    ['UPH', String(m.uph ?? 0), 'var(--fg)'],
    ['Avg Cycle', ((m.avgCycleTimeMs ?? 0) / 1000).toFixed(2) + ' s', 'var(--fg)'],
    ['SPC Alerts', String((spc.warningCount ?? 0) + (spc.criticalCount ?? 0)), (spc.criticalCount ?? 0) > 0 ? 'var(--bad)' : ((spc.warningCount ?? 0) > 0 ? 'var(--warn)' : 'var(--ok)')],
    ['Lowest Cpk', spc.lowestCpk !== null && spc.lowestCpk !== undefined ? spc.lowestCpk.toFixed(2) : '-', 'var(--fg)'],
  ];
  document.getElementById('kpis').innerHTML = kpis.map(([l,v,c]) =>
    '<div class="card"><div class="kpi-label">' + esc(l) + '</div><div class="kpi-val" style="color:' + c + '">' + esc(v) + '</div></div>'
  ).join('');

  const execs = snap.executions || [];
  document.getElementById('executions').innerHTML = execs.length ? execs.map((e) => {
    const p = e.progress || { percent: 0, completedSteps: 0, totalSteps: 0, currentStepName: '' };
    const btns = allowControl && e.state !== 'Completed'
      ? '<div class="row" style="margin-top:8px"><button onclick="sendCtrl(\'' + esc(e.executionId) + '\',\'break\')">Pause</button><button onclick="sendCtrl(\'' + esc(e.executionId) + '\',\'resume\')">Resume</button><button onclick="sendCtrl(\'' + esc(e.executionId) + '\',\'terminate\')">Terminate</button></div>'
      : '';
    return '<div class="exec-item"><div class="row"><b>' + esc(e.name || e.sequence) + '</b>' + statusPill(e.result || e.state) + '</div>' +
      '<div class="muted">' + esc(p.currentStepName || e.sequence) + ' · ' + p.completedSteps + '/' + p.totalSteps + ' (' + p.percent + '%)</div>' +
      '<div class="bar-bg"><div class="bar-fill" style="width:' + p.percent + '%"></div></div>' + btns + '</div>';
  }).join('') : '<div class="muted">No active executions.</div>';

  const alerts = (spc.measurements || []).filter((x) => x.driftStatus !== 'ok').slice(0, 6);
  const pareto = (spc.pareto || []).slice(0, 6);
  let spcHtml = '';
  if (alerts.length) {
    spcHtml += '<table><thead><tr><th>Measurement</th><th>Cpk</th><th>Drift</th></tr></thead><tbody>' +
      alerts.map((a) => '<tr><td>' + esc(a.stepName + ' / ' + a.measurementName) + '</td><td>' + (a.cpk !== null ? a.cpk.toFixed(2) : '-') + '</td><td>' + statusPill(a.driftStatus === 'critical' ? 'Error' : a.driftStatus) + ' ' + esc(a.driftReason || '') + '</td></tr>').join('') +
      '</tbody></table>';
  }
  if (pareto.length) {
    spcHtml += '<div style="margin-top:10px"><b>Top Failing Steps</b><table><tbody>' +
      pareto.map((p) => '<tr><td>' + esc(p.stepName) + '</td><td style="width:60px">' + p.failCount + 'x</td><td style="width:60px">' + p.percentOfFailures + '%</td></tr>').join('') +
      '</tbody></table></div>';
  }
  document.getElementById('spcAlerts').innerHTML = spcHtml || '<div class="muted">All tracked measurements healthy.</div>';

  const socks = m.bySocket || [];
  document.getElementById('sockets').innerHTML = socks.length ? '<table><thead><tr><th>Socket</th><th>Pass</th><th>Fail</th><th>FPY</th></tr></thead><tbody>' +
    socks.map((s) => '<tr><td>Socket ' + s.socket + '</td><td>' + s.passCount + '</td><td>' + s.failCount + '</td><td>' + s.fpyPercent.toFixed(1) + '%</td></tr>').join('') +
    '</tbody></table>' : '<div class="muted">No socket metrics yet.</div>';

  const uuts = (m.recentUuts || []).slice(0, 12);
  document.getElementById('recentUuts').innerHTML = uuts.length ? '<table><thead><tr><th>Serial</th><th>Status</th><th>Cycle</th><th>Fail Step</th></tr></thead><tbody>' +
    uuts.map((u) => '<tr><td>' + esc(u.serialNumber || '(none)') + '</td><td>' + statusPill(u.status) + '</td><td>' + (u.durationMs / 1000).toFixed(2) + 's</td><td>' + esc(u.failingStep || '') + '</td></tr>').join('') +
    '</tbody></table>' : '<div class="muted">No UUTs completed yet.</div>';
}

async function refresh() {
  try {
    const r = await fetch('/api/snapshot');
    if (r.ok) render(await r.json());
  } catch {}
}
function connect() {
  const pill = document.getElementById('connPill');
  const es = new EventSource('/api/events');
  es.onopen = () => { pill.textContent = 'Live'; pill.className = 'pill ok'; };
  es.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'snapshot') render(msg.data);
      else void refresh();
    } catch {}
  };
  es.onerror = () => { pill.textContent = 'Reconnecting'; pill.className = 'pill bad'; };
}
void refresh();
connect();
</script>
</body>
</html>`;
}

export class StationWebMonitor {
  private server: Server | null = null;
  private clients = new Set<ServerResponse>();
  private unsub: (() => void) | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private opts: { host: string; port: number; allowLan: boolean; allowControl: boolean; accessToken: string } = {
    host: '127.0.0.1',
    port: 50480,
    allowLan: false,
    allowControl: false,
    accessToken: '',
  };

  constructor(private readonly core: StationCore) {}

  snapshot() {
    const activeTaskId = this.core.tasks.activeTaskId();
    return {
      station: this.core.status(),
      config: this.core.configSummary(),
      metrics: this.core.metrics.view(activeTaskId, this.core.engine.simulated),
      executions: this.core.executions(),
      spc: this.core.spc.summary({ includeSimulated: true }),
      tasks: this.core.tasks.list(),
      traces: this.core.traces.list().slice(0, 20),
      allowControl: this.opts.allowControl,
      serverTime: Date.now(),
    };
  }

  status(): WebMonitorStatus {
    const running = !!this.server;
    const urls = running
      ? [
          `http://127.0.0.1:${this.opts.port}/`,
          ...(this.opts.allowLan ? lanAddresses().map((ip) => `http://${ip}:${this.opts.port}/`) : []),
        ]
      : [];
    return {
      running,
      host: this.opts.host,
      port: this.opts.port,
      urls,
      allowLan: this.opts.allowLan,
      allowControl: this.opts.allowControl,
      ...(this.opts.allowControl ? { accessToken: this.opts.accessToken } : {}),
      clients: this.clients.size,
    };
  }

  async start(options: WebMonitorOptions = {}): Promise<WebMonitorStatus> {
    if (this.server) await this.stop();
    const allowLan = !!options.allowLan;
    const allowControl = !!options.allowControl;
    const host = allowLan ? '0.0.0.0' : '127.0.0.1';
    const port = options.port !== undefined ? options.port : 50480;
    const accessToken = allowControl ? randomBytes(4).toString('hex') : '';

    this.opts = { host, port, allowLan, allowControl, accessToken };

    const server = createServer((req, res) => this.handleRequest(req, res));
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.off('error', reject);
        resolve();
      });
    });

    const addr = server.address();
    if (addr && typeof addr === 'object') this.opts.port = addr.port;
    this.server = server;

    this.unsub = this.core.subscribe((msg) => {
      this.broadcast({ type: 'event', kind: msg.kind, seq: msg.seq });
    });
    this.heartbeat = setInterval(() => {
      for (const res of this.clients) {
        try { res.write(': ping\n\n'); } catch { this.clients.delete(res); }
      }
    }, 15_000);

    return this.status();
  }

  async stop(): Promise<WebMonitorStatus> {
    if (this.heartbeat) { clearInterval(this.heartbeat); this.heartbeat = null; }
    if (this.unsub) { this.unsub(); this.unsub = null; }
    for (const res of this.clients) {
      try { res.end(); } catch { /* ignore */ }
    }
    this.clients.clear();
    const srv = this.server;
    this.server = null;
    if (srv) {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
    return this.status();
  }

  private broadcast(payload: unknown): void {
    const data = `data: ${JSON.stringify(payload)}\n\n`;
    for (const res of this.clients) {
      try { res.write(data); } catch { this.clients.delete(res); }
    }
  }

  private handleRequest(req: IncomingMessage, res: ServerResponse): void {
    const url = (req.url ?? '/').split('?')[0];
    if (req.method === 'GET' && (url === '/' || url === '/index.html')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(dashboardHtml());
      return;
    }
    if (req.method === 'GET' && url === '/api/snapshot') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(this.snapshot()));
      return;
    }
    if (req.method === 'GET' && url === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write(`data: ${JSON.stringify({ type: 'snapshot', data: this.snapshot() })}\n\n`);
      this.clients.add(res);
      req.on('close', () => { this.clients.delete(res); });
      return;
    }
    if (req.method === 'POST' && url === '/api/control') {
      if (!this.opts.allowControl) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Remote control is disabled.' }));
        return;
      }
      const token = String(req.headers['x-staf-token'] ?? '');
      if (!token || token !== this.opts.accessToken) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Invalid or missing control token.' }));
        return;
      }
      let body = '';
      req.on('data', (chunk: Buffer) => { body += chunk.toString('utf8'); });
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}') as { executionId?: string; action?: string };
          if (!parsed.action || !ALLOWED_CONTROLS.has(parsed.action)) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: `Unsupported action: ${parsed.action}` }));
            return;
          }
          this.core.control(parsed.executionId ?? null, parsed.action as ExecControl);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: e instanceof Error ? e.message : String(e) }));
        }
      });
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  }
}
