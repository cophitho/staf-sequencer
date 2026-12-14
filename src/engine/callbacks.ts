// Engine callbacks (Task 26, List_of_Engine_Callbacks.txt, Caveats_for_Using_Engine_Callbacks.txt).
// Each kind exists at three levels: SequenceFile<X> in the step's own file, ProcessModel<X> in the model
// file (for steps in client files and their subsequences), and Station<X> in StationCallbacks.seq. They run
// in that order (file over model over station); a callback that sets Step.CancelStepCallback stops the rest.
// Empty callback sequences are not called. Engine callbacks do not fire inside other engine callbacks,
// except SequenceFileLoad and SequenceFileUnload, which only exist at file level.
import { clone, field, type PropertyObject } from '../shared/model/property';
import type { SequenceDoc, SequenceFileDoc } from '../shared/model/doc';
import type { Frame } from './context';
import type { Thread } from './executor';
import { RuntimeError, type StepRun } from './step-actions';

export type EngineCallbackKind =
  | 'PreStep' | 'PostStep' | 'PreInteractive' | 'PostInteractive' | 'Load' | 'Unload'
  | 'PostResultListEntry' | 'PostResults' | 'PostStepRuntimeError' | 'PostStepFailure';

/** Every engine callback name NI documents, by level (List of Engine Callbacks). */
export const ENGINE_CALLBACK_NAMES = {
  sequenceFile: ['SequenceFilePreStep', 'SequenceFilePostStep', 'SequenceFilePreInteractive', 'SequenceFilePostInteractive',
    'SequenceFileLoad', 'SequenceFileUnload', 'SequenceFilePostResultListEntry', 'SequenceFilePostResults',
    'SequenceFilePostStepRuntimeError', 'SequenceFilePostStepFailure'],
  processModel: ['ProcessModelPreStep', 'ProcessModelPostStep', 'ProcessModelPreInteractive', 'ProcessModelPostInteractive',
    'ProcessModelPostResultListEntry', 'ProcessModelPostResults', 'ProcessModelPostStepRuntimeError', 'ProcessModelPostStepFailure'],
  station: ['StationPreStep', 'StationPostStep', 'StationPreInteractive', 'StationPostInteractive', 'StationPostResultListEntry',
    'StationPostResults', 'StationPostStepRuntimeError', 'StationPostStepFailure'],
} as const;

const suffix = (k: EngineCallbackKind) => (k === 'Load' ? 'Load' : k === 'Unload' ? 'Unload' : k);

function isEmpty(seq: SequenceDoc): boolean {
  return seq.setup.length + seq.main.length + seq.cleanup.length === 0;
}

/** The callback sequences to run for a kind, in precedence order (file, model, station). */
export function findEngineCallbacks(thread: Thread, kind: EngineCallbackKind, file: SequenceFileDoc | undefined, frame?: Frame):
  { file: SequenceFileDoc; seq: SequenceDoc; level: 'file' | 'model' | 'station' }[] {
  const out: { file: SequenceFileDoc; seq: SequenceDoc; level: 'file' | 'model' | 'station' }[] = [];
  const add = (f: SequenceFileDoc | null | undefined, name: string, level: 'file' | 'model' | 'station') => {
    const seq = f?.sequences.find((s) => s.name === name);
    if (f && seq && !isEmpty(seq)) out.push({ file: f, seq, level });
  };
  add(file, `SequenceFile${suffix(kind)}`, 'file');
  if (kind === 'Load' || kind === 'Unload') return out;
  const model = thread.exec.model;
  if (model && !(frame?.isProcessModel ?? false) && model.modelFile !== file) add(model.modelFile, `ProcessModel${kind}`, 'model');
  add(thread.engine.opts.stationCallbacks, `Station${kind}`, 'station');
  return out;
}

export async function runEngineCallbacks(
  thread: Thread, kind: EngineCallbackKind, frame: Frame | undefined, sr?: StepRun, resultEntry?: PropertyObject,
  fileOverride?: SequenceFileDoc,
): Promise<void> {
  if (kind !== 'Load' && kind !== 'Unload') {
    if (frame?.isEngineCallback) return;
    if (thread.frames.some((f) => f.isEngineCallback)) return;
  }
  const file = fileOverride ?? frame?.file;
  for (const cb of findEngineCallbacks(thread, kind, file, frame)) {
    const params = clone(cb.seq.parameters);
    // Step and Result are passed by reference: the callback edits the run-time step (retry, force pass).
    params.fields = (params.fields ?? []).map((p) => {
      const n = p.name.toLowerCase();
      if (sr && n === 'step') return sr.props;
      if (sr && n === 'result') return resultEntry ? { ...resultEntry, name: p.name } : sr.result;
      return p;
    });
    const out = await thread.runSequence({
      file: cb.file, seq: cb.seq, params, caller: frame, callingStep: sr?.props,
      isProcessModel: cb.level === 'model' || !!thread.exec.model?.isModelFile(cb.file), isEngineCallback: true,
    });
    if (out.error) throw new RuntimeError(`${cb.seq.name}: ${out.error.msg}`, out.error.code);
    if (sr) {
      const cancel = field(sr.props, 'CancelStepCallback');
      if (cancel?.value) { cancel.value = false; break; }
    }
  }
}
