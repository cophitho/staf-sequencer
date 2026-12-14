import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { newSequence, newSequenceFile, newStep } from '../../shared/model/factory';
import { container, path as pathProp } from '../../shared/model/property';
import { jsonFiles, readDocFile, writeDocFile } from '../common/testing';
import { toJson } from '../common/doc-json';
import { runDeploy } from '../../cli/sq-deploy';
import { buildDeployment, destinationFor, DestinationAllocator, excluded, newSpec, readManifest, which, writeSpec, type DeploySpec } from './index';

/** An example workspace whose sequence files reach every kind of dependency. */
function exampleWorkspace(): { dir: string; bench: string; ext: string } {
  const dir = mkdtempSync(join(tmpdir(), 'sq-deploy-'));
  const bench = join(dir, 'Bench');
  const ext = join(dir, 'ext');
  for (const d of ['code', 'lib', 'models', 'steptypes']) mkdirSync(join(bench, d), { recursive: true });
  mkdirSync(ext);
  writeFileSync(join(bench, 'Bench.tsw'), toJson({ path: join(bench, 'Bench.tsw'), projects: [{ path: 'Bench.tpj', name: 'Bench', items: [{ kind: 'file', path: 'Main.seq' }] }] }));
  writeFileSync(join(bench, 'Bench.tpj'), 'project');
  writeFileSync(join(bench, 'notes.txt'), 'not in the workspace');
  writeFileSync(join(bench, 'code', 'dmm.py'), 'def read(ch):\n    return 5.0\n');
  writeFileSync(join(bench, 'code', 'util.py'), 'def helper():\n    pass\n');
  writeFileSync(join(bench, 'steptypes', 'edit.py'), 'def edit():\n    pass\n');
  writeFileSync(join(ext, 'cal.csv'), 'gain,1.0\n');

  const main = newSequenceFile({ modelOption: { kind: 'file', path: 'models/Custom.seq' } });
  main.sequences[0].main.push(
    newStep('Action', 'Read DMM', { adapter: 'Python', module: { adapter: 'Python', path: 'code/dmm.py', entry: 'read', params: [] } }),
    newStep('SequenceCall', 'Measure', { adapter: 'Sequence', module: { adapter: 'Sequence', path: 'lib\\Sub.seq', entry: 'Measure', params: [] } }),
  );
  main.types.push({ name: 'MyStep', version: '1.0.0.0', kind: 'StepType', root: container('Step'), sourceFile: '', stepType: { substeps: [{ kind: 'Edit', name: 'Edit', module: { adapter: 'Python', path: 'steptypes/edit.py', entry: 'edit', params: [] } }], codeTemplates: [] } });
  writeDocFile(join(bench, 'Main.seq'), main);

  const sub = newSequenceFile();
  sub.sequences = [newSequence('Measure')];
  const loader = newStep('PropertyLoader', 'Load limits');
  loader.props.fields!.push(pathProp('SourceFile', join(ext, 'cal.csv')));
  sub.sequences[0].main.push(
    newStep('Action', 'Helper', { adapter: 'Python', module: { adapter: 'Python', path: '..\\code\\util.py', entry: 'helper', params: [] } }),
    loader,
    newStep('SequenceCall', 'Dynamic', { adapter: 'Sequence', module: { adapter: 'Sequence', entry: 'X', params: [], seqCall: { fileExpr: 'Locals.FilePath' } } }),
  );
  writeDocFile(join(bench, 'lib', 'Sub.seq'), sub);
  writeDocFile(join(bench, 'models', 'Custom.seq'), newSequenceFile());
  return { dir, bench, ext };
}

function spec(bench: string, over: Partial<DeploySpec> = {}): DeploySpec {
  const s = newSpec('Power Station');
  // Pinned: a Windows target writes rewritten paths with backslashes, and these tests check the forward-slash form.
  s.targetPlatform = 'linux';
  s.source = { kind: 'workspace', path: join(bench, 'Bench.tsw'), includeSubdirs: true };
  s.imageDir = join(bench, '..', 'out', 'image');
  s.installerDir = join(bench, '..', 'out', 'installer');
  s.installer = { ...s.installer, identifier: 'com.example.powerstation', manufacturer: 'Example', entryFile: 'Main.seq' };
  return { ...s, ...over };
}

