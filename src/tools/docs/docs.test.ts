import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { newSequence, newSequenceFile, newStep } from '../../shared/model/factory';
import { array, container, num, str } from '../../shared/model/property';
import { PropFlags } from '../../shared/model/flags';
import type { SequenceFileDoc } from '../../shared/model/doc';
import { jsonFiles, writeDocFile } from '../common/testing';
import { sequenceFileDocumentation, workspaceDocumentation } from './index';

function doc(): SequenceFileDoc {
  const d = newSequenceFile({ path: '/lab/Power.seq' });
  d.props.fields!.push(str('Comment', 'Power supply checks.'));
  d.fileGlobals.fields!.push(num('Port', 3), { ...str('Secret', 'x'), flags: PropFlags.Hidden }, array('Gains', { kind: 'Number' }, [num('', 1), num('', 2), num('', 3)]));
  const main = d.sequences[0];
  main.comment = 'Checks the 5 V rail.';
  main.locals.fields!.push(container('Cal', [num('Offset', 0.1)]));
  const t = newStep('NumericLimitTest', 'Measure 5V', { adapter: 'Python', module: { adapter: 'Python', path: 'dmm.py', entry: 'read_volts', params: [{ name: 'ch', valueExpr: '1', direction: 'in' }] } });
  t.props.fields!.push(container('Limits', [num('Low', 4.75), num('High', 5.25)]), str('Comp', 'GELE'), str('Units', 'V'));
  t.settings.precondition = 'Locals.Cal.Offset < 1';
  t.comment = 'Rail under load.';
  const call = newStep('SequenceCall', 'Discharge', { adapter: 'Sequence', module: { adapter: 'Sequence', entry: 'Discharge', params: [] } });
  const iff = newStep('If', 'If hot');
  iff.props.fields!.push(str('ConditionExpr', 'FileGlobals.Port > 2'));
  main.main.push(iff, t, newStep('End', 'End'), call);
  d.sequences.push(newSequence('Discharge'));
  return d;
}

describe('documentation generator', () => {
  it('documents steps, limits, modules and variables in HTML', () => {
    const html = sequenceFileDocumentation(doc(), { format: 'html' }, undefined, new Date('2026-12-14T00:00:00Z'));
    expect(html).toMatch(/<h1>Power\.seq<\/h1>/);
    expect(html).toMatch(/Power supply checks\./);
    expect(html).toMatch(/Measure 5V/);
    expect(html).toMatch(/4\.75 &lt;= x &lt;= 5\.25 V/);
    expect(html).toMatch(/dmm\.py &gt; read_volts\(1\)/);
    expect(html).toMatch(/Precondition: Locals\.Cal\.Offset &lt; 1/);
    expect(html).toMatch(/If FileGlobals\.Port &gt; 2/);
    expect(html).toMatch(/Call Discharge/);
    expect(html).toMatch(/Cal\.Offset/);
    expect(html).toMatch(/Gains\[2\]/);
    expect(html).not.toMatch(/Secret/);
    expect(html).toMatch(/padding-left:20px">Measure 5V/); // indented inside the If block
  });

  it('honours the include options and writes Markdown', () => {
    const md = sequenceFileDocumentation(doc(), { format: 'markdown', showLocals: false, showLimits: false, showHiddenProperties: true, maxArrayElements: 1 });
    expect(md).toMatch(/^# Power\.seq/);
    expect(md).toMatch(/\| # \| Step \| Type \| Module \| Settings \| Comment \|/);
    expect(md).not.toMatch(/#### Locals/);
    expect(md).toMatch(/Secret/);
    expect(md).toMatch(/Gains\[0\]/);
    expect(md).not.toMatch(/Gains\[1\]/);
    expect(md).toMatch(/2 more/);
    const bare = sequenceFileDocumentation(doc(), { format: 'markdown', showSteps: false, showFileGlobals: false });
    expect(bare).not.toMatch(/Measure 5V/);
    expect(bare).not.toMatch(/File Globals/);
  });

  it('documents a workspace in HTML, Markdown and CSV', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sq-docs-'));
    writeDocFile(join(dir, 'Power.seq'), { ...doc(), fileVersion: '26.0.0.1' });
    writeFileSync(join(dir, 'dmm.py'), 'def read_volts(ch):\n  return 5\n');
    const ws = { path: join(dir, 'Bench.tsw'), projects: [{ path: 'Bench.tpj', name: 'Bench', items: [{ kind: 'file' as const, path: 'Power.seq' }, { kind: 'folder' as const, name: 'Code', items: [{ kind: 'file' as const, path: 'dmm.py' }, { kind: 'file' as const, path: 'gone.py' }] }] }] };
    const html = await workspaceDocumentation(ws, ws.path!, { format: 'html', fileVersion: true }, jsonFiles);
    expect(html).toMatch(/Number of files: 2 \(1 missing\)/);
    expect(html).toMatch(/26\.0\.0\.1/);
    expect(html).toMatch(/Python module/);
    const csv = await workspaceDocumentation(ws, ws.path!, { format: 'csv', absolutePath: true, modificationDate: false });
    expect(csv.split('\n')[0]).toBe('Project,Folder,File,Format');
    expect(csv).toContain(join(dir, 'dmm.py'));
    const md = await workspaceDocumentation(ws, ws.path!, { format: 'markdown' });
    expect(md).toMatch(/\| Bench \| Code \| gone\.py \| Python module \| missing \|/);
  });
});
