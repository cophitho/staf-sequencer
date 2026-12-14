// Files lane public API (Tasks 9-14). Main's doc handlers call only these.
import { readFile } from 'node:fs/promises';
import type { SequenceFileDoc } from '../shared/model/doc';
import { decodeText, exists } from './fs-util';
import { readIniSeq } from './ini/read';
import { convertBinary, defaultEnv, type ConvertEnv } from './tof1/convert';
import { readHead, sniff } from './tof1/detect';
import { translatorFor } from './translators';
import { readXmlSeq } from './xml/read';
import { saveXmlSeq, type WriteOptions } from './xml/write';

export interface ReadResult { doc: SequenceFileDoc; warnings: string[] }

export interface ReadOptions {
  /** Overrides how TOF1 conversion finds and runs TestStand's converter (tests, the File Converter). */
  convertEnv?: ConvertEnv;
}

/** Reads any sequence file: XML (both grammars), INI, TOF1 through the conversion routes, or a translator. */
export async function readSequenceFile(path: string, opts: ReadOptions = {}): Promise<ReadResult> {
  const translator = translatorFor(path);
  if (translator) {
    const r = await translator.read(path);
    return { doc: { ...r.doc, path }, warnings: [...(r.warnings ?? []), `Opened with the ${translator.name} translator. It is read-only: saving writes a TestStand XML file.`] };
  }
  const bytes = new Uint8Array(await readFile(path));
  switch (sniff(bytes.subarray(0, 4096))) {
    case 'tof1': {
      // Throws BinaryNeedsConversionError (code 'binary-needs-conversion', routes) when no route runs here.
      const c = await convertBinary(path, opts.convertEnv ?? defaultEnv());
      const r = readXmlSeq(c.xml, path);
      r.doc.format = 'binary-converted';
      return { doc: r.doc, warnings: [...c.warnings, ...r.warnings] };
    }
    case 'xml': return readXmlSeq(decodeText(bytes), path);
    case 'ini': return readIniSeq(decodeText(bytes), path);
    case 'empty': throw new Error(`${path} is empty.`);
    default: throw new Error(`${path} is not a sequence file Test Sequencer can read.`);
  }
}

export interface SaveSequenceOptions extends WriteOptions {
  /** Keep `<path>.bak` of the file being replaced (Station Options, Preferences: backups). */
  backup?: boolean;
  /** Allow replacing a binary TestStand file with XML. Off by default: the binary original is kept. */
  overwriteBinary?: boolean;
}

/** Writes XML .seq atomically (temp file, then rename). */
export async function writeSequenceFile(doc: SequenceFileDoc, path: string, opts: SaveSequenceOptions = {}): Promise<void> {
  let backup = opts.backup ?? false;
  let backupSuffix = '.bak';
  if (await exists(path)) {
    const kind = sniff(await readHead(path, 512));
    if (kind === 'tof1' && !opts.overwriteBinary) {
      throw new Error(`${path} is a TestStand binary file. Use Save As to write the XML next to it; the binary file stays as it is.`);
    }
    // Replacing an INI file with XML always keeps the INI (plan Task 11).
    if (kind === 'ini') { backup = true; backupSuffix = '.ini.bak'; }
  }
  await saveXmlSeq(doc, path, { ...opts, backup, backupSuffix });
}
