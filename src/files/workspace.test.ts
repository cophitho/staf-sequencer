import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PROJECT_TPJ, WORKSPACE_TSW } from './__fixtures__/station';
import { readWorkspace, writeWorkspace } from './workspace';

async function probe() {
  const dir = await mkdtemp(join(tmpdir(), 'sq-ws-'));
  await mkdir(join(dir, 'Bench'));
  await writeFile(join(dir, 'Lab.tsw'), WORKSPACE_TSW);
  await writeFile(join(dir, 'Bench', 'Bench.tpj'), PROJECT_TPJ);
  return dir;
}

describe('workspaces', () => {
  it('workspace probe round-trips', async () => {
    const dir = await probe();
    const ws = await readWorkspace(join(dir, 'Lab.tsw'));
    expect(ws.warnings).toEqual([]);
    expect(ws.doc.projects).toEqual([{
      path: join(dir, 'Bench', 'Bench.tpj'), name: 'Bench',
      items: [
        { kind: 'file', path: join(dir, 'Bench', 'Main.seq') },
        { kind: 'folder', name: 'Modules', items: [{ kind: 'file', path: join(dir, 'Bench', 'Modules', 'psu.py') }] },
      ],
    }]);
    // Unchanged: nothing is rewritten.
    expect(await writeWorkspace(ws)).toEqual([]);
    // Saved elsewhere unchanged: byte-for-byte the same text.
    const copy = join(dir, 'Copy.tsw');
    await writeWorkspace(ws, copy);
    expect((await readFile(copy, 'utf8')).replace(/^\uFEFF/, '')).toBe(WORKSPACE_TSW.replace(/\n/g, '\r\n'));

    // An edit: add a file to the folder and a new project.
    ws.doc.projects[0].items.push({ kind: 'file', path: join(dir, 'Bench', 'Report.xml') });
    ws.doc.projects.push({ path: join(dir, 'Extra', 'Extra.tpj'), name: 'Extra', items: [{ kind: 'file', path: join(dir, 'Extra', 'A.seq') }] });
    await mkdir(join(dir, 'Extra'));
    const written = await writeWorkspace(ws);
    expect(written.sort()).toEqual([join(dir, 'Bench', 'Bench.tpj'), join(dir, 'Extra', 'Extra.tpj'), join(dir, 'Lab.tsw')].sort());
    const again = await readWorkspace(join(dir, 'Lab.tsw'));
    expect(again.doc.projects).toEqual(ws.doc.projects);
    const tsw = await readFile(join(dir, 'Lab.tsw'), 'utf8');
    expect(tsw).toContain('<value>kept as is</value>');
    expect(tsw).toContain('<value>Extra\\Extra.tpj</value>');
  });
});
