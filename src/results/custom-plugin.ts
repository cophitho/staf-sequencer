// Custom Process Model Plug-In (.seq) factory: executes customer-authored .seq plug-in entry points
// ("Model Plugin - Begin", "Model Plugin - Pre UUT", "Model Plugin - UUT Start", "Model Plugin - OnTheFly Step Results",
// "Model Plugin - UUT Done", "Model Plugin - Post UUT", "Model Plugin - Batch Done", "Model Plugin - End").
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

  const invokeEntry = async (
    ctx: PluginContext,
    entryPoint: string,
    params: Record<string, string | number | boolean>,
  ): Promise<void> => {
    if (!opt.sequenceFile) return;
    if (!ctx.runSequence) {
      ctx.emit({
        t: 'log',
        instanceId: inst.id,
        level: 'Info',
        message: `Custom plug-in "${label}" ${entryPoint} (offline/simulated host).`,
      });
      return;
    }
    try {
      await ctx.runSequence(opt.sequenceFile, entryPoint, params);
    } catch (e) {
      ctx.emit({
        t: 'error',
        instanceId: inst.id,
        message: `Custom plug-in "${label}" (${entryPoint}): ${(e as Error).message}`,
      });
    }
  };

  return {
    async begin(ctx) {
      if (!opt.sequenceFile) {
        ctx.emit({ t: 'log', instanceId: inst.id, level: 'Warning', message: `Custom plug-in "${inst.outputName}" has no .seq file configured.` });
        return;
      }
      await invokeEntry(ctx, 'Model Plugin - Begin', { ModelType: ctx.modelType, ClientFile: ctx.clientFile });
    },
    async preUut(ctx, info) {
      await invokeEntry(ctx, 'Model Plugin - Pre UUT', {
        SerialNumber: info.serialNumber,
        Socket: info.socket ?? 0,
        BatchSerialNumber: info.batchSerialNumber ?? '',
      });
    },
    async uutStart(ctx, info) {
      await invokeEntry(ctx, 'Model Plugin - UUT Start', {
        SerialNumber: info.serialNumber,
        Socket: info.socket ?? 0,
        BatchSerialNumber: info.batchSerialNumber ?? '',
      });
    },
    async onTheFly(ctx, records, socket) {
      if (!opt.onTheFly || !records.length) return;
      await invokeEntry(ctx, 'Model Plugin - OnTheFly Step Results', {
        ResultCount: records.length,
        Socket: socket ?? 0,
      });
    },
    async uutDone(ctx, uut) {
      await invokeEntry(ctx, 'Model Plugin - UUT Done', {
        SerialNumber: uut.serialNumber,
        Status: uut.status,
        DurationMs: uut.durationMs,
        Socket: uut.socket ?? 0,
        StationId: uut.stationId,
      });
    },
    async postUut(ctx, uut) {
      await invokeEntry(ctx, 'Model Plugin - Post UUT', {
        SerialNumber: uut.serialNumber,
        Status: uut.status,
        Socket: uut.socket ?? 0,
      });
    },
    async batchDone(ctx, batch) {
      await invokeEntry(ctx, 'Model Plugin - Batch Done', {
        BatchSerialNumber: batch.batchSerialNumber,
        UutCount: batch.uuts.length,
      });
    },
    async end(ctx, status) {
      await invokeEntry(ctx, 'Model Plugin - End', { Status: status, ModelType: ctx.modelType });
    },
  };
}

registerPluginFactory<CustomSeqPluginOptions>({
  kind: 'customSeq',
  label: 'Custom Model Plug-In (.seq)',
  defaultOutputName: 'Custom Plug-In',
  defaultOptions: defaultCustomSeqOptions,
  summary: customSeqSummary,
  create: createCustomSeqPlugin,
  manualOnly: true,
});
