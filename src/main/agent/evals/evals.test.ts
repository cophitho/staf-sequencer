// The shared evals in replay mode (Task 65): every case of teststand-read, teststand-edit and sequencer-run,
// replayed through the real tools over SequencerBackend and the real engine, no model and no network.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runSet, type EvalSet, type Replay } from './run';

const dir = path.resolve(__dirname, '../../../../evals/agent');
const load = <T>(f: string): T => JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as T;
const replay = load<{ cases: Replay }>('replay.json').cases;

describe('shared agent evals, replayed', () => {
  for (const file of ['teststand-read.json', 'teststand-edit.json', 'sequencer-run.json']) {
    it(file, async () => {
      const set = load<EvalSet>(file);
      const results = await runSet(set, { replay });
      const failed = results.filter((r) => !r.pass).map((r) => `${r.id}: ${r.failed.join('; ')}`);
      expect(failed).toEqual([]);
      expect(results).toHaveLength(set.cases.length);
    }, 60_000);
  }
});
