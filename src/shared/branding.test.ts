// Rebrand guard: the product is STAF Sequencer. "Test Sequencer" may only appear as
// MIT attribution to the upstream project, or naming the TestFlow add-on's own
// "Convert for Test Sequencer" command in TestStand (a factual external name).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..');
const ALLOWED = [/Based on Test Sequencer by TestFlow/, /Convert for Test Sequencer/];

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(tsx?|html)$/.test(name)) out.push(p);
  }
  return out;
}

describe('branding', () => {
  it('no user-visible "Test Sequencer" outside attribution', () => {
    const offenders: string[] = [];
    for (const file of walk(SRC)) {
      if (file === __filename) continue;
      readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        if (line.includes('Test Sequencer') && !line.includes('STAF Sequencer') && !ALLOWED.some((re) => re.test(line))) {
          offenders.push(`${relative(SRC, file)}:${i + 1}: ${line.trim()}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  it('agent pane is branded AI Agent, TestFlow only for the account service', () => {
    const pane = readFileSync(join(SRC, 'renderer/agent/AgentPane.tsx'), 'utf8');
    expect(pane).toContain('<h1>AI Agent</h1>');
    expect(pane).not.toContain('TestFlow Agent');
    expect(pane).toContain('TestFlow account');
  });
});
