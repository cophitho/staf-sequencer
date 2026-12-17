// Station Task / Recipe configuration store and Visual UI Builder Profile store (<Config>/station-tasks.json,
// <Config>/ui-profiles.json), plus standalone Custom UI project export for manufacturing deployment.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { StationTask, UiProfile, UiWidgetConfig } from '../shared/ipc/station';

interface PersistedTasks {
  activeTaskId: string | null;
  tasks: StationTask[];
}

function atomicWrite(file: string, data: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2));
  renameSync(tmp, file);
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeSlug(raw: string, fallback = 'custom-ui'): string {
  const s = raw.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '');
  return s || fallback;
}
export function validateBarcode(task: Pick<StationTask, 'barcodeRegex'> | null | undefined, serial: string): { ok: boolean; error?: string } {
  const s = serial.trim();
  if (!s) return { ok: false, error: 'Serial number is required.' };
  const pattern = task?.barcodeRegex?.trim();
  if (!pattern) return { ok: true };
  try {
    const rx = new RegExp(pattern);
    if (!rx.test(s)) return { ok: false, error: `Barcode "${s}" does not match expected pattern ${pattern}.` };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: `Invalid task barcode regex "${pattern}": ${(e as Error).message}` };
  }
}

export class StationTaskStore {
  private file: string;
  private data: PersistedTasks;

  constructor(configDir: string) {
    this.file = join(configDir, 'station-tasks.json');
    this.data = this.load();
  }

  private load(): PersistedTasks {
    try {
      if (existsSync(this.file)) {
        const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<PersistedTasks>;
        return { activeTaskId: parsed.activeTaskId ?? null, tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [] };
      }
    } catch { /* fall back to empty list */ }
    return { activeTaskId: null, tasks: [] };
  }

  private saveToDisk(): void {
    try { atomicWrite(this.file, this.data); } catch { /* ignore */ }
  }

  list(): StationTask[] { return [...this.data.tasks]; }
  activeTaskId(): string | null { return this.data.activeTaskId; }
  get(id: string): StationTask | undefined { return this.data.tasks.find((t) => t.id === id); }

  save(input: Omit<StationTask, 'updatedAt'> & { updatedAt?: number }): StationTask {
    const task: StationTask = {
      ...input,
      id: input.id?.trim() || randomUUID(),
      sequence: input.sequence || 'MainSequence',
      updatedAt: Date.now(),
    };
    const idx = this.data.tasks.findIndex((t) => t.id === task.id);
    if (idx >= 0) this.data.tasks[idx] = task;
    else this.data.tasks.push(task);
    this.saveToDisk();
    return task;
  }

  delete(id: string): void {
    this.data.tasks = this.data.tasks.filter((t) => t.id !== id);
    if (this.data.activeTaskId === id) this.data.activeTaskId = null;
    this.saveToDisk();
  }

  setActive(id: string | null): void {
    if (id && !this.data.tasks.some((t) => t.id === id)) throw new Error(`Station task "${id}" not found.`);
    this.data.activeTaskId = id;
    this.saveToDisk();
  }
}

function w(id: string, kind: UiWidgetConfig['kind'], title: string, colSpan: UiWidgetConfig['colSpan'], visible = true): UiWidgetConfig {
  return { id, kind, title, colSpan, visible };
}