describe('Deployment Utility', () => {
  it('deployment of example workspace stages every dependency', async () => {
    const { bench } = exampleWorkspace();
    const s = spec(bench);
    const r = await buildDeployment(s, undefined, { deps: { files: jsonFiles } });
    expect(r.errors).toBe(0);
    const image = r.stage!.imageDir;
    const expected = ['Bench.tsw', 'Bench.tpj', 'Main.seq', 'lib/Sub.seq', 'code/dmm.py', 'code/util.py', 'models/Custom.seq', 'steptypes/edit.py', 'external/cal.csv'];
    for (const f of expected) expect(existsSync(join(image, ...f.split('/'))), f).toBe(true);
    expect(existsSync(join(image, 'notes.txt'))).toBe(false);
    expect(r.stage!.manifest.files.map((f) => f.path).sort()).toEqual([...expected].sort());
    expect(r.stage!.manifest.files.every((f) => /^[0-9a-f]{64}$/.test(f.sha256))).toBe(true);
    // The staged Sub.seq points at the staged copies with relative paths.
    const staged = readDocFile(join(image, 'lib', 'Sub.seq'));
    const steps = staged.sequences[0].main;
    expect(steps[0].module!.path).toBe('../code/util.py');
    expect(steps[1].props.fields!.find((f) => f.name === 'SourceFile')!.value).toBe('../external/cal.csv');
    // The run-time file choice is flagged for manual adding.
    expect(r.log.some((e) => e.code === 121 && /Locals\.FilePath/.test(e.message))).toBe(true);
    expect(r.analysis!.dynamic).toHaveLength(1);
    expect(r.analysis!.items.find((i) => i.dest === 'steptypes/edit.py')!.reason).toBe('substep');
    expect(r.analysis!.items.find((i) => i.dest === 'models/Custom.seq')!.reason).toBe('model');
  });

  it('builds a patch with only changed files', async () => {
    const { bench, dir } = exampleWorkspace();
    const full = await buildDeployment(spec(bench), undefined, { deps: { files: jsonFiles } });
    expect(full.ok).toBe(true);
    writeFileSync(join(bench, 'code', 'dmm.py'), 'def read(ch):\n    return 5.1\n');
    const patch = await buildDeployment(spec(bench, { mode: 'patch', patchBase: join(full.stage!.imageDir, 'deployment.json'), imageDir: join(dir, 'out', 'patch') }), undefined, { deps: { files: jsonFiles } });
    expect(patch.ok).toBe(true);
    const m = await readManifest(join(dir, 'out', 'patch'));
    expect(m.mode).toBe('patch');
    expect(m.files.map((f) => f.path)).toEqual(['code/dmm.py']);
    expect(existsSync(join(dir, 'out', 'patch', 'Main.seq'))).toBe(false);
    expect(m.unchanged).toContain('Main.seq');
  });

  it('writes installer recipes with the runtime and builds where the tool exists', async () => {
    const { bench, dir } = exampleWorkspace();
    const runtime = join(dir, 'runtime');
    mkdirSync(join(runtime, 'bin'), { recursive: true });
    writeFileSync(join(runtime, 'bin', 'sq-run'), '#!/bin/sh\necho run\n');
    const s = spec(bench, { installers: ['nsis', 'pkg', 'deb', 'rpm'] });
    s.installer.runtimePath = runtime;
    const r = await buildDeployment(s, undefined, { deps: { files: jsonFiles } });
    expect(r.errors).toBe(0);
    const by = Object.fromEntries(r.installers.map((i) => [i.kind, i]));
    const nsi = readFileSync(by.nsis.recipe, 'utf8');
    expect(nsi).toMatch(/File \/r ".*image\\\*\.\*"/);
    expect(nsi).toMatch(/SetOutPath "\$INSTDIR\\runtime"/);
    expect(readFileSync(join(dir, 'out', 'installer', 'deb', 'com-example-powerstation_1.0.0', 'DEBIAN', 'control'), 'utf8')).toMatch(/Package: com-example-powerstation/);
    expect(existsSync(join(dir, 'out', 'installer', 'deb', 'com-example-powerstation_1.0.0', 'opt', 'com-example-powerstation', 'runtime', 'bin', 'sq-run'))).toBe(true);
    expect(readFileSync(by.rpm.recipe, 'utf8')).toMatch(/%install/);
    expect(readFileSync(join(dir, 'out', 'installer', 'pkg', 'payload', 'bin', 'run.sh'), 'utf8')).toMatch(/app\/Main\.seq/);
    for (const kind of ['nsis', 'pkg', 'deb', 'rpm'] as const) {
      const tool = { nsis: 'makensis', pkg: 'pkgbuild', deb: 'dpkg-deb', rpm: 'rpmbuild' }[kind];
      if (await which(tool)) expect(by[kind].built && existsSync(by[kind].built!), `${kind} built`).toBe(true);
      else expect(by[kind].skipped, `${kind} skipped`).toMatch(/not installed/); // the platform tool is missing here
    }
  }, 60_000);

  it('sq-deploy builds from a spec and fails on missing dependencies', async () => {
    const { bench, dir } = exampleWorkspace();
    const specFile = join(dir, 'station.tsqd');
    await writeSpec(spec(bench), specFile);
    const out: string[] = [];
    const io = { out: (x: string) => out.push(x), err: (x: string) => out.push(x) };
    expect(await runDeploy([specFile, '--analyze', '--json'], io, jsonFiles)).toBe(0);
    expect(JSON.parse(out.join('')).items.length).toBe(9);
    writeDocFile(join(bench, 'Main.seq'), { ...readDocFile(join(bench, 'Main.seq')), modelOption: { kind: 'file', path: 'models/Gone.seq' } });
    expect(await runDeploy([specFile, '--image', join(dir, 'img2')], { out: () => undefined, err: () => undefined }, jsonFiles)).toBe(1);
    expect(await runDeploy([], { out: () => undefined, err: () => undefined }, jsonFiles)).toBe(2);
  });

  it('renames case-only destination collisions for a Windows station', () => {
    const root = join(tmpdir(), 'sq-root');
    const win = { ...newSpec('Station'), targetPlatform: 'win32' as const };
    // Foo.txt is already taken; on NTFS foo.txt is the same file, so it must be renamed.
    const winTaken = new DestinationAllocator(win);
    winTaken.add('Foo.txt');
    expect(destinationFor(join(root, 'foo.txt'), root, win, winTaken)).toBe('foo-2.txt');
    const linux = { ...newSpec('Station'), targetPlatform: 'linux' as const };
    if (process.platform !== 'win32') {
      const linuxTaken = new DestinationAllocator(linux);
      linuxTaken.add('Foo.txt');
      expect(destinationFor(join(root, 'foo.txt'), root, linux, linuxTaken)).toBe('foo.txt');
    }
  });

  it('allocates many colliding destinations incrementally with unchanged suffixes', () => {
    const win = { ...newSpec('Station'), targetPlatform: 'win32' as const };
    const alloc = new DestinationAllocator(win);
    const dests: string[] = [];
    for (let i = 0; i < 2000; i++) {
      // Alternate case so every allocation after the first is a case-only collision on Windows.
      const dest = alloc.claim(i % 2 ? 'FOO.txt' : 'foo.txt');
      alloc.add(dest);
      dests.push(dest);
    }
    expect(dests[0]).toBe('foo.txt');
    expect(dests[1]).toBe('FOO-2.txt');
    expect(dests[2]).toBe('foo-3.txt');
    expect(dests[1999]).toBe('FOO-2000.txt');
    expect(new Set(dests.map((d) => d.toLowerCase())).size).toBe(2000);
    // Exact collisions rename on case-sensitive targets too.
    const linux = { ...newSpec('Station'), targetPlatform: 'linux' as const };
    if (process.platform !== 'win32') {
      const a = new DestinationAllocator(linux);
      a.add('foo.txt'); a.add('foo-2.txt');
      expect(a.claim('foo.txt')).toBe('foo-3.txt');
      expect(a.claim('Foo.txt')).toBe('Foo.txt');
    }
  });

  it('matches exclude patterns', () => {
    expect(excluded('a/b.bak', ['*.bak'])).toBe(true);
    expect(excluded('build/x.seq', ['build/'])).toBe(true);
    expect(excluded('x/build/y', ['build/'])).toBe(true);
    expect(excluded('code/x.py', ['*.bak', 'build/'])).toBe(false);
    expect(excluded('deep/a/x.log', ['**/x.log'])).toBe(true);
  });
});
