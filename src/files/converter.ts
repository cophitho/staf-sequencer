// File Converter (Task 14): converts a folder of sequence files (INI, older Prop XML, current XML, and TOF1
// through the Task 12 routes) to TestStand XML, optionally stamping the current version. Never touches a
// binary original: its XML goes next to it under a new name. A dry run reports and writes nothing.
import { readdir, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { readSequenceFile, writeSequenceFile, type ReadOptions } from './index';

export interface ConvertOptions extends ReadOptions {
  recursive?: boolean;
  dryRun?: boolean;
  /** Write the current TestStand version header instead of keeping the file's own. */
  updateVersion?: boolean;
  /** Keep a .bak of each file that is replaced. */
  backup?: boolean;
  /** Extensions to convert (lower case with the dot). Default: .seq */
  extensions?: string[];
  /** Also convert files that are already in the current XML layout (to restamp or normalize them). */
  includeXml?: boolean;
  onProgress?: (r: ConvertResult) => void;
}

export type ConvertAction = 'converted' | 'skipped' | 'failed' | 'would-convert';
export interface ConvertResult { path: string; from?: string; action: ConvertAction; output?: string; message?: string; code?: string }
export interface ConvertSummary { results: ConvertResult[]; converted: number; skipped: number; failed: number }

async function listFiles(root: string, recursive: boolean, exts: string[]): Promise<string[]> {
  const st = await stat(root);
  if (st.isFile()) return [root];
  const out: string[] = [];
  for (const e of (await readdir(root, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = join(root, e.name);
    if (e.isDirectory()) { if (recursive) out.push(...(await listFiles(p, true, exts))); }
    else if (exts.includes(extname(e.name).toLowerCase())) out.push(p);
  }
  return out;
}

/** Where the XML of a binary file goes: Bench.seq -> Bench.xml.seq (the original stays). */
export const binaryOutputPath = (p: string) => p.replace(/(\.[^.\\/]+)$/, '.xml$1');

export async function convertFolder(root: string, opts: ConvertOptions = {}): Promise<ConvertSummary> {
  const files = await listFiles(root, opts.recursive ?? false, opts.extensions ?? ['.seq']);
  const results: ConvertResult[] = [];
  for (const path of files) {
    let r: ConvertResult;
    try {
      const { doc, warnings } = await readSequenceFile(path, opts);
      const from = doc.format === 'xml' && warnings.some((w) => w.includes('older Prop XML layout')) ? 'xml-prop' : doc.format;
      if (from === 'xml' && !opts.includeXml && !opts.updateVersion) {
        r = { path, from, action: 'skipped', message: 'Already TestStand XML.' };
      } else {
        const output = doc.format === 'binary-converted' ? binaryOutputPath(path) : path;
        if (opts.dryRun) r = { path, from, action: 'would-convert', output };
        else {
          await writeSequenceFile(doc, output, { updateVersion: opts.updateVersion, backup: opts.backup });
          r = { path, from, action: 'converted', output };
        }
      }
    } catch (e) {
      const err = e as Error & { code?: string };
      r = { path, action: 'failed', message: err.message, code: err.code };
    }
    results.push(r);
    opts.onProgress?.(r);
  }
  const count = (a: ConvertAction[]) => results.filter((r) => a.includes(r.action)).length;
  return { results, converted: count(['converted', 'would-convert']), skipped: count(['skipped']), failed: count(['failed']) };
}
