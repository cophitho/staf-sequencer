// TestFlow .tfseq import and export (Task 14). The contract is TestFlow's (_ours/lib/sequences/tfseq.ts):
// { kind: "testflow.sequence", schemaVersion, sequence: SequenceRevision }, pretty JSON with a trailing
// newline, a newer schema refused before anything is read. Each TestFlow node becomes one step on the
// 'TestFlow' adapter holding the node verbatim; the revision's own fields are kept on the sequence, so an
// unedited import exports the same text.
import type { SequenceDoc, SequenceFileDoc, StepDoc } from '../shared/model/doc';
import { newSequence, newSequenceFile, newStep } from '../shared/model/factory';
import { container, type PropertyObject } from '../shared/model/property';
import { get } from './xml/props';

export const TFSEQ_KIND = 'testflow.sequence';
export const TFSEQ_SCHEMA_VERSION = 1;
export const TESTFLOW_ADAPTER = 'TestFlow';
/** Sequence prop holding the revision JSON (minus nodes and params, which the steps and parameters carry). */
const META = 'TestFlowRevision';

export interface TfNode { type: string; id?: string; settings?: Record<string, unknown>; [k: string]: unknown }
export interface TfParam { name: string; type: 'number' | 'string' | 'bool'; required?: boolean; default?: number | string | boolean; description?: string }
export interface TfRevision {
  sequenceId: string; revision: number; name: string; description?: string;
  nodes: TfNode[]; params: TfParam[]; returns?: unknown;
  authorId: string; authorName?: string; sourceWorkflowId?: string;
  published: true; publishedAt: string; schemaVersion?: number; notes?: string; contractTest?: unknown;
  [k: string]: unknown;
}
export interface TfseqFile { kind: typeof TFSEQ_KIND; schemaVersion: number; sequence: TfRevision }

export class TfseqError extends Error { readonly code = 'tfseq-invalid'; }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Parses and checks a .tfseq file the way TestFlow's importer does. */
export function parseTfseq(text: string): TfseqFile {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch (e) { throw new TfseqError(`That file is not valid JSON, so it is not a .tfseq sequence: ${(e as Error).message}`); }
  if (!isRecord(parsed)) throw new TfseqError('A .tfseq file holds one JSON object; this one does not.');
  if (parsed.kind !== TFSEQ_KIND) throw new TfseqError(`This is not a .tfseq sequence file (expected "kind": "${TFSEQ_KIND}").`);
  const v = parsed.schemaVersion;
  if (!Number.isInteger(v) || (v as number) < 1) throw new TfseqError('This .tfseq file does not declare a schema version, so it cannot be read safely.');
  if ((v as number) > TFSEQ_SCHEMA_VERSION) throw new TfseqError(`This .tfseq file was written by a newer TestFlow (schema ${v}; STAF Sequencer reads ${TFSEQ_SCHEMA_VERSION}). Nothing was imported.`);
  const seq = parsed.sequence;
  if (!isRecord(seq)) throw new TfseqError('This .tfseq file has no "sequence" in it.');
  const problems: string[] = [];
  for (const k of ['sequenceId', 'name', 'authorId', 'publishedAt']) if (typeof seq[k] !== 'string' || !seq[k]) problems.push(`"${k}" is missing`);
  if (!Number.isInteger(seq.revision) || (seq.revision as number) < 1) problems.push('"revision" is not a positive whole number');
  if (!Array.isArray(seq.nodes) || !seq.nodes.length) problems.push('"nodes" is missing or empty');
  else {
    const ids = new Set<string>();
    seq.nodes.forEach((n, i) => {
      if (!isRecord(n) || typeof n.type !== 'string') return problems.push(`step ${i + 1} is not a workflow step`);
      if (typeof n.id !== 'string' || !n.id) return problems.push(`step ${i + 1} has no id`);
      if (ids.has(n.id)) problems.push(`two steps share the id "${n.id}"`);
      ids.add(n.id);
    });
  }
  if (!Array.isArray(seq.params)) problems.push('"params" is missing');
  if (problems.length) throw new TfseqError(`This .tfseq file could not be imported: ${problems.join('; ')}.`);
  return parsed as unknown as TfseqFile;
}