export function defaultUiProfiles(): UiProfile[] {
  const now = Date.now();
  return [
    {
      id: 'manufacturing-line',
      name: 'Manufacturing Production Line',
      description: 'Shop-floor operator screen with FPY KPIs, live sequence progress bar, barcode scan-to-run, and step trace.',
      stationTitle: 'Manufacturing Test Station',
      subtitle: 'Production Line — Automated Test',
      theme: 'station-dark',
      kioskMode: false,
      fpyWarnThreshold: 95,
      fpyFailThreshold: 90,
      widgets: [
        w('w-header', 'header', 'Station Header', 12),
        w('w-kpi', 'kpiBar', 'Shift Yield & FPY', 12),
        w('w-progress', 'progressBar', 'Sequence Execution Progress', 12),
        w('w-task', 'taskSelector', 'Active Test Task', 6),
        w('w-barcode', 'barcodeInput', 'UUT Barcode Scanner', 6),
        w('w-entry', 'entryButtons', 'Run Controls', 12),
        w('w-verdict', 'verdictBanner', 'Last UUT Verdict', 12),
        w('w-exec', 'executionView', 'Live Step Trace', 8),
        w('w-cfg', 'stationConfig', 'Station Configuration', 4),
        w('w-status', 'statusBar', 'Status Bar', 12),
      ],
      updatedAt: now,
    },
    {
      id: 'multi-socket-batch',
      name: 'Multi-Socket Parallel / Batch',
      description: 'High-throughput parallel/batch station layout highlighting per-socket progress and verdicts.',
      stationTitle: 'Multi-Socket Test Station',
      subtitle: 'Parallel / Batch Fixture',
      theme: 'station-dark',
      kioskMode: false,
      fpyWarnThreshold: 95,
      fpyFailThreshold: 90,
      widgets: [
        w('w-header', 'header', 'Station Header', 12),
        w('w-kpi', 'kpiBar', 'Shift Yield & FPY', 12),
        w('w-progress', 'progressBar', 'Execution Progress', 12),
        w('w-sockets', 'socketGrid', 'Test Sockets Status', 12),
        w('w-entry', 'entryButtons', 'Batch / Socket Controls', 6),
        w('w-task', 'taskSelector', 'Station Task', 6),
        w('w-verdict', 'verdictBanner', 'Last Verdict', 12),
        w('w-exec', 'executionView', 'Selected Socket Steps', 12),
        w('w-status', 'statusBar', 'Status Bar', 12),
      ],
      updatedAt: now,
    },
    {
      id: 'kiosk-minimal',
      name: 'Kiosk Minimal (Operator Locked)',
      description: 'Minimal operator kiosk with scan-to-test, progress bar, FPY/Pass/Fail counters, and locked configuration.',
      stationTitle: 'Line Operator Kiosk',
      subtitle: 'Scan UUT to Start',
      theme: 'station-light',
      kioskMode: true,
      fpyWarnThreshold: 97,
      fpyFailThreshold: 92,
      widgets: [
        w('w-header', 'header', 'Station Header', 12),
        w('w-kpi', 'kpiBar', 'Pass / Fail / FPY', 12),
        w('w-barcode', 'barcodeInput', 'Scan UUT Barcode', 8),
        w('w-entry', 'entryButtons', 'Start / Stop', 4),
        w('w-progress', 'progressBar', 'Test Progress', 12),
        w('w-verdict', 'verdictBanner', 'Result Banner', 12),
        w('w-status', 'statusBar', 'Status Bar', 12),
      ],
      updatedAt: now,
    },
  ];
}

export class UiProfileStore {
  private file: string;
  private profiles: UiProfile[];

  constructor(configDir: string) {
    this.file = join(configDir, 'ui-profiles.json');
    this.profiles = this.load();
  }

  private load(): UiProfile[] {
    try {
      if (existsSync(this.file)) {
        const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as UiProfile[];
        if (Array.isArray(parsed) && parsed.length) return parsed;
      }
    } catch { /* fall back to defaults */ }
    return defaultUiProfiles();
  }

  private saveToDisk(): void {
    try { atomicWrite(this.file, this.profiles); } catch { /* ignore */ }
  }

  list(): UiProfile[] { return [...this.profiles]; }
  get(id: string): UiProfile | undefined { return this.profiles.find((p) => p.id === id); }

