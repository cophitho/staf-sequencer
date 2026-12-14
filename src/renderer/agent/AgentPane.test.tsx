// The agent pane (Task 63): the add-on pane's DOM classes and behaviour, rendered without Electron. The harness's
// events go through the same handler (store.onChat) the live pane uses.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { newSequence, newSequenceFile, newStep } from '../../shared/model/factory';
import { useDocs } from '../store/docs';
import { AgentPane, PLACEHOLDER } from './AgentPane';
import { editSymbol, toolLabel } from './labels';
import { onChat, useAgent } from './store';

function openPsu() {
  const vin = newStep('NumericLimitTest', 'Measure Vin');
  const doc = newSequenceFile({ path: '/bench/PSU_EOL.seq', sequences: [newSequence('MainSequence', { main: [vin] })] });
  useDocs.setState({
    docs: { sf1: doc },
    infos: { sf1: { docId: 'sf1', path: doc.path, name: 'PSU_EOL.seq', dirty: true, locked: false } },
    order: ['sf1'],
    selection: { docId: 'sf1', sequence: 'MainSequence', group: 'Main', stepIds: [vin.id] },
  });
}

// Server rendering reads a zustand store's initial state object; copy the live state into it before each render.
function render(): string {
  Object.assign(useAgent.getInitialState(), useAgent.getState());
  Object.assign(useDocs.getInitialState(), useDocs.getState());
  return renderToString(<AgentPane />);
}

beforeEach(() => {
  useAgent.setState({ hello: null, signedIn: false, meter: { label: 'AI –', cls: '' }, busy: false, status: '', log: [], streaming: null });
});

describe('agent pane', () => {
  it('signed out: the sign-in form', () => {
    useAgent.setState({ hello: { version: '1', config: { project: 'testflow4p0', source: 'dev' }, auth: { signedIn: false } } });
    const html = render();
    expect(html).toContain('class="tf-agent"');
    expect(html).toContain('TestFlow Agent');
    expect(html).toContain('Sign up');
    expect(html).toContain('Development build · staging (testflow4p0)');
    expect(html).not.toContain('New chat');
  });

  it('signed in: meter, context pills, chat, confirm and change cards', () => {
    openPsu();
    useAgent.setState({ hello: { version: '1', config: { project: 'p', source: 'config.json' }, auth: { signedIn: true, email: 'a@b.com', uid: 'u' } }, signedIn: true, meter: { label: 'AI 42%', cls: '' } });
    onChat({ type: 'message-start' });
    onChat({ type: 'text-delta', text: 'Adding **Measure V33** with ' });
    onChat({ type: 'text-delta', text: 'limits `3.2..3.4 V`.' });
    onChat({ type: 'tool', name: 'ts_add_step', input: { type: 'NumericLimitTest', name: 'Measure V33' } });
    onChat({ type: 'confirm', id: 'ask_1', title: 'Run MainSequence of the open file?', detail: 'Instruments may move.', yes: 'Run', no: 'Not now' });
    onChat({ type: 'change', changeId: 'chg_1', edits: ['+ Main[1] "Measure V33" (NumericLimitTest) in MainSequence', '~ "Measure Vin" in MainSequence Main: Limits.High 12.2 -> 12.15'] });
    const html = render();
    for (const cls of ['top', 'meter', 'ctx', 'pill', 'dot on', 'log', 'a', 'tool', 'card confirm', 'card', 'drow', 'sym add', 'sym mod', 'acts', 'btn ink', 'composer', 'send']) {
      expect(html, cls).toContain(`class="${cls}"`);
    }
    expect(html).toContain('AI 42%');
    expect(html).toContain('PSU_EOL.seq');
    expect(html).toContain(' › MainSequence · unsaved');
    expect(html).toContain('<span class="pill">selected <b>Measure Vin</b></span>');
    expect(html).toContain(`placeholder="${PLACEHOLDER}"`);
    expect(PLACEHOLDER).toBe('Ask, build or change something in this sequence');
    expect(html).toContain('<b>Measure V33</b>');
    expect(html).toContain('<code>3.2..3.4 V</code>');
    expect(html).toContain('Added NumericLimitTest &quot;Measure V33&quot;');
    expect(html).toContain('Keep');
    expect(html).toContain('Undo all');
    expect(html).toContain('2 edits · unsaved');
    // One assistant entry for the streamed text, then the cards.
    expect(useAgent.getState().log.map((e) => e.kind)).toEqual(['a', 'tool', 'confirm', 'change']);
    // A static page of the pane for the screenshot (SQ_AGENT_PANE_HTML=<file>), with the theme's tokens.
    const out = process.env.SQ_AGENT_PANE_HTML;
    if (out) {
      const css = ['classic.css'].map((f) => readFileSync(join(__dirname, '../theme', f), 'utf8')).join('\n')
        + readFileSync(join(__dirname, 'agent.css'), 'utf8');
      const fonts = ':root{--font: system-ui, -apple-system, "Segoe UI", sans-serif; --font-mono: ui-monospace, "SF Mono", Consolas, monospace;} body{margin:0}';
      writeFileSync(out, `<!doctype html><html data-theme="classic"><head><meta charset="utf-8"><style>${css}\n${fonts}</style></head><body><div style="width:400px;height:820px;border-right:1px solid var(--border)">${render()}</div></body></html>`);
    }
    onChat({ type: 'change-closed', changeId: 'chg_1', kept: true });
    expect(useAgent.getState().log.at(-1)).toMatchObject({ kind: 'change', settled: 'Kept' });
    onChat({ type: 'done' });
    expect(useAgent.getState().busy).toBe(false);

  });

  it('tool labels and edit symbols', () => {
    expect(toolLabel('ts_context')).toBe('Read Test Sequencer');
    expect(toolLabel('ts_run_control', { action: 'terminate' })).toBe('Terminate the run');
    expect(toolLabel('ts_set_step', { step: 'Measure Iq' })).toBe('Changed step "Measure Iq"');
    expect(editSymbol('> "A" to Main[0]')).toEqual({ sym: '→', cls: 'mod', text: '"A" to Main[0]' });
    expect(editSymbol('- "A" from Main').cls).toBe('del');
  });
});