const KIND_OF: Record<TfParam['type'], PropertyObject['kind']> = { number: 'Number', string: 'String', bool: 'Boolean' };
const ZERO: Record<TfParam['type'], number | string | boolean> = { number: 0, string: '', bool: false };

/** A TestFlow sequence as a STAF Sequencer sequence. */
export function tfseqToSequence(file: TfseqFile): SequenceDoc {
  const rev = file.sequence;
  const params = container('Parameters', rev.params.map((p) => {
    const f: PropertyObject = { name: p.name, kind: KIND_OF[p.type] ?? 'String', value: p.default ?? ZERO[p.type], flags: 0 };
    if (p.description) f.comment = p.description;
    return f;
  }));
  const main = rev.nodes.map((n): StepDoc => {
    const label = typeof n.settings?.name === 'string' && n.settings.name ? n.settings.name : typeof n.settings?.label === 'string' && n.settings.label ? n.settings.label : n.type;
    const s = newStep('Action', label as string, { id: n.id, adapter: TESTFLOW_ADAPTER });
    s.module = { adapter: TESTFLOW_ADAPTER, entry: n.type, params: [], extra: { node: n } };
    return s;
  });
  const meta = { ...rev, nodes: null, params: rev.params.map(({ name, required, default: d }) => ({ name, required, hasDefault: d !== undefined })) };
  const seq = newSequence(rev.name, { parameters: params, main });
  if (rev.description) seq.comment = rev.description;
  seq.props.fields = [...(seq.props.fields ?? []), { name: META, kind: 'String', value: JSON.stringify({ fileSchema: file.schemaVersion, rev: meta }), flags: 0 }];
  return seq;
}

export function tfseqToDoc(text: string, path: string | null = null): SequenceFileDoc {
  const doc = newSequenceFile({ sequences: [tfseqToSequence(parseTfseq(text))] });
  doc.path = path;
  return doc;
}

/** The .tfseq text for one sequence. Steps not from TestFlow export as `{ type: <step type>, id }` nodes. */
export function sequenceToTfseq(seq: SequenceDoc, defaults: { authorId?: string; now?: string } = {}): string {
  const metaText = get(seq.props, META)?.value;
  const meta = typeof metaText === 'string' ? JSON.parse(metaText) as { fileSchema: number; rev: Record<string, unknown> & { params: { name: string; required?: boolean; hasDefault: boolean }[] } } : undefined;
  const steps = [...seq.setup, ...seq.main, ...seq.cleanup];
  const nodes = steps.map((s): TfNode => {
    const node = s.module?.adapter === TESTFLOW_ADAPTER ? (s.module.extra?.node as TfNode | undefined) : undefined;
    return node ? { ...node, id: s.id } : { type: s.type, id: s.id, settings: { name: s.name } };
  });
  const params: TfParam[] = (seq.parameters.fields ?? []).map((f) => {
    const type: TfParam['type'] = f.kind === 'Number' ? 'number' : f.kind === 'Boolean' ? 'bool' : 'string';
    const old = meta?.rev.params.find((p) => p.name === f.name);
    const p: TfParam = { name: f.name, type };
    if (old?.required !== undefined) p.required = old.required;
    const v = f.value as number | string | boolean | undefined;
    if (v !== undefined && (old ? old.hasDefault || v !== ZERO[type] : true)) p.default = v;
    if (f.comment) p.description = f.comment;
    return p;
  });
  // Keep the revision's own key order: nodes and params go back where they were.
  const rev: Record<string, unknown> = meta
    ? Object.fromEntries(Object.entries(meta.rev).map(([k, v]) => [k, k === 'nodes' ? nodes : k === 'params' ? params : k === 'description' ? seq.comment : v]))
    : {
        sequenceId: seq.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'sequence',
        revision: 1, name: seq.name, description: seq.comment, nodes, params,
        authorId: defaults.authorId ?? 'test-sequencer', published: true,
        publishedAt: defaults.now ?? new Date().toISOString(), schemaVersion: TFSEQ_SCHEMA_VERSION,
      };
  if (!('nodes' in rev)) rev.nodes = nodes;
  if (!('params' in rev)) rev.params = params;
  rev.name = seq.name;
  const file = { kind: TFSEQ_KIND, schemaVersion: meta?.fileSchema ?? TFSEQ_SCHEMA_VERSION, sequence: rev };
  return `${JSON.stringify(file, null, 2)}\n`;
}
