// Ported from TestFlow ni-addon/host/src/host.test.js (feat/teststand-panel): the same 22 cases. The agent host's own
// logic, without Electron, an editor or a model: sign-in, config, the meter, the harness's message mapping and
// environment, and the tools over a backend (the add-on's `live`, here `backend`).
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createAudit } from './audit';
import { createAuth, friendly, type SavedSession } from './auth';
import { guardPosthogKey, loadConfig, telemetryAllowed } from './config';
import { ALLOWED_TOOLS, AUTO_TOOLS, agentEnv, confirmFor, friendlyError, mapMessage } from './harness';
import { meterLabel, readMeter } from './meter';
import { applyRendering } from './rendering';
import { createTelemetry } from './telemetry';
import { NOT_ATTACHED, makeTestStandServer, type ToolSdk } from './tools';

const jsonRes = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;

type FakeTool = { name: string; description: string; handler: (a: any) => Promise<any>; extras: any };
const fakeSdk: ToolSdk = {
  tool: (name, description, _schema, handler, extras) => ({ name, description, handler, extras }),
  createSdkMcpServer: (o) => o,
};
const server = (o: Omit<Parameters<typeof makeTestStandServer>[0], 'sdk'>) => makeTestStandServer({ sdk: fakeSdk, z, ...o }) as { tools: FakeTool[] };
const byName = (s: { tools: FakeTool[] }) => (n: string) => s.tools.find((t) => t.name === n)!;
const err = (message: string, code: string) => Object.assign(new Error(message), { code });

describe("sign-in (the TestFlow account, the agent's own session)", () => {
  const memory = () => {
    let saved: SavedSession | null = null;
    return { load: () => saved, save: (d: SavedSession | null) => (saved = d), get: () => saved };
  };

  it('signs in with email and password and keeps only the refresh token', async () => {
    const store = memory();
    const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => jsonRes(200, { localId: 'u1', email: 'a@b.com', idToken: 'id1', refreshToken: 'r1', expiresIn: '3600' }));
    const auth = createAuth({ apiKey: 'K', fetchImpl, store, now: () => 0 });
    expect(await auth.signIn(' a@b.com ', 'pw')).toEqual({ signedIn: true, email: 'a@b.com', uid: 'u1' });
    expect(fetchImpl.mock.calls[0][0]).toContain('accounts:signInWithPassword?key=K');
    expect(JSON.parse(String(fetchImpl.mock.calls[0][1]!.body))).toMatchObject({ email: 'a@b.com', password: 'pw', returnSecureToken: true });
    expect(store.get()).toEqual({ uid: 'u1', email: 'a@b.com', refreshToken: 'r1' });
    expect(await auth.idToken()).toBe('id1');
  });

  it('refreshes the ID token when it has under five minutes left', async () => {
    let t = 0;
    const fetchImpl = vi.fn(async (url: string) =>
      url.includes('signInWithPassword')
        ? jsonRes(200, { localId: 'u1', email: 'a@b.com', idToken: 'id1', refreshToken: 'r1', expiresIn: '3600' })
        : jsonRes(200, { id_token: 'id2', refresh_token: 'r2', expires_in: '3600', user_id: 'u1' }),
    );
    const auth = createAuth({ apiKey: 'K', fetchImpl, store: memory(), now: () => t });
    await auth.signIn('a@b.com', 'pw');
    t = 3600_000 - 4 * 60_000;
    expect(await auth.idToken()).toBe('id2');
    expect(fetchImpl.mock.calls[1][0]).toContain('securetoken.googleapis.com/v1/token?key=K');
  });

  it('says what went wrong in words, and signs out a session that ended', async () => {
    const auth = createAuth({ apiKey: 'K', fetchImpl: async () => jsonRes(400, { error: { message: 'INVALID_LOGIN_CREDENTIALS' } }), store: memory() });
    await expect(auth.signIn('a@b.com', 'x')).rejects.toThrow('The email or password is not right.');
    const store = memory();
    store.save({ uid: 'u1', email: 'a@b.com', refreshToken: 'old' });
    const ended = createAuth({ apiKey: 'K', fetchImpl: async () => jsonRes(400, { error: { message: 'TOKEN_EXPIRED' } }), store });
    expect(await ended.restore()).toEqual({ signedIn: false });
    expect(store.get()).toBeNull();
    expect(friendly('WEIRD')).toMatch(/Sign-in did not work/);
  });
});

