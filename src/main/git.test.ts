import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as git from './git';

async function repo(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'sq-git-'));
  await git.init(dir);
  await git.setConfig(dir, 'Test Engineer', 'engineer@example.com');
  return dir;
}

describe('git (Source Control, Task 59)', () => {
  it('stages, commits, shows history and badges', async () => {
    const dir = await repo();
    writeFileSync(join(dir, 'Main.seq'), 'one');
    writeFileSync(join(dir, 'Other.seq'), 'two');
    let st = await git.repoState(dir);
    expect(st.isRepo).toBe(true);
    expect(st.files.map((f) => f.path).sort()).toEqual(['Main.seq', 'Other.seq']);
    expect((await git.badges([join(dir, 'Main.seq')]))[join(dir, 'Main.seq')]).toBe('untracked');
    await git.stage(dir, ['Main.seq']);
    expect((await git.badges([join(dir, 'Main.seq')]))[join(dir, 'Main.seq')]).toBe('added');
    await git.commit(dir, 'Add main sequence');
    writeFileSync(join(dir, 'Main.seq'), 'one changed');
    const b = await git.badges([join(dir, 'Main.seq'), join(dir, 'Other.seq')]);
    expect(b[join(dir, 'Main.seq')]).toBe('modified');
    expect(b[join(dir, 'Other.seq')]).toBe('untracked');
    const hist = await git.log(dir, 'Main.seq');
    expect(hist[0].subject).toBe('Add main sequence');
    expect(await git.showFile(dir, 'HEAD', 'Main.seq')).toBe('one');
    await git.discard(dir, ['Main.seq']);
    expect(readFileSync(join(dir, 'Main.seq'), 'utf8')).toBe('one');
    await git.ignore(dir, 'Other.seq');
    st = await git.repoState(dir);
    expect(st.files.map((f) => f.path)).toEqual(['.gitignore']);
  });

  it('branches, merges and pushes only when called', async () => {
    const remote = mkdtempSync(join(tmpdir(), 'sq-remote-'));
    await git.raw(remote, ['init', '-q', '--bare']);
    const dir = await repo();
    writeFileSync(join(dir, 'Main.seq'), 'base');
    await git.stage(dir, ['Main.seq']);
    await git.commit(dir, 'Base');
    await git.raw(dir, ['remote', 'add', 'origin', remote]);
    const main = (await git.currentBranch(dir))!;
    await git.createBranch(dir, 'feature');
    writeFileSync(join(dir, 'Feature.seq'), 'f');
    await git.stage(dir, ['Feature.seq']);
    await git.commit(dir, 'Feature');
    await git.checkout(dir, main);
    expect((await git.branches(dir)).map((x) => x.name)).toContain('feature');
    const r = await git.merge(dir, 'feature');
    expect(r.ok).toBe(true);
    expect(await git.raw(remote, ['branch', '--list'])).toBe('');
    await git.push(dir);
    expect(await git.raw(remote, ['branch', '--list'])).toMatch(main);
  });

  it('sets up sq-diff as difftool, mergetool and .seq merge driver', async () => {
    const dir = await repo();
    await git.setUpDiffTools(dir, 'sq-diff');
    expect(await git.raw(dir, ['config', 'difftool.sqdiff.cmd'])).toMatch(/sq-diff "\$LOCAL" "\$REMOTE"/);
    expect(await git.raw(dir, ['config', 'merge.testsequencer.driver'])).toMatch(/--merge/);
    expect(readFileSync(join(dir, '.gitattributes'), 'utf8')).toContain(git.MERGE_ATTRIBUTE);
  });
});