  save(input: Omit<UiProfile, 'updatedAt'> & { updatedAt?: number }): UiProfile {
    const profile: UiProfile = {
      ...input,
      id: input.id?.trim() || randomUUID(),
      updatedAt: Date.now(),
    };
    const idx = this.profiles.findIndex((p) => p.id === profile.id);
    if (idx >= 0) this.profiles[idx] = profile;
    else this.profiles.push(profile);
    this.saveToDisk();
    return profile;
  }

  delete(id: string): void {
    this.profiles = this.profiles.filter((p) => p.id !== id);
    if (!this.profiles.length) this.profiles = defaultUiProfiles();
    this.saveToDisk();
  }

  /** Exports a portable custom Operator UI bundle + starter launcher into a dedicated subfolder. */
  exportProject(id: string, outDir: string): string {
    const profile = this.get(id) ?? this.profiles[0];
    if (!profile) throw new Error('No UI profile found to export.');
    const safeId = sanitizeSlug(profile.id);
    const targetDir = join(outDir, `staf-oi-${safeId}`);
    mkdirSync(targetDir, { recursive: true });
    writeFileSync(join(targetDir, 'profile.stafui.json'), JSON.stringify(profile, null, 2));
    writeFileSync(
      join(targetDir, 'package.json'),
      JSON.stringify(
        {
          name: `staf-oi-${safeId.toLowerCase()}`,
          version: '1.0.0',
          private: true,
          description: `Custom STAF Sequencer Operator UI (${profile.name})`,
          scripts: {
            launch: `staf-sequencer --oi=custom --ui-profile=${safeId}`,
            'launch-production': 'staf-sequencer --oi=production',
          },
        },
        null,
        2,
      ),
    );
    const safeTitle = escapeHtml(profile.stationTitle || profile.name);
    const safeDesc = escapeHtml(profile.description ?? profile.subtitle ?? '');
    const safeTheme = profile.theme === 'station-light' ? 'station-light' : 'station-dark';
    writeFileSync(
      join(targetDir, 'index.html'),
      `<!doctype html>
<html lang="en" data-theme="${safeTheme}">
<head>
  <meta charset="utf-8" />
  <title>${safeTitle}</title>
  <style>
    body { margin: 0; font-family: system-ui, sans-serif; background: #1e1f22; color: #f1f1f2; padding: 24px; }
    .card { max-width: 780px; margin: 0 auto; background: #2b2c2d; border: 1px solid #505153; padding: 20px; border-radius: 4px; }
    pre { background: #191a1c; padding: 12px; overflow: auto; font-size: 12px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${safeTitle}</h1>
    <p>${safeDesc}</p>
    <p>Launch directly with STAF Sequencer Runtime or connect via gRPC (<code>127.0.0.1:50411</code>) using <code>sdk/ts</code>, <code>sdk/python</code>, or <code>sdk/dotnet</code>.</p>
    <pre>staf-sequencer --oi=custom --ui-profile=${escapeHtml(safeId)}</pre>
  </div>
</body>
</html>
`,
    );
    writeFileSync(
      join(targetDir, 'README.md'),
      `# ${profile.name.replace(/[\r\n]/g, ' ')}

Custom Operator Interface profile exported from **STAF Sequencer**.

## 1. Launch inside STAF Sequencer / STAF Sequencer Runtime

\`\`\`bash
staf-sequencer --oi=custom --ui-profile=${safeId}
\`\`\`

Or launch the built-in Production Manufacturing UI:

\`\`\`bash
staf-sequencer --oi=production
\`\`\`

## 2. Connect Standalone Custom Apps via gRPC SDK

The STAF Sequencer engine exposes its StationCore API on \`127.0.0.1:50411\` (\`proto/testsequencer.v1.proto\`):
- TypeScript / Web: \`sdk/ts\`
- Python: \`sdk/python\`
- C# / .NET: \`sdk/dotnet\`

Profile definition is stored in \`profile.stafui.json\`.
`,
    );
    return targetDir;
  }
}
