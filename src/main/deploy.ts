// Deployment Utility jobs in main (Task 60): one build at a time, log entries streamed to the window, abortable.
import { buildDeployment, type BuildResult, type DeploySpec, type LogEntry } from '../tools/deploy/index';
import type { SearchDir } from '../tools/common/paths';

export interface DeployJobHooks { onLog(e: LogEntry): void; onProgress(value: number, text: string): void }

/** Rough progress from the log codes (analysis to 40%, staging to 70%, installers to 100%). */
function progressFor(e: LogEntry): [number, string] | undefined {
  if (e.code === 110) return [5, 'Analyzing'];
  if (e.code === 130) return [40, 'Analysis finished'];
  if (e.code === 140) return [45, 'Staging files'];
  if (e.code === 141) return [70, 'Image staged'];
  if (e.code === 160) return [75, 'Building installers'];
  if (e.code === 161 || e.code === 162 || e.code === 163) return [85, e.message];
  if (e.code === 190 || e.code === 199) return [100, e.message];
  return undefined;
}

export class DeployRunner {
  private controller: AbortController | null = null;

  get busy(): boolean { return this.controller !== null; }

  async run(spec: DeploySpec, specFile: string | null, hooks: DeployJobHooks, opts: { analyzeOnly?: boolean; searchDirs?: SearchDir[] } = {}): Promise<BuildResult> {
    if (this.controller) throw new Error('A deployment build is already running.');
    this.controller = new AbortController();
    try {
      hooks.onProgress(1, 'Starting');
      return await buildDeployment(spec, specFile ?? undefined, {
        analyzeOnly: opts.analyzeOnly,
        signal: this.controller.signal,
        deps: { stationSearchDirs: opts.searchDirs },
        onLog: (e) => {
          hooks.onLog(e);
          const p = progressFor(e);
          if (p) hooks.onProgress(p[0], p[1]);
        },
      });
    } finally {
      this.controller = null;
    }
  }

  abort(): void { this.controller?.abort(); }
}