describe('config', () => {
  it('from source: staging only, the local AI gateway', () => {
    const env = 'NEXT_PUBLIC_FIREBASE_PROJECT_ID=testflow4p0\nNEXT_PUBLIC_FIREBASE_API_KEY=abc\n';
    const c = loadConfig({ appDir: '/r/ni-addon/host', env: {}, exists: (p) => /\.env\.development$/.test(p), readFile: () => env });
    expect(c).toEqual({ firebaseApiKey: 'abc', firebaseProject: 'testflow4p0', gatewayUrl: 'http://127.0.0.1:5199', posthogKey: '', posthogHost: '', source: 'dev' });
    expect(() => loadConfig({ appDir: '/r/ni-addon/host', env: {}, exists: (p) => /\.env\.development$/.test(p), readFile: () => 'NEXT_PUBLIC_FIREBASE_PROJECT_ID=testflow-548da\nNEXT_PUBLIC_FIREBASE_API_KEY=x' })).toThrow(/staging/);
  });

  it('installed: config.json, which must name all three', () => {
    const c = loadConfig({ appDir: '/app', env: {}, exists: (p) => /config\.json$/.test(p), readFile: () => JSON.stringify({ firebaseApiKey: 'k', firebaseProject: 'testflow-548da', gatewayUrl: 'https://gw.example/aiGateway/' }) });
    expect(c.gatewayUrl).toBe('https://gw.example/aiGateway');
    expect(() => loadConfig({ appDir: '/app', env: {}, exists: () => true, readFile: () => '{}' })).toThrow(/firebaseApiKey/);
  });

  it('refuses a PostHog key unless telemetry is opted in (fork hardening)', () => {
    const withKey = () => JSON.stringify({ firebaseApiKey: 'k', firebaseProject: 'testflow-548da', gatewayUrl: 'https://gw.example', posthogKey: 'phc_x' });
    expect(() => loadConfig({ appDir: '/app', env: {}, exists: () => true, readFile: withKey })).toThrow(/SQ_ALLOW_TELEMETRY/);
    expect(loadConfig({ appDir: '/app', env: { SQ_ALLOW_TELEMETRY: '1' }, exists: () => true, readFile: withKey }).posthogKey).toBe('phc_x');
    expect(guardPosthogKey('', {})).toBe('');
    expect(telemetryAllowed({ SQ_ALLOW_TELEMETRY: '1' })).toBe(true);
    expect(telemetryAllowed({})).toBe(false);
  });
});

describe('the shared AI meter', () => {
  it('asks the gateway as agent ni and shows its percentage', async () => {
    const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => jsonRes(200, { month: '2026-11', state: 'warn80', percent: 83 }));
    const m = await readMeter({ gatewayUrl: 'http://g', idToken: 'T', fetchImpl });
    expect(fetchImpl.mock.calls[0][0]).toBe('http://g/v1/meter');
    expect(fetchImpl.mock.calls[0][1]!.headers).toMatchObject({ authorization: 'Bearer T', 'x-testflow-agent': 'ni' });
    expect(meterLabel(m)).toBe('AI 83%');
    expect(meterLabel(await readMeter({ gatewayUrl: 'http://g', idToken: 'T', fetchImpl: async () => { throw new Error('down'); } }))).toBe('AI –');
  });
});

