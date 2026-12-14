// sq-convert: the File Converter on the command line (Task 14).
//   sq-convert [--recursive] [--dry-run] [--update-version] [--backup] [--all] [--ext .seq,.ini] [--json] <file or folder>...
// Exit 0 when every file converted or was skipped, 1 when any failed, 2 on bad arguments.
import { convertFolder, type ConvertResult } from '../files/converter';
import { isMain, parseArgs, processIo, type Io } from '../tools/common/cli-io';

export const USAGE = `Usage:
  sq-convert [options] <file or folder>...
Converts TestStand sequence files (INI, older XML, binary through TestStand's converter) to TestStand XML.
Options:
  --recursive, -r      include subfolders
  --dry-run, -n        list what would change; write nothing
  --update-version     write the current TestStand version header
  --backup             keep a .bak of each replaced file (INI files always keep .ini.bak)
  --all                also rewrite files that are already XML
  --ext .seq,.ini      extensions to convert (default .seq)
  --json               print results as JSON
Binary files are never replaced: their XML is written next to them as <name>.xml.seq.
`;

const BOOLS = ['recursive', 'r', 'dry-run', 'n', 'update-version', 'backup', 'all', 'json', 'help', 'h'];

function line(r: ConvertResult): string {
  const tag = { converted: 'converted', 'would-convert': 'would convert', skipped: 'skipped', failed: 'FAILED' }[r.action];
  const out = r.output && r.output !== r.path ? ` -> ${r.output}` : '';
  return `${tag.padEnd(13)} ${r.path}${out}${r.from ? ` (${r.from})` : ''}${r.message && r.action !== 'skipped' ? `: ${r.message}` : ''}\n`;
}

export async function main(argv: string[], io: Io = processIo): Promise<number> {
  const { flags, positional } = parseArgs(argv, BOOLS);
  if (flags.help || flags.h) { io.out(USAGE); return 0; }
  if (!positional.length) { io.err(USAGE); return 2; }
  const ext = typeof flags.ext === 'string' ? flags.ext.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean).map((e) => (e.startsWith('.') ? e : `.${e}`)) : undefined;
  const json = !!flags.json;
  const all: ConvertResult[] = [];
  for (const root of positional) {
    try {
      const s = await convertFolder(root, {
        recursive: !!(flags.recursive || flags.r),
        dryRun: !!(flags['dry-run'] || flags.n),
        updateVersion: !!flags['update-version'],
        backup: !!flags.backup,
        includeXml: !!flags.all,
        extensions: ext,
        onProgress: json ? undefined : (r) => io.out(line(r)),
      });
      all.push(...s.results);
    } catch (e) {
      const r: ConvertResult = { path: root, action: 'failed', message: (e as Error).message };
      all.push(r);
      if (!json) io.out(line(r));
    }
  }
  const failed = all.filter((r) => r.action === 'failed').length;
  if (json) io.out(`${JSON.stringify(all, null, 2)}\n`);
  else io.out(`${all.length} file(s): ${all.filter((r) => r.action === 'converted' || r.action === 'would-convert').length} ${flags['dry-run'] || flags.n ? 'to convert' : 'converted'}, ${all.filter((r) => r.action === 'skipped').length} skipped, ${failed} failed.\n`);
  return failed ? 1 : 0;
}

if (isMain(import.meta.url, 'sq-convert')) {
  void main(process.argv.slice(2)).then((code) => process.exit(code), (e) => { process.stderr.write(`${(e as Error).stack ?? e}\n`); process.exit(2); });
}
