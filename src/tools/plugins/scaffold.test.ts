// Tests for STAF Plug-In Creator scaffolding (all 4 templates + XML round-trip).
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readSequenceFile } from '../../files';
import { scaffoldPlugin } from './scaffold';

describe('plug-in scaffold', () => {
  const dirs: string[] = [];
  const tempDir = () => {
    const d = mkdtempSync(join(tmpdir(), 'staf-plugin-test-'));
    dirs.push(d);
    return d;
  };

  afterEach(() => {
    while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
  });

  it('scaffolds a Result / MES .seq plug-in that round-trips cleanly', async () => {
    const res = await scaffoldPlugin({
      kind: 'resultSeq',
      name: 'AcmeMes',
      outputDir: tempDir(),
      author: 'QA Team',
      includeMesExport: true,
    });
    expect(res.primarySeqPath && existsSync(res.primarySeqPath)).toBe(true);
    const { doc } = await readSequenceFile(res.primarySeqPath!);
    const names = doc.sequences.map((s) => s.name);
    expect(names).toEqual([
      'Model Plugin - Begin',
      'Model Plugin - UUT Start',
      'Model Plugin - UUT Done',
      'Model Plugin - End',
    ]);
    const done = doc.sequences.find((s) => s.name === 'Model Plugin - UUT Done')!;
    expect(done.main.some((s) => s.type === 'STAF_FC_mes_export_testrun')).toBe(true);
  });

  it('scaffolds a .NET HAL driver with XML docstrings and smoke test .seq', async () => {
    const res = await scaffoldPlugin({
      kind: 'dotnetDriver',
      name: 'RelayBoard',
      outputDir: tempDir(),
      author: 'HW Team',
    });
    expect(res.files.some((f) => f.endsWith('RelayBoardDriver.csproj'))).toBe(true);
    const cs = readFileSync(res.files.find((f) => f.endsWith('RelayBoardDriver.cs'))!, 'utf8');
    expect(cs).toContain('<summary>');
    expect(cs).toContain('public class RelayBoardDriver');
    const { doc } = await readSequenceFile(res.primarySeqPath!);
    expect(doc.sequences[0]?.name).toBe('MainSequence');
  });

  it('scaffolds a Python HAL driver with type hints and smoke test .seq', async () => {
    const res = await scaffoldPlugin({
      kind: 'pythonDriver',
      name: 'ThermalChamber',
      outputDir: tempDir(),
    });
    const py = readFileSync(res.files.find((f) => f.endsWith('thermal_chamber_driver.py'))!, 'utf8');
    expect(py).toContain('class ThermalChamberDriver:');
    expect(py).toContain('def measure(self) -> float:');
    const { doc } = await readSequenceFile(res.primarySeqPath!);
    expect(doc.sequences[0]?.name).toBe('MainSequence');
  });

  it('scaffolds a valid Feature Call Pack JSON', async () => {
    const res = await scaffoldPlugin({
      kind: 'featureCallPack',
      name: 'LabBench',
      outputDir: tempDir(),
    });
    const jsonPath = res.files.find((f) => f.endsWith('.featurecalls.json'))!;
    const parsed = JSON.parse(readFileSync(jsonPath, 'utf8'));
    expect(parsed.schema).toBe('staf.featurecalls.v1');
    expect(parsed.calls.length).toBe(2);
  });
});
