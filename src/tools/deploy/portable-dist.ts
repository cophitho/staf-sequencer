// Portable Test Distribution Builder & SHA-256 Integrity Verifier.
// Packages a sequence (plus relative subsequences, code modules, process model, isolated Cfg/Data folder,
// NI-compatible Station.tsenv environment file, SHA-256 manifest, and launchers) so a station executes
// completely self-contained from one portable directory.
import { createHash } from 'node:crypto';
import {
  copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { readSequenceFile, writeSequenceFile } from '../../files/index';
import { writeStation } from '../../files/station-ini';
import { writeTsenv } from '../../main/environments';
import { readStationOptions, writeStationOptions, defaultStationOptions } from '../../shared/ipc/editor';
import type {
  DistributionVerifyResult, StationTask, TestDistributionRequest, TestDistributionResult,
} from '../../shared/ipc/station';
import type { SequenceFileDoc, StationDoc } from '../../shared/model/doc';
import { container } from '../../shared/model/property';

interface DistManifest {
  format: 'stafdist-v1';
  name: string;
  createdAt: string;
  entrySequenceFile: string;
  entrySequence: string;
  entryPoint: string | null;
  modelFile: string | null;
  launchMode: 'production' | 'editor' | 'custom';
  files: Record<string, string>;
}

function sha256File(filePath: string): string {
  const hash = createHash('sha256');
  hash.update(readFileSync(filePath));
  return hash.digest('hex');
}

function walkFiles(dir: string, root: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walkFiles(full, root, out);
    else if (st.isFile()) out.push(relative(root, full).replace(/\\/g, '/'));
  }
  return out;
}

function safeName(s: string): string {
  return s.replace(/[^a-zA-Z0-9._ -]/g, '_').trim() || 'STAF_Distribution';
}

function collectDeps(doc: SequenceFileDoc): { seqPaths: string[]; modPaths: string[] } {
  const seqPaths: string[] = [];
  const modPaths: string[] = [];
  for (const seq of doc.sequences) {
    for (const step of [...seq.setup, ...seq.main, ...seq.cleanup]) {
      const m = step.module;
      if (!m?.path || /^</.test(m.path)) continue;
      if (step.type === 'SequenceCall' && !m.seqCall?.useCurrentFile) {
        seqPaths.push(m.path);
      } else if (m.adapter !== 'None' && m.adapter !== 'TSModel' && m.adapter !== 'Sequence') {
        modPaths.push(m.path);
      }
    }
  }
  return { seqPaths, modPaths };
}

export interface BuildDistContext {
  modelsDir: string;
  station?: StationDoc;
  configDir?: string;
}