describe('the harness', () => {
  it("sends every model call to the AI gateway as agent ni, with no Anthropic key and none of the user's Claude setup", () => {
    const env = agentEnv({ baseEnv: { PATH: 'p', ANTHROPIC_API_KEY: 'sk-x', CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CONFIG_DIR: 'mine' }, gatewayUrl: 'http://g', idToken: 'T', configDir: 'C' });
    expect(env).toMatchObject({ PATH: 'p', ANTHROPIC_BASE_URL: 'http://g', ANTHROPIC_AUTH_TOKEN: 'T', ANTHROPIC_CUSTOM_HEADERS: 'x-testflow-agent: ni', CLAUDE_CONFIG_DIR: 'C' });
    expect(env).not.toHaveProperty('ANTHROPIC_API_KEY');
    expect(env).not.toHaveProperty('CLAUDE_CODE_USE_BEDROCK');
  });

  it('turns SDK messages into pane events', () => {
    expect(mapMessage({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hi' } } })).toEqual([{ type: 'text-delta', text: 'Hi' }]);
    expect(mapMessage({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__teststand__ts_context', input: {} }, { type: 'text', text: 'Done.' }] } })).toEqual([
      { type: 'tool', name: 'ts_context', input: {} },
      { type: 'assistant-text', text: 'Done.' },
    ]);
    expect(mapMessage({ type: 'result', subtype: 'success', total_cost_usd: 0.01, session_id: 's1' })).toEqual([{ type: 'done', costUsd: 0.01, sessionId: 's1' }]);
    const failed = mapMessage({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'API Error: 403 {"error":{"reason":"budget_month"}}', session_id: 's1' });
    expect(failed[0]).toEqual({ type: 'error', message: expect.stringMatching(/100% of this month's TestFlow AI/) });
  });

  it('names each gateway refusal for the engineer', () => {
    expect(friendlyError('403 kill_switch')).toMatch(/paused the TestStand & LabVIEW agent/);
    expect(friendlyError('{"reason":"auth"}')).toMatch(/Sign in again/);
    expect(friendlyError('connect ECONNREFUSED')).toMatch(/Can't reach/);
    expect(ALLOWED_TOOLS).toContain('mcp__teststand__ts_add_step');
    expect(ALLOWED_TOOLS.every((t) => t.startsWith('mcp__teststand__ts_'))).toBe(true);
  });
});

describe('the tools over the backend', () => {
  it('reads the open file live, on every call', async () => {
    const backend = { request: vi.fn(async () => ({ attached: true, file: { name: 'PSU_EOL.seq' }, steps: [{ group: 'Main', name: 'Measure Iq', limits: 'x <= 0.05 A (LE)' }] })) };
    const s = server({ backend });
    const ctx = byName(s)('ts_context');
    expect(ctx.extras.annotations.readOnlyHint).toBe(true);
    const out = await ctx.handler({});
    expect(backend.request).toHaveBeenCalledWith('context.get', {});
    expect(out.content[0].text).toContain('x <= 0.05 A (LE)');
    await ctx.handler({});
    expect(backend.request).toHaveBeenCalledTimes(2);
  });

  it('tells the agent what to do when no file is open, and passes the refusal on', async () => {
    const none = server({ backend: { request: async () => { throw err('x', 'no_gateway'); } } });
    expect((await none.tools[0].handler({})).content[0].text).toBe(NOT_ATTACHED);
    const busy = server({ backend: { request: async () => { throw err('The file is executing.', 'file_executing'); } } });
    const r = await byName(busy)('ts_read_file').handler({});
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('The file is executing.');
  });
});

describe('edits go into one change per turn', () => {
  it('opens the change once and sends its id with every edit; reads need none', async () => {
    const backend = { request: vi.fn(async (op: string) => ({ op })) };
    const ensure = vi.fn(async () => 'chg_1');
    const edits: string[] = [];
    const s = server({ backend, changes: { ensure }, onEdit: (e) => edits.push(e.op) });
    const t = byName(s);
    expect(t('ts_add_step').extras.annotations.readOnlyHint).toBe(false);
    await t('ts_add_step').handler({ type: 'NumericLimitTest', name: 'Measure Iq retries', after: 'Measure Iq' });
    await t('ts_set_step').handler({ step: 'Measure Iq', props: { 'Limits.Low': 0.04 } });
    await t('ts_get').handler({ target: 'step', step: 'Measure Iq' });
    expect(backend.request.mock.calls).toEqual([
      ['step.add', { type: 'NumericLimitTest', name: 'Measure Iq retries', after: 'Measure Iq', changeId: 'chg_1' }],
      ['step.set', { step: 'Measure Iq', props: { 'Limits.Low': 0.04 }, changeId: 'chg_1' }],
      ['prop.get', { target: 'step', step: 'Measure Iq' }],
    ]);
    expect(edits).toEqual(['step.add', 'step.set']);
  });

  it('refuses edits in read-only mode (no change source), and passes a refusal on', async () => {
    const ro = server({ backend: { request: vi.fn() } });
    expect((await byName(ro)('ts_delete_step').handler({ step: 'x' })).isError).toBe(true);
    const busy = server({
      backend: { request: async () => { throw err('This sequence file is running.', 'file_executing'); } },
      changes: { ensure: async () => 'chg_2' },
    });
    const r = await byName(busy)('ts_add_variable').handler({ scope: 'Locals', name: 'Retries', type: 'Number' });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('file_executing');
  });
});

describe("runs need the engineer's yes", () => {
  it('asks before a run and before a resume, never before a read or a pause', () => {
    expect(confirmFor('mcp__teststand__ts_run', { entryPoint: 'Single Pass' })).toMatchObject({ title: 'Run Single Pass of the open file?', yes: 'Run' });
    expect(confirmFor('mcp__teststand__ts_run_control', { action: 'resume' })).toMatchObject({ yes: 'Resume' });
    expect(confirmFor('mcp__teststand__ts_run_control', { action: 'terminate' })).toBeNull();
    expect(confirmFor('mcp__teststand__ts_run_results', {})).toBeNull();
    expect(AUTO_TOOLS).not.toContain('mcp__teststand__ts_run');
    expect(AUTO_TOOLS).not.toContain('mcp__teststand__ts_run_control');
    expect(AUTO_TOOLS).toContain('mcp__teststand__ts_run_status');
  });
});

describe('code modules, types and debugging', () => {
  it('module and type edits go into the change; breakpoints and watch do not', async () => {
    const backend = { request: vi.fn(async (op: string, _a: Record<string, unknown>) => ({ op })) };
    const t = byName(server({ backend, changes: { ensure: async () => 'chg_9' } }));
    await t('ts_set_module').handler({ step: 'Read Iq', python: { modulePath: 'C:/b/tf_demo.py', function: 'measure_iq' } });
    await t('ts_add_type').handler({ name: 'Rail', fields: [{ name: 'Volts', type: 'Number' }] });
    await t('ts_breakpoint').handler({ step: 'Measure Iq' });
    await t('ts_run_eval').handler({ expressions: ['Locals.Iq'] });
    expect(backend.request.mock.calls.map((c) => [c[0], c[1].changeId])).toEqual([
      ['module.set', 'chg_9'],
      ['type.add', 'chg_9'],
      ['breakpoint.set', undefined],
      ['exec.eval', undefined],
    ]);
  });
});

describe('files, model, reports, analyzer and help (gateway 1.7.0)', () => {
  it('reads go straight to the backend; the model change goes into the change; a new file asks first', async () => {
    const backend = { request: vi.fn(async (op: string, _a: Record<string, unknown>) => (op === 'analyzer.results' ? { analyzing: false, errors: 1, messages: [{ rule: 'NI_FileNotFound' }] } : { op })) };
    const t = byName(server({ backend, changes: { ensure: async () => 'chg_7' } }));
    await t('ts_files').handler({});
    await t('ts_open_file').handler({ path: 'Other.seq' });
    await t('ts_set_model').handler({ option: 'specific', path: 'BatchModel.seq' });
    await t('ts_list_runs').handler({});
    await t('ts_read_report').handler({ executionId: 3 });
    const an = await t('ts_analyze').handler({});
    await t('ts_help').handler({ query: 'Step Precondition' });
    expect(backend.request.mock.calls.map((c) => [c[0], c[1].changeId])).toEqual([
      ['files.list', undefined],
      ['file.attach', undefined],
      ['model.set', 'chg_7'],
      ['exec.list', undefined],
      ['report.read', undefined],
      ['analyzer.run', undefined],
      ['analyzer.results', undefined],
      ['help.search', undefined],
    ]);
    expect(an.content[0].text).toContain('NI_FileNotFound');
    expect(confirmFor('mcp__teststand__ts_new_file', { path: 'C:/x/New.seq' })).toMatchObject({ yes: 'Create it' });
    expect(AUTO_TOOLS).not.toContain('mcp__teststand__ts_new_file');
    expect(AUTO_TOOLS).toContain('mcp__teststand__ts_analyze');
  });

  it('the watch list is evaluated whenever ts_run_status finds the run paused', async () => {
    const watches = new Set<string>();
    const backend = {
      request: vi.fn(async (op: string, a: Record<string, any>) => {
        if (op === 'exec.status') return { executionId: 4, state: 'Paused' };
        if (op === 'exec.eval') return { values: a.expressions.map((e: string) => ({ expression: e, value: 1 })) };
        return {};
      }),
    };
    const t = byName(server({ backend, watches }));
    const w = JSON.parse((await t('ts_watch').handler({ add: ['Locals.Vin', 'Locals.Iq'] })).content[0].text);
    expect(w.watch).toEqual(['Locals.Vin', 'Locals.Iq']);
    expect(w.values).toHaveLength(2);
    const st = JSON.parse((await t('ts_run_status').handler({})).content[0].text);
    expect(st.watch.map((v: { expression: string }) => v.expression)).toEqual(['Locals.Vin', 'Locals.Iq']);
    await t('ts_watch').handler({ remove: ['Locals.Vin'] });
    expect([...watches]).toEqual(['Locals.Iq']);
  });
});

describe('audit log and usage analytics', () => {
  it("every tool call is audited and counted, failures with the backend's reason", async () => {
    const audit = vi.fn();
    const track = vi.fn();
    const backend = { request: vi.fn(async (op: string) => { if (op === 'step.delete') throw err('This sequence file is running.', 'file_executing'); return {}; }) };
    const t = byName(server({ backend, changes: { ensure: async () => 'c' }, audit, track }));
    await t('ts_context').handler({});
    await t('ts_delete_step').handler({ step: 'Measure Iq' });
    expect(audit.mock.calls.map((c) => [c[0].tool, c[0].ok])).toEqual([['ts_context', true], ['ts_delete_step', false]]);
    expect(audit.mock.calls[1][0].error).toContain('running');
    expect(audit.mock.calls[1][0].input).toEqual({ step: 'Measure Iq' });
    expect(track.mock.calls.map((c) => [c[0], c[1].tool, c[1].ok])).toEqual([['ni_tool_used', 'ts_context', true], ['ni_tool_used', 'ts_delete_step', false]]);
  });

  it('the audit log is JSON lines in its own folder, and never throws', () => {
    const files: Record<string, string> = {};
    const fsImpl = {
      mkdirSync: vi.fn(),
      existsSync: (p: string) => p in files,
      statSync: (p: string) => ({ size: (files[p] || '').length }),
      renameSync: vi.fn(),
      appendFileSync: (p: string, d: string) => { files[p] = (files[p] || '') + d; },
    };
    const audit = createAudit({ file: 'C:/L/TestFlow/ni/audit.jsonl', fsImpl, now: () => new Date('2026-11-23T10:00:00Z'), base: { app: '0.2.0' } });
    audit({ kind: 'tool', tool: 'ts_run', ok: true });
    const line = JSON.parse(files['C:/L/TestFlow/ni/audit.jsonl'].trim());
    expect(line).toEqual({ at: '2026-11-23T10:00:00.000Z', app: '0.2.0', kind: 'tool', tool: 'ts_run', ok: true });
    const broken = createAudit({ file: 'x', fsImpl: { mkdirSync: () => { throw new Error('denied'); } } });
    expect(() => broken({ kind: 'tool' })).not.toThrow();
  });

  it('PostHog: surface ni, the uid as distinct_id, nothing at all without a key', async () => {
    const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true, status: 200 }) as Response);
    const off = createTelemetry({ fetchImpl });
    off.track('ni_turn_started', {});
    await off.flush();
    expect(fetchImpl).not.toHaveBeenCalled();
    const blocked = createTelemetry({ key: 'phc_test', fetchImpl });
    expect(blocked.enabled).toBe(false);
    blocked.track('ni_turn_finished', {});
    await blocked.flush();
    expect(fetchImpl).not.toHaveBeenCalled();
    process.env.SQ_ALLOW_TELEMETRY = '1';
    const on = createTelemetry({ key: 'phc_test', host: 'http://127.0.0.1:3999/', appVersion: '0.2.0', distinctId: () => 'uid_1', fetchImpl });
    on.track('ni_turn_finished', { cost_usd: 0.02 });
    await on.flush();
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('http://127.0.0.1:3999/batch/');
    const body = JSON.parse(String(init!.body));
    expect(body.api_key).toBe('phc_test');
    expect(body.batch[0]).toMatchObject({ event: 'ni_turn_finished', distinct_id: 'uid_1', properties: { surface: 'ni', app_version: '0.2.0', cost_usd: 0.02 } });
    delete process.env.SQ_ALLOW_TELEMETRY;
  });
});

describe('drawing (the pane at any display scaling)', () => {
  it('draws without the GPU, so the pane fills at 125% in the DPI-unaware editor', () => {
    const app = { disableHardwareAcceleration: vi.fn() };
    expect(applyRendering(app, {})).toBe('software');
    expect(app.disableHardwareAcceleration).toHaveBeenCalledTimes(1);
  });

  it('keeps the GPU only when TESTFLOW_AGENT_GPU=1 (to reproduce the clipped pane)', () => {
    const app = { disableHardwareAcceleration: vi.fn() };
    expect(applyRendering(app, { TESTFLOW_AGENT_GPU: '1' })).toBe('gpu');
    expect(app.disableHardwareAcceleration).not.toHaveBeenCalled();
  });
});
