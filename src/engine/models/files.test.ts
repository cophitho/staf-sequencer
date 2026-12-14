// The process models ship as sequence files in models/ (plan Task 27, packaging Task 68).
// SQ_WRITE_MODELS=1 regenerates them; otherwise this checks the committed files reopen with the same
// sequences and steps as the built-in models (step ids are fresh per build, so bytes are not compared).
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSequenceFile, writeSequenceFile } from '../../files/index';
import { builtinModelDocs } from './index';

const modelsDir = resolve(__dirname, '../../../models');

describe('models/*.seq', () => {
  it('match the built-in process models and reopen', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'sq-models-'));
    for (const { fileName, doc } of builtinModelDocs()) {
      const shipped = join(modelsDir, fileName);
      if (process.env.SQ_WRITE_MODELS === '1') {
        const fresh = join(tmp, fileName);
        await writeSequenceFile(doc, fresh);
        mkdirSync(modelsDir, { recursive: true });
        writeFileSync(shipped, readFileSync(fresh));
      }
      const { doc: back } = await readSequenceFile(shipped);
      const shape = (d: typeof doc) =>
        d.sequences.map((q) => [q.name, [...q.setup, ...q.main, ...q.cleanup].map((st) => `${st.type}:${st.name}`)]);
      expect(shape(back)).toEqual(shape(doc));
    }
  });
});
