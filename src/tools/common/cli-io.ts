// Shared by the sq-* command-line tools: output sinks (so tests capture them) and argument parsing.
export interface Io { out: (s: string) => void; err: (s: string) => void }

export const processIo: Io = {
  out: (s) => { process.stdout.write(s); },
  err: (s) => { process.stderr.write(s); },
};

export interface ParsedArgs { flags: Record<string, string | true>; positional: string[] }

/** --name value, --name=value, --flag (when the next token is another option or missing), -o value. */
export function parseArgs(args: string[], booleans: string[] = []): ParsedArgs {
  const flags: Record<string, string | true> = {};
  const positional: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') { positional.push(...args.slice(i + 1)); break; }
    const m = /^--?([A-Za-z][\w-]*)(?:=(.*))?$/.exec(a);
    if (!m) { positional.push(a); continue; }
    const name = m[1];
    if (m[2] !== undefined) flags[name] = m[2];
    else if (booleans.includes(name) || i + 1 >= args.length || args[i + 1].startsWith('-')) flags[name] = true;
    else flags[name] = args[++i];
  }
  return { flags, positional };
}

/** True when this module is the process entry point (node out/main/sq-x.js ...). */
export function isMain(metaUrl: string, name: string): boolean {
  const argv1 = process.argv[1] ?? '';
  return metaUrl.endsWith(`/${name}.js`) && (argv1.endsWith(`${name}.js`) || argv1.endsWith(name));
}
