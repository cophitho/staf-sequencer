// Custom Process Model Plug-In (.seq) factory (Phase 3.2): allows registering user-authored .seq
// plug-in files in Result Processing configurations alongside Report, Database and Offline Results.
import { registerPluginFactory, type PluginContext, type PluginInstance, type ResultPlugin } from './plugins';

export interface CustomSeqPluginOptions {
  sequenceFile: string;
  description?: string;
  onTheFly?: boolean;
}

export function defaultCustomSeqOptions(): CustomSeqPluginOptions {
  return { sequenceFile: '', description: '', onTheFly: false };
}

export function normalizeCustomSeqOptions(o?: Partial<CustomSeqPluginOptions> | null): CustomSeqPluginOptions {
  return { ...defaultCustomSeqOptions(), ...(o ?? {}) };
}

export function customSeqSummary(o?: Partial<CustomSeqPluginOptions> | null): string {
  const opt = normalizeCustomSeqOptions(o);
  if (!opt.sequenceFile) return 'No .seq file selected';
  const name = opt.sequenceFile.split(/[\\/]/).pop() ?? opt.sequenceFile;
  return [name, opt.onTheFly ? 'On-The-Fly' : ''].filter(Boolean).join(', ');
}

export function createCustomSeqPlugin(inst: PluginInstance<CustomSeqPluginOptions>): ResultPlugin {
  const opt = normalizeCustomSeqOptions(inst.options);
  const label = opt.sequenceFile ? (opt.sequenceFile.split(/[\\/]/).pop() ?? opt.sequenceFile) : inst.outputName;
  return {
    begin(ctx: PluginContext) {
      if (!opt.sequenceFile) {
        ctx.emit({ t: 'log', instanceId: inst.id, level: 'Warning', message: `Custom plug-in "${inst.outputName}" has no .seq file configured.` });
        return;
      }
      ctx.emit({ t: 'log', instanceId: inst.id, level: 'Warning', message: `Custom plug-in "${label}" Begin (${ctx.modelType}) — experimental lifecycle logging only; .seq entry points are not executed directly.` });
    },
    uutDone(ctx: PluginContext, uut) {
      if (!opt.sequenceFile) return;
      ctx.emit({ t: 'log', instanceId: inst.id, level: 'Info', message: `Custom plug-in "${label}" UUT Done: ${uut.serialNumber || '(no serial)'} (${uut.status}).` });
    },
    end(ctx: PluginContext, status) {
      if (!opt.sequenceFile) return;
      ctx.emit({ t: 'log', instanceId: inst.id, level: 'Info', message: `Custom plug-in "${label}" End (${status}).` });
    },
  };
}

registerPluginFactory<CustomSeqPluginOptions>({
  kind: 'customSeq',
  label: 'Custom Model Plug-In (.seq — Experimental)',
  defaultOutputName: 'Custom Plug-In',
  defaultOptions: defaultCustomSeqOptions,
  summary: customSeqSummary,
  create: createCustomSeqPlugin,
  manualOnly: true,
});
