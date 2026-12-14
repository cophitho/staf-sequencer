// Constructors for new documents, sequences and steps. Every lane uses these, never hand-built literals.
import { container, errorContainer, num, str } from './property';
import type { SequenceDoc, SequenceFileDoc, StepDoc, StepSettings } from './doc';

let idCounter = 0;
const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
/** A TestStand-style unique id: "ID#:" + 22 base64url chars. Stable once written.
 *  Encodes by hand (no Buffer) because shared code also runs in the sandboxed renderer. */
export function newId(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  let bits = 0;
  let acc = 0;
  let out = '';
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 6) { bits -= 6; out += B64URL[(acc >> bits) & 63]; }
  }
  if (bits > 0) out += B64URL[(acc << (6 - bits)) & 63];
  idCounter++;
  return `ID#:${out.slice(0, 22)}`;
}

export function defaultSettings(over: Partial<StepSettings> = {}): StepSettings {
  return {
    precondition: '',
    runMode: 'Normal',
    recordResult: true,
    ignoreRunTimeErrors: false,
    preExpression: '',
    postExpression: '',
    statusExpression: '',
    looping: { type: 'None' },
    onPass: { kind: 'next' },
    onFail: { kind: 'next' },
    stepFailureCausesSequenceFailure: true,
    requirements: [],
    additionalResults: [],
    ...over,
  };
}

/** The Result container every step carries (Step.Result). Step types add fields (Numeric, PassFail, String...). */
export function baseResult() {
  return container('Result', [
    errorContainer('Error'),
    str('Status'),
    str('ReportText'),
    container('Common', [], 'CommonResults'),
  ]);
}

export function newStep(type: string, name: string, over: Partial<StepDoc> = {}): StepDoc {
  return {
    id: newId(),
    name,
    type,
    adapter: 'None',
    props: container('Step', [baseResult()]),
    settings: defaultSettings(),
    ...over,
  };
}

export function newSequence(name: string, over: Partial<SequenceDoc> = {}): SequenceDoc {
  return {
    name,
    kind: 'Normal',
    parameters: container('Parameters'),
    locals: container('Locals'),
    setup: [],
    main: [],
    cleanup: [],
    props: container('Sequence', [num('RecordResults', 1)]),
    ...over,
  };
}

export function newSequenceFile(over: Partial<SequenceFileDoc> = {}): SequenceFileDoc {
  return {
    path: null,
    format: 'new',
    fileGlobals: container('FileGlobals'),
    sequences: [newSequence('MainSequence')],
    types: [],
    modelOption: { kind: 'station' },
    props: container('SequenceFile'),
    ...over,
  };
}

export function _resetIdsForTests() { idCounter = 0; }
