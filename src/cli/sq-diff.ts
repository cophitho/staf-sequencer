// sq-diff: semantic diff and three-way merge of sequence files (Task 57). Works as a git difftool, mergetool
// and merge driver:
//   sq-diff <file1> <file2>                                  exit 0 same, 1 different
//   sq-diff --merge <base> <ours> <theirs> [-o <merged>]     exit 0 clean, 1 conflicts (ours kept, file written)
//   sq-diff --setup-git [<repo folder>]                      configure difftool, mergetool and merge driver
import { statSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import type { SequenceFileDoc } from '../shared/model/doc';
import { defaultFiles, type ToolFiles } from '../tools/common/files';
import { isMain, parseArgs, processIo, type Io } from '../tools/common/cli-io';
import { diffDocs, diffText, diffTypes, mergeDocs, mergeText, type Resolution } from '../tools/diff/index';
import { setUpDiffTools } from '../main/git';

export const USAGE = `Usage:
  sq-diff [--json] <file1> <file2>
  sq-diff --merge <base> <ours> <theirs> [-o <merged>] [--prefer ours|theirs] [--json]
  sq-diff --setup-git [<repo folder>]
Git: git difftool -t sqdiff, git mergetool -t sqdiff. .seq files merge with the driver automatically after --setup-git.
`;

const PALETTE_EXT = new Set(['.ini']);

async function load(files: ToolFiles, path: string, allowEmpty = false): Promise<SequenceFileDoc | undefined> {
  let size = -1;
  try { size = statSync(path).size; } catch { if (allowEmpty) return undefined; throw new Error(`File not found: ${path}`); }
  // Git passes an empty file (or /dev/null) for a side that has no version.
  if (size === 0 || path === '/dev/null' || path.toUpperCase() === 'NUL') { if (allowEmpty) return undefined; throw new Error(`${path} is empty.`); }
  if (PALETTE_EXT.has(extname(path).toLowerCase())) {
    if (!files.readTypePalette) throw new Error('Reading type palette files is not available yet.');
    return files.readTypePalette(path);
  }
  return files.readSequenceFile(path);
}

/** The command line git should run for this CLI (works under Electron's node mode too). */
export function selfCommand(): string {
  const exe = process.execPath;
  const script = process.argv[1] ?? '';
  const env = process.versions.electron ? 'ELECTRON_RUN_AS_NODE=1 ' : '';
  return `${env}"${exe}" "${script}"`;
}

export async function runDiff(args: string[], io: Io = processIo, files: ToolFiles = defaultFiles()): Promise<number> {
  const { flags, positional } = parseArgs(args, ['merge', 'json', 'help', 'h', 'setup-git', 'types']);
  if (flags.help || flags.h) { io.out(USAGE); return 0; }
  try {
    if (flags['setup-git']) {
      const dir = resolve(positional[0] ?? '.');
      await setUpDiffTools(dir, typeof flags.command === 'string' ? flags.command : selfCommand());
      io.out(`Configured sqdiff difftool, mergetool and the .seq merge driver in ${dir}.\n`);
      return 0;
    }
    if (flags.merge) {
      if (positional.length < 3) { io.err(USAGE); return 2; }
      const [bp, op, tp] = positional.map((p) => resolve(p));
      const out = resolve(typeof flags.o === 'string' ? flags.o : typeof flags.output === 'string' ? flags.output : op);
      const [base, ours, theirs] = [await load(files, bp, true), await load(files, op), await load(files, tp)];
      let r = mergeDocs(base, ours!, theirs!);
      const prefer = flags.prefer === 'theirs' || flags.prefer === 'ours' ? (flags.prefer as Resolution) : undefined;
      if (prefer && r.conflicts.length) r = mergeDocs(base, ours!, theirs!, Object.fromEntries(r.conflicts.map((c) => [c.path, prefer])));
      await files.writeSequenceFile({ ...r.doc, path: out }, out);
      if (flags.json) io.out(`${JSON.stringify({ conflicts: r.conflicts.map(({ base: _b, ours: _o, theirs: _t, ...c }) => c), rows: r.rows }, null, 2)}\n`);
      else io.out(mergeText(r));
      return r.conflicts.length && !prefer ? 1 : 0;
    }
    if (positional.length !== 2) { io.err(USAGE); return 2; }
    const [ap, bp] = positional.map((p) => resolve(p));
    const a = await load(files, ap, true);
    const b = await load(files, bp, true);
    const empty: SequenceFileDoc = { path: null, format: 'new', fileGlobals: { name: 'FileGlobals', kind: 'Container', fields: [], flags: 0 }, sequences: [], types: [], modelOption: { kind: 'station' }, props: { name: 'SequenceFile', kind: 'Container', fields: [], flags: 0 } };
    const r = flags.types ? diffTypes((a ?? empty).types, (b ?? empty).types) : diffDocs(a ?? empty, b ?? empty);
    if (flags.json) io.out(`${JSON.stringify(r.entries.map(({ a: _a, b: _b, ...e }) => e), null, 2)}\n`);
    else io.out(diffText(r, positional[0], positional[1]));
    return r.identical ? 0 : 1;
  } catch (e) {
    io.err(`${(e as Error).message}\n`);
    return 2;
  }
}

if (isMain(import.meta.url, 'sq-diff')) {
  void runDiff(process.argv.slice(2)).then((code) => process.exit(code), (e) => { process.stderr.write(`${(e as Error).stack ?? e}\n`); process.exit(2); });
}
