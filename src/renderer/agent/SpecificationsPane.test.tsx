// The Specifications pane's diff card: each proposed limit beside the spec value it is held to, wider ones flagged.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { SpecProposal } from '../../shared/ipc/agent';
import { ProposalCard, limitText, specText } from './SpecificationsPane';

const proposal: SpecProposal = {
  tests: [
    { name: 'Measure Output voltage (VOUT)', type: 'NumericLimitTest', comp: 'GELE', low: 4.9, high: 5.1, units: 'V', dataSource: 'Locals.VOUT', requirements: ['REQ-1'], spec: { min: 4.9, max: 5.1, units: 'V', source: 'page 1 line 3' } },
    { name: 'Measure Quiescent current (IQ)', type: 'NumericLimitTest', comp: 'LE', low: 60, high: 0, units: 'mA', dataSource: 'Locals.IQ', requirements: ['REQ-2'], spec: { max: 50, units: 'mA', source: 'page 1 line 4' }, wider: 'REQ-2: the high limit 60 is above the spec Max 50 mA.' },
  ],
  skipped: [{ id: 'REQ-4', reason: 'The spec gives no Min or Max, only a typical value: there is no limit to test against.' }],
};

describe('specifications pane', () => {
  it('shows the spec value beside each proposed limit and blocks a wider one', () => {
    expect(limitText(proposal.tests[0])).toBe('4.9 <= x <= 5.1 V');
    expect(specText(proposal.tests[0])).toBe('4.9 to 5.1 V');
    expect(specText(proposal.tests[1])).toBe('max 50 mA');
    const html = renderToString(<div className="tf-agent tf-specs"><ProposalCard proposal={proposal} onAdd={() => {}} /></div>);
    expect(html).toContain('<span class="slimit">4.9 &lt;= x &lt;= 5.1 V</span><span class="sspec">spec 4.9 to 5.1 V</span><span class="sreq">REQ-1</span>');
    expect(html).toContain('class="srow wider"');
    expect(html).toContain('above the spec Max 50 mA');
    expect(html).toContain('2 tests · 1 wider than spec');
    expect(html).toMatch(/<button class="btn ink" disabled="">Add to sequence<\/button>/);
    const out = process.env.SQ_SPECS_PANE_HTML;
    if (out) {
      const css = ['../theme/classic.css', 'agent.css', 'specs.css'].map((f) => readFileSync(join(__dirname, f), 'utf8')).join('\n');
      writeFileSync(out, `<!doctype html><html data-theme="classic"><head><meta charset="utf-8"><style>${css}:root{--font: system-ui, sans-serif; --font-mono: ui-monospace, monospace; --fs: 12px} body{margin:0}</style></head><body><div style="width:900px;height:300px">${html}</div></body></html>`);
    }
  });
});
