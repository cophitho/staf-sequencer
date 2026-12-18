// Binary TestStand files: every file TestStand saves in its Binary format starts with the four bytes "TOF1"
// (plan A3: all 238 .seq files of a TestStand 2026 Q3 install, its .tsw/.tpj and 174 .ini files). The payload
// is compressed (_ours/lib/import/teststand/parse-binary.ts measured 7.7-7.9 bits/byte). We only detect it;
// reading it natively waits for the legal read (plan Task 12).
import { open } from 'node:fs/promises';

export const TOF1_MAGIC = 'TOF1';

export function isTof1(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x54 && bytes[1] === 0x4f && bytes[2] === 0x46 && bytes[3] === 0x31;
}

export type FileKind = 'tof1' | 'xml' | 'ini' | 'json' | 'empty' | 'unknown';

/** What a file's first bytes say it is. */
export function sniff(head: Uint8Array): FileKind {
  if (!head.length) return 'empty';
  if (isTof1(head)) return 'tof1';
  let start = 0;
  if (head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf) start = 3;
  let text: string;
  if (head[0] === 0xff && head[1] === 0xfe) text = new TextDecoder('utf-16le').decode(head.subarray(2));
  else text = new TextDecoder('latin1').decode(head.subarray(start));
  const t = text.replace(/^\s+/, '');
  if (t.startsWith('<')) return 'xml';
  if (t.startsWith('{')) return 'json';
  if (t.startsWith('[') || t.startsWith(';')) return 'ini';
  return 'unknown';
}

export async function readHead(path: string, n = 4096): Promise<Uint8Array> {
  const fh = await open(path, 'r');
  try {
    const buf = new Uint8Array(n);
    const { bytesRead } = await fh.read(buf, 0, n, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

export async function sniffFile(path: string): Promise<FileKind> {
  return sniff(await readHead(path));
}

/**
 * The readable header strings of a TOF1 container, as far as visible without decompressing (the kind name
 * such as "SequenceFile", and "TestStand"). Field layout is UNVERIFIED (Task 8, docs/format/probes.md).
 */
export function tof1Strings(head: Uint8Array, limit = 256): string[] {
  const out: string[] = [];
  let run = '';
  for (let i = 4; i < Math.min(head.length, limit); i++) {
    const c = head[i];
    if (c >= 0x20 && c < 0x7f) run += String.fromCharCode(c);
    else { if (run.length >= 4) out.push(run); run = ''; }
  }
  if (run.length >= 4) out.push(run);
  return out;
}

export interface Tof1HeaderInfo {
  isTof1: boolean;
  fileKind?: string;
  testStandVersion?: string;
}

/** Reads the unencrypted ASCII header banner of a TOF1 file (kind + TestStand version string). */
export function inspectTof1Header(head: Uint8Array): Tof1HeaderInfo {
  if (!isTof1(head)) return { isTof1: false };
  const raw = tof1Strings(head, 512);
  const tokens = raw.flatMap((s) => s.split(/\s{2,}/)).map((s) => s.trim()).filter(Boolean);
  const fileKind = tokens.find((s) => /^(SequenceFile|Workspace|Project|TypePalette|StationGlobals)$/i.test(s));
  const versionRaw = tokens.find((s) => /\b\d{4}\b|\b\d+\.\d+\.\d+/.test(s));
  const testStandVersion = versionRaw?.replace(/^TestStand\s+/i, '').trim();
  return {
    isTof1: true,
    ...(fileKind ? { fileKind } : {}),
    ...(testStandVersion ? { testStandVersion } : {}),
  };
}
