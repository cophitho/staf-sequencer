// File bytes in and out: encoding detection and atomic saves.
import { randomBytes } from 'node:crypto';
import { copyFile, open, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

/** Decodes a text file: UTF-8 (with or without BOM), UTF-16 LE/BE by BOM, or the declared single-byte encoding. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder('utf-8').decode(bytes.subarray(3));
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 200));
  const enc = /encoding\s*=\s*["']([^"']+)["']/i.exec(head)?.[1]?.toLowerCase();
  if (enc && enc !== 'utf-8' && enc !== 'utf8') {
    try { return new TextDecoder(enc).decode(bytes); } catch { /* unknown label: fall through to UTF-8 */ }
  }
  return new TextDecoder('utf-8').decode(bytes);
}

export function encodeUtf8Bom(text: string): Uint8Array {
  const body = new TextEncoder().encode(text);
  const out = new Uint8Array(body.length + 3);
  out.set([0xef, 0xbb, 0xbf]);
  out.set(body, 3);
  return out;
}

export interface SaveOptions {
  /** Copy the file being replaced to `<path><backupSuffix>` first (Station Options backups; INI -> XML). */
  backup?: boolean;
  backupSuffix?: string;
}

/**
 * Writes atomically: a temp file beside the target, flushed, then renamed over it. A crash mid-save leaves
 * the old file intact, never half a file.
 */
export async function writeAtomic(path: string, bytes: Uint8Array, opts: SaveOptions = {}): Promise<void> {
  const tmp = join(dirname(path), `.${basename(path)}.${randomBytes(6).toString('hex')}.tmp`);
  const fh = await open(tmp, 'w');
  try {
    await fh.writeFile(bytes);
    await fh.sync();
  } finally {
    await fh.close();
  }
  try {
    if (opts.backup && (await exists(path))) await copyFile(path, `${path}${opts.backupSuffix ?? '.bak'}`);
    await rename(tmp, path);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}

export async function exists(path: string): Promise<boolean> {
  try { await stat(path); return true; } catch { return false; }
}