export async function buildTestDistribution(
  req: TestDistributionRequest,
  ctx: BuildDistContext,
): Promise<TestDistributionResult> {
  if (!req.entrySequenceFile || !existsSync(req.entrySequenceFile)) {
    throw new Error(`Entry sequence file not found: ${req.entrySequenceFile}`);
  }
  if (!req.targetDir?.trim()) {
    throw new Error('Target folder is required.');
  }

  const distName = safeName(req.name || basename(req.entrySequenceFile, '.seq'));
  const targetDir = resolve(req.targetDir);
  const seqDir = join(targetDir, 'Sequences');
  const modDir = join(targetDir, 'Modules');
  const modelsOutDir = join(targetDir, 'Models');
  const commonData = join(targetDir, 'Data', 'CommonAppData');
  const cfgDir = join(commonData, 'Cfg');
  const localData = join(targetDir, 'Data', 'LocalAppData');
  const publicDir = join(targetDir, 'Data', 'Public', 'Components');

  for (const d of [seqDir, modDir, modelsOutDir, cfgDir, localData, publicDir]) {
    mkdirSync(d, { recursive: true });
  }

  const warnings: string[] = [];
  const copiedSeqs = new Set<string>();
  const copiedMods = new Set<string>();

  const copySeqRecursive = async (srcPath: string): Promise<string> => {
    const abs = resolve(srcPath);
    const base = basename(abs);
    if (copiedSeqs.has(abs)) return base;
    copiedSeqs.add(abs);
    const { doc } = await readSequenceFile(abs);
    const dest = join(seqDir, base);
    await writeSequenceFile(doc, dest);

    const { seqPaths, modPaths } = collectDeps(doc);
    for (const sp of seqPaths) {
      const resolvedSeq = isAbsolute(sp) ? sp : resolve(dirname(abs), sp);
      if (existsSync(resolvedSeq)) await copySeqRecursive(resolvedSeq);
      else warnings.push(`Referenced subsequence not found: ${sp}`);
    }
    for (const mp of modPaths) {
      const resolvedMod = isAbsolute(mp) ? mp : resolve(dirname(abs), mp);
      if (existsSync(resolvedMod) && !copiedMods.has(resolvedMod)) {
        copiedMods.add(resolvedMod);
        copyFileSync(resolvedMod, join(modDir, basename(resolvedMod)));
      } else if (!existsSync(resolvedMod)) {
        warnings.push(`Referenced module not found: ${mp}`);
      }
    }
    return base;
  };

  const entryFileName = await copySeqRecursive(req.entrySequenceFile);
  const { doc: entryDoc } = await readSequenceFile(req.entrySequenceFile);

  // Determine & copy process model (plus ModelSupport.seq if present).
  let modelName: string | null = null;
  const reqModel = req.modelPath?.trim();
  const docModel = entryDoc.modelOption.kind === 'file' ? entryDoc.modelOption.path : undefined;
  const stationModel = ctx.station?.modelPath || (ctx.station ? readStationOptions(ctx.station).model.stationModel : '') || 'SequentialModel.seq';
  const candidateModel = reqModel || (entryDoc.modelOption.kind === 'none' ? '' : (docModel || stationModel));

  if (candidateModel) {
    const resolvedModel = isAbsolute(candidateModel) && existsSync(candidateModel)
      ? candidateModel
      : existsSync(resolve(dirname(req.entrySequenceFile), candidateModel))
        ? resolve(dirname(req.entrySequenceFile), candidateModel)
        : existsSync(join(ctx.modelsDir, basename(candidateModel)))
          ? join(ctx.modelsDir, basename(candidateModel))
          : null;

    if (resolvedModel) {
      modelName = basename(resolvedModel);
      copyFileSync(resolvedModel, join(modelsOutDir, modelName));
    } else {
      modelName = basename(candidateModel);
      warnings.push(`Process model "${candidateModel}" was not found on disk; engine built-in fallback will be used.`);
    }
  }
  const supportSrc = join(ctx.modelsDir, 'ModelSupport.seq');
  if (existsSync(supportSrc)) copyFileSync(supportSrc, join(modelsOutDir, 'ModelSupport.seq'));

  // Build isolated Station.json & NI-style Cfg bundle.
  const baseStation: StationDoc = ctx.station && req.includeStationConfig !== false
    ? structuredClone(ctx.station)
    : writeStationOptions(
        {
          stationGlobals: container('StationGlobals'),
          options: container('StationOptions'),
          searchDirectories: [],
          typePalettes: [],
          modelPath: modelName ?? 'SequentialModel.seq',
        },
        defaultStationOptions(),
      );

  const opts = readStationOptions(baseStation);
  if (modelName) opts.model.stationModel = modelName;
  baseStation.searchDirectories = [
    { path: join(targetDir, 'Sequences'), enabled: true, searchSubdirs: true },
    { path: join(targetDir, 'Modules'), enabled: true, searchSubdirs: true },
    { path: join(targetDir, 'Models'), enabled: true, searchSubdirs: false },
  ];
  const syncedStation = writeStationOptions(baseStation, opts);
  writeFileSync(join(cfgDir, 'Station.json'), JSON.stringify(syncedStation, null, 2), 'utf8');
  await writeStation(cfgDir, syncedStation);

  // Copy tasks/ui-profiles/ResultProcessing or seed a clean default task for the distributed entry sequence.
  if (req.includeTasksAndProfiles !== false && ctx.configDir) {
    for (const f of ['ui-profiles.json', 'ResultProcessing.json']) {
      const src = join(ctx.configDir, f);
      if (existsSync(src)) copyFileSync(src, join(cfgDir, f));
    }
  }
  const defaultTask: StationTask = {
    id: `dist-${Date.now().toString(36)}`,
    name: distName,
    productCode: distName,
    sequenceFile: join(targetDir, 'Sequences', entryFileName),
    sequence: req.entrySequence || 'MainSequence',
    entryPoint: req.entryPoint !== undefined ? req.entryPoint : 'Test UUTs',
    updatedAt: Date.now(),
  };
  writeFileSync(
    join(cfgDir, 'station-tasks.json'),
    JSON.stringify({ activeTaskId: defaultTask.id, tasks: [defaultTask] }, null, 2),
    'utf8',
  );

  // Write NI-compatible Station.tsenv pointing all environment paths into Data/.
  const tsenvPath = join(targetDir, 'Station.tsenv');
  const tsenvText = writeTsenv({
    CommonAppData: 'Data\\CommonAppData',
    LocalAppData: 'Data\\LocalAppData',
    Public: 'Data\\Public',
  });
  writeFileSync(tsenvPath, tsenvText, 'utf8');

  // Generate portable launchers (.bat + .sh).
  const oiArg = req.launchMode === 'editor'
    ? ''
    : req.launchMode === 'custom' && req.uiProfileId
      ? ` --oi=custom --ui-profile=${req.uiProfileId.replace(/[^a-zA-Z0-9_-]/g, '')}`
      : ' --oi=production';

  const batProd = [
    '@echo off',
    'setlocal',
    'set "ROOT=%~dp0"',
    'if exist "%ProgramFiles%\\STAF Sequencer\\STAF Sequencer.exe" (',
    `  start "" "%ProgramFiles%\\STAF Sequencer\\STAF Sequencer.exe" --env "%ROOT%Station.tsenv"${oiArg || ' --oi=production'}`,
    '  exit /b 0',
    ')',
    `staf-sequencer --env "%ROOT%Station.tsenv"${oiArg || ' --oi=production'}`,
    '',
  ].join('\r\n');
  const batEditor = [
    '@echo off',
    'setlocal',
    'set "ROOT=%~dp0"',
    'if exist "%ProgramFiles%\\STAF Sequencer\\STAF Sequencer.exe" (',
    '  start "" "%ProgramFiles%\\STAF Sequencer\\STAF Sequencer.exe" --env "%ROOT%Station.tsenv"',
    '  exit /b 0',
    ')',
    'staf-sequencer --env "%ROOT%Station.tsenv"',
    '',
  ].join('\r\n');
  const shProd = [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    'ROOT="$(cd "$(dirname "$0")" && pwd)"',
    `exec staf-sequencer --env "$ROOT/Station.tsenv"${oiArg || ' --oi=production'}`,
    '',
  ].join('\n');

  writeFileSync(join(targetDir, 'Launch_Production_OI.bat'), batProd, 'utf8');
  writeFileSync(join(targetDir, 'Launch_Editor.bat'), batEditor, 'utf8');
  writeFileSync(join(targetDir, 'launch_production_oi.sh'), shProd, { encoding: 'utf8', mode: 0o755 });

  writeFileSync(
    join(targetDir, 'README.txt'),
    [
      `STAF Sequencer Portable Test Distribution: ${distName}`,
      `Entry Sequence: Sequences/${entryFileName} (${req.entrySequence || 'MainSequence'})`,
      `Process Model: ${modelName ? `Models/${modelName}` : '<None>'}`,
      `Environment File: Station.tsenv (isolated Data/ folder)`,
      '',
      'Run on Windows:',
      '  Double-click Launch_Production_OI.bat (Operator UI) or Launch_Editor.bat (Editor).',
      'Run on Linux/macOS:',
      '  ./launch_production_oi.sh',
      '',
      'Integrity:',
      '  Checksums are stored in manifest.stafdist.json.',
      '',
    ].join('\r\n'),
    'utf8',
  );

  // Build SHA-256 integrity manifest covering Sequences/, Modules/, Models/, and Data/CommonAppData/Cfg/.
  let fileCount = 0;
  let manifestPath: string | undefined;
  if (req.generateManifest !== false) {
    const fileHashes: Record<string, string> = {};
    const tracked = [
      ...walkFiles(seqDir, targetDir),
      ...walkFiles(modDir, targetDir),
      ...walkFiles(modelsOutDir, targetDir),
      ...walkFiles(cfgDir, targetDir),
    ];
    for (const rel of tracked.sort()) {
      fileHashes[rel] = sha256File(join(targetDir, rel));
    }
    fileCount = tracked.length;
    const manifest: DistManifest = {
      format: 'stafdist-v1',
      name: distName,
      createdAt: new Date().toISOString(),
      entrySequenceFile: `Sequences/${entryFileName}`,
      entrySequence: req.entrySequence || 'MainSequence',
      entryPoint: req.entryPoint !== undefined ? req.entryPoint : 'Test UUTs',
      modelFile: modelName ? `Models/${modelName}` : null,
      launchMode: req.launchMode ?? 'production',
      files: fileHashes,
    };
    manifestPath = join(targetDir, 'manifest.stafdist.json');
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  } else {
    fileCount = walkFiles(seqDir, targetDir).length + walkFiles(modelsOutDir, targetDir).length + walkFiles(cfgDir, targetDir).length;
  }

  return {
    targetDir,
    tsenvPath,
    ...(manifestPath ? { manifestPath } : {}),
    fileCount,
    warnings,
    launchers: [
      join(targetDir, 'Launch_Production_OI.bat'),
      join(targetDir, 'Launch_Editor.bat'),
      join(targetDir, 'launch_production_oi.sh'),
    ],
  };
}

export function verifyDistributionIntegrity(distDir: string): DistributionVerifyResult {
  const manifestPath = join(resolve(distDir), 'manifest.stafdist.json');
  if (!existsSync(manifestPath)) {
    return { ok: false, checked: 0, mismatches: [], missing: ['manifest.stafdist.json'] };
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as DistManifest;
  const entries = Object.entries(manifest.files ?? {});
  const mismatches: string[] = [];
  const missing: string[] = [];
  for (const [rel, expectedHash] of entries) {
    const full = join(resolve(distDir), rel);
    if (!existsSync(full)) {
      missing.push(rel);
      continue;
    }
    const actual = sha256File(full);
    if (actual !== expectedHash) mismatches.push(rel);
  }
  return {
    ok: mismatches.length === 0 && missing.length === 0,
    checked: entries.length,
    mismatches,
    missing,
  };
}
