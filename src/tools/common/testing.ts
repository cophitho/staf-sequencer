// Test helpers for the tools lane: a file layer that stores sequence files as JSON, so tool tests do not
// depend on the XML reader/writer being finished. Production code never imports this.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { SequenceFileDoc } from '../../shared/model/doc';
import { fromJson, toJson } from './doc-json';
import type { ToolFiles } from './files';

export function writeDocFile(path: string, doc: SequenceFileDoc): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, toJson({ ...doc, path: null }, 1)); // like a real file, the path is not stored inside
}

export function readDocFile(path: string): SequenceFileDoc {
  const text = readFileSync(path, 'utf8');
  if (!text.trimStart().startsWith('{')) throw new Error(`${path} is not a sequence file.`);
  return { ...fromJson<SequenceFileDoc>(text), path };
}

export const jsonFiles: ToolFiles = {
  readSequenceFile: async (p) => readDocFile(p),
  writeSequenceFile: async (d, p) => writeDocFile(p, d),
  readWorkspace: async (p) => fromJson(readFileSync(p, 'utf8')),
};
