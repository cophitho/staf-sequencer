// INI .seq reader (Task 11). TestStand can still save sequence files as INI; it reads them, and so do we.
// The tree goes through the same mapper as XML, so an INI file and its XML twin give the same document.
// Saving writes XML (TestStand's INI format is legacy and read-only for us): the caller asks the user first
// and keeps a .ini.bak (fs-util SaveOptions).
import type { SequenceFileDoc } from '../../shared/model/doc';
import { treeToDoc } from '../xml/map';
import { iniToTrees, parseIni, unquote } from './grammar';
import { get } from '../xml/props';

export interface IniReadResult { doc: SequenceFileDoc; warnings: string[] }

/** Root section names accepted for the file data. `Data` matches the XML element; the others are UNVERIFIED. */
const DATA_ROOTS = ['Data', 'SequenceFile', 'SeqFile'];

export function looksLikeIni(text: string): boolean {
  return /^\s*(;[^\n]*\n\s*)*\[[^\]\n]+\]/.test(text.replace(/^\uFEFF/, ''));
}

export function readIniSeq(text: string, path: string | null = null): IniReadResult {
  const warnings: string[] = [];
  const trees = iniToTrees(parseIni(text), warnings);
  const rootName = DATA_ROOTS.find((n) => trees.has(n));
  if (!rootName) throw new Error('This INI file has no sequence file data section.');
  const data = trees.get(rootName)!;
  data.xml = { attrs: [['classname', 'SequenceFileData']] };
  const info = trees.get('TestStand');
  const doc = treeToDoc({ data, header: [], types: [], path, format: 'ini' });
  delete doc.props.xml!.wrapAttrs;
  const v = info && get(info, 'Version')?.value;
  if (typeof v === 'string' && v) doc.fileVersion = unquote(v);
  warnings.push('This is an INI sequence file. Saving writes it as XML.');
  return { doc, warnings };
}
