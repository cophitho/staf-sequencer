// End-to-end tests for the built-in Live MCP Server (Streamable HTTP JSON-RPC) and
// per-change +/-/~ Accept/Reject review store.
import { afterEach, describe, expect, it } from 'vitest';
import { newSequence, newSequenceFile } from '../shared/model/factory';
import { field, num, resolve } from '../shared/model/property';
import { getStepType } from '../shared/steps/catalog';
import '../shared/steps/builtins/index';
import { SeqDocStore } from '../shared/store/doc-store';
import { McpReviewStore } from './mcp-review';
import { StafMcpServer } from './mcp-server';

async function rpc(url: string, body: unknown, token?: string) {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

function makeDoc() {
  const s1 = getStepType('NumericLimitTest')!.create('Check 5V');
  const lo = resolve(s1.props, 'Limits.Low');
  const hi = resolve(s1.props, 'Limits.High');
  if (lo) lo.value = 4.5;
  if (hi) hi.value = 5.5;
  const s2 = getStepType('Label')!.create('Keep Me');
  const seq = newSequence('MainSequence', { main: [s1, s2], locals: { name: 'Locals', kind: 'Container', flags: 0, fields: [num('Gain', 1)] } });
  return newSequenceFile({ path: 'Demo.seq', sequences: [seq], modelOption: { kind: 'none' } });
}

describe('StafMcpServer & McpReviewStore', () => {
  const servers: StafMcpServer[] = [];

  afterEach(async () => {
    while (servers.length) await servers.pop()!.stop();
  });

  it('serves MCP over Streamable HTTP and supports surgical per-change +/-/~ accept & reject', async () => {
    const store = new SeqDocStore();
    const docId = store.open(makeDoc(), 'Demo.seq');
    const review = new McpReviewStore(store);
    const server = new StafMcpServer({
      store,
      review,
      getActiveView: () => ({ docId, sequence: 'MainSequence' }),
    });
    servers.push(server);

    const status = await server.start({ port: 0, allowRun: false });
    expect(status.running).toBe(true);
    expect(status.host).toBe('127.0.0.1');

    // Health check
    const health = await (await fetch(`http://127.0.0.1:${status.port}/health`)).json();
    expect(health).toMatchObject({ ok: true, name: 'staf-sequencer-mcp', pendingCount: 0 });

    // Initialize + tools/list
    const init = await rpc(status.url, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'vitest', version: '1.0' } },
    });
    expect(init.status).toBe(200);
    expect(init.json.result.serverInfo.name).toBe('staf-sequencer');

    const listed = await rpc(status.url, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    const toolNames = (listed.json.result.tools as { name: string }[]).map((t) => t.name);
    expect(toolNames).toContain('staf_add_step');
    expect(toolNames).toContain('staf_update_step');
    expect(toolNames).toContain('staf_delete_step');
    expect(toolNames).toContain('staf_set_variable');

    // 1. Add step (+)
    const added = await rpc(status.url, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'staf_add_step',
        arguments: { type: 'Label', name: 'AI Added Step', props: { Description: 'Hello' } },
      },
    });
    const addId = JSON.parse(added.json.result.content[0].text).pendingChangeId as string;
    expect(store.get(docId).sequences[0].main.map((s) => s.name)).toContain('AI Added Step');

    // 2. Modify step (~)
    const updated = await rpc(status.url, {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'staf_update_step',
        arguments: { step: 'Check 5V', props: { 'Limits.Low': 4.8 } },
      },
    });
    const modId = JSON.parse(updated.json.result.content[0].text).pendingChangeId as string;
    const modStep = store.get(docId).sequences[0].main.find((s) => s.name === 'Check 5V')!;
    expect(resolve(modStep.props, 'Limits.Low')?.value).toBe(4.8);

    // 3. Delete step (-)
    const deleted = await rpc(status.url, {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'staf_delete_step',
        arguments: { step: 'Keep Me' },
      },
    });
    const delId = JSON.parse(deleted.json.result.content[0].text).pendingChangeId as string;
    expect(store.get(docId).sequences[0].main.some((s) => s.name === 'Keep Me')).toBe(false);

    // 4. Set variable
    await rpc(status.url, {
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: {
        name: 'staf_set_variable',
        arguments: { scope: 'Locals', name: 'TargetV', kind: 'Number', value: 12 },
      },
    });
    expect(review.list(docId).length).toBe(4);

    // Surgical REJECT of modified step ONLY -> restores 4.5 while keeping added step & deleted ghost!
    expect(review.reject(modId).ok).toBe(true);
    const restored5V = store.get(docId).sequences[0].main.find((s) => s.name === 'Check 5V')!;
    expect(resolve(restored5V.props, 'Limits.Low')?.value).toBe(4.5);
    expect(store.get(docId).sequences[0].main.some((s) => s.name === 'AI Added Step')).toBe(true);

    // Surgical REJECT of deleted step -> restores "Keep Me" at exact index 1!
    expect(review.reject(delId).ok).toBe(true);
    expect(store.get(docId).sequences[0].main[1]?.name).toBe('Keep Me');

    // Accept the added step -> stays in sequence, leaves pending list
    expect(review.accept(addId)).toBe(true);
    expect(store.get(docId).sequences[0].main.some((s) => s.name === 'AI Added Step')).toBe(true);

    // Reject remaining variable change via rejectAll
    expect(review.rejectAll(docId)).toBe(1);
    expect(field(store.get(docId).sequences[0].locals, 'TargetV')).toBeUndefined();
    expect(review.list(docId).length).toBe(0);

    // Execution disabled by default
    const runRes = await rpc(status.url, {
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'staf_run_sequence', arguments: {} },
    });
    expect(runRes.json.result.isError).toBe(true);
  });

  it('enforces optional Bearer token auth', async () => {
    const store = new SeqDocStore();
    const review = new McpReviewStore(store);
    const server = new StafMcpServer({ store, review });
    servers.push(server);

    const status = await server.start({ port: 0, token: 'top-secret' });
    expect(status.hasToken).toBe(true);

    const unauth = await rpc(status.url, { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    expect(unauth.status).toBe(401);

    const auth = await rpc(status.url, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, 'top-secret');
    expect(auth.status).toBe(200);
    expect(auth.json.result.tools.length).toBe(10);
  });
});
