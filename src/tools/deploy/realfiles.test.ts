import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { newSequence, newSequenceFile, newStep } from '../../shared/model/factory';
import { path as pathProp } from '../../shared/model/property';
import { readSequenceFile, writeSequenceFile } from '../../files/index';
import { readWorkspace, writeWorkspace } from '../../files/workspace';
import { buildDeployment, newSpec } from './index';
import { analyze, newProject, RF } from '../analyzer/index';

// The same flows on real TestStand XML files, through the files lane.
describe('tools on real sequence files', () => {
  it('round-trips module paths and deploys a workspace of XML files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sq-real-'));
    const bench = join(dir, 'Bench');
    mkdirSync(join(bench, 'code'), { recursive: true });
    mkdirSync(join(bench, 'lib'));
    writeFileSync(join(bench, 'code', 'dmm.py'), 'def read(ch):\n    return 5.0\n');
    writeFileSync(join(dir, 'cal.csv'), 'gain,1\n');
    const main = newSequenceFile();
    main.sequences[0].main.push(
      newStep('Action', 'Read DMM', { adapter: 'Python', module: { adapter: 'Python', path: 'code\\dmm.py', entry: 'read', params: [{ name: 'ch', valueExpr: '1', direction: 'in' }] } }),
      newStep('SequenceCall', 'Measure', { adapter: 'Sequence', module: { adapter: 'Sequence', path: 'lib\\Sub.seq', entry: 'Measure', params: [] } }),
    );
    await writeSequenceFile(main, join(bench, 'Main.seq'));
    const sub = newSequenceFile({ sequences: [newSequence('Measure')] });
    const loader = newStep('Action', 'Load');
    loader.props.fields!.push(pathProp('SourceFile', join(dir, 'cal.csv')));
    sub.sequences[0].main.push(loader);
    await writeSequenceFile(sub, join(bench, 'lib', 'Sub.seq'));
    const back = (await readSequenceFile(join(bench, 'Main.seq'))).doc;
    expect(back.sequences[0].main[0].module?.path).toBe('code\\dmm.py');

    const r1 = await analyze([join(bench, 'Main.seq')], newProject());
    expect(r1.files[0].ok).toBe(true);
    expect(r1.messages.filter((m) => m.ruleId === RF.filesFound)).toHaveLength(0);

    const s = newSpec('Real');
    // Pinned: a Windows target writes rewritten paths with backslashes, and these tests check the forward-slash form.
    s.targetPlatform = 'linux';
    s.source = { kind: 'directory', path: bench, includeSubdirs: true };
    s.imageDir = join(dir, 'image');
    const r = await buildDeployment(s, undefined);
    expect(r.errors).toBe(0);
    for (const f of ['Main.seq', 'lib/Sub.seq', 'code/dmm.py', 'external/cal.csv']) expect(existsSync(join(dir, 'image', ...f.split('/'))), f).toBe(true);
    const staged = (await readSequenceFile(join(dir, 'image', 'lib', 'Sub.seq'))).doc;
    expect(staged.sequences[0].main[0].props.fields!.find((f) => f.name === 'SourceFile')?.value).toBe('../external/cal.csv');

    // A workspace written by the files lane deploys too.
    const ws = { doc: { path: join(bench, 'Bench.tsw'), projects: [{ path: join(bench, 'Bench.tpj'), name: 'Bench', items: [{ kind: 'file' as const, path: join(bench, 'Main.seq') }] }] }, raw: {}, warnings: [] };
    await writeWorkspace(ws, join(bench, 'Bench.tsw'));
    const wsBack = await readWorkspace(join(bench, 'Bench.tsw'));
    expect(wsBack.doc.projects[0].items.length).toBe(1);
    const s2 = { ...s, source: { kind: 'workspace' as const, path: join(bench, 'Bench.tsw'), includeSubdirs: true }, imageDir: join(dir, 'image2') };
    const r2 = await buildDeployment(s2, undefined);
    expect(r2.errors).toBe(0);
    for (const f of ['Bench.tsw', 'Bench.tpj', 'Main.seq', 'lib/Sub.seq', 'code/dmm.py', 'external/cal.csv']) expect(existsSync(join(dir, 'image2', ...f.split('/'))), f).toBe(true);
  });
});
