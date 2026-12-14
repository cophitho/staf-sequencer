// XML .seq reader (Task 9): both grammars -> SequenceFileDoc. Never throws on unknown content: anything we do
// not model is kept (PropertyObject.unknown / xml bookkeeping) and written back on save.
import type { SequenceFileDoc, TypeDef } from '../../shared/model/doc';
import type { UnknownXml } from '../../shared/model/property';
import { attr, elements, parseXml, serialize, type XEl } from './dom';
import { readPropGrammar } from './grammar-prop';
import { propFromEl } from './grammar-teststand';
import { treeToDoc, typeFromRoot } from './map';
import { flowKindOf } from './flow';
import { get } from './props';
import { FLOW_PROPS } from '../../shared/steps/contracts';

export interface XmlReadResult { doc: SequenceFileDoc; warnings: string[] }

export class NotASequenceFileError extends Error {}

/** Reads the typelist of a TestStand-grammar file. Also used for workspaces and type palettes. */
export function readTypelist(typelist: XEl | undefined, sourceFile: string): TypeDef[] {
  if (!typelist) return [];
  return elements(typelist).map((td) => {
    const inner = elements(td)[0];
    const root = inner ? propFromEl(inner) : { name: attr(td, 'name') ?? '', kind: 'Container' as const, flags: 0, fields: [] };
    root.xml = { ...(root.xml ?? {}), wrapAttrs: td.attrs.map(([k, v]) => [k, v] as [string, string]) };
    const t = typeFromRoot(root, sourceFile);
    const extra = elements(td).slice(1);
    if (extra.length) t.unknown = extra.map((x) => ({ xml: serialize(x, { eol: '\n' }) }));
    return t;
  });
}

/** Top-level children of <teststandfileheader> other than typelist and Data, with their position. */
export function headerUnknown(root: XEl, known: string[]): UnknownXml[] {
  const out: UnknownXml[] = [];
  let prev: string | undefined;
  for (const c of elements(root)) {
    if (!known.includes(c.tag)) out.push(prev === undefined ? { xml: serialize(c, { eol: '\n' }) } : { xml: serialize(c, { eol: '\n' }), after: prev });
    prev = c.tag;
  }
  return out;
}

export function readXmlSeq(text: string, path: string | null = null): XmlReadResult {
  const warnings: string[] = [];
  const x = parseXml(text);
  const root = x.root;
  if (root.tag === 'teststandfileheader') {
    const type = attr(root, 'type');
    if (type && type !== 'SequenceFile') throw new NotASequenceFileError(`This is a TestStand ${type} file, not a sequence file.`);
    const dataEl = elements(root).find((c) => c.tag === 'Data');
    if (!dataEl) throw new NotASequenceFileError('This TestStand file has no Data section.');
    const data = propFromEl(dataEl);
    const types = readTypelist(elements(root).find((c) => c.tag === 'typelist'), path ?? '');
    const doc = treeToDoc({
      data, header: root.attrs.map(([k, v]) => [k, v] as [string, string]), types, path, format: 'xml',
      headerUnknown: headerUnknown(root, ['typelist', 'Data']),
    });
    warnings.push(...legacyFlowWarnings(doc));
    return { doc, warnings };
  }
  const hasProps = elements(root).some((c) => c.tag === 'Prop');
  if (hasProps) {
    const data = readPropGrammar(root, warnings);
    const doc = treeToDoc({ data, header: [], types: [], path, format: 'xml' });
    // The Prop grammar has no header: a save writes the 2026 header.
    delete doc.props.xml!.wrapAttrs;
    warnings.push(...legacyFlowWarnings(doc));
    return { doc, warnings };
  }
  throw new NotASequenceFileError(`This XML file is not a TestStand sequence file (root element <${root.tag}>).`);
}

/**
 * Flow steps that carry `Expr` or `Iterations` (names our old importer guessed) instead of TestStand's names.
 * They are kept verbatim; the warning says the condition or count will not be used until it is set again.
 */
export function legacyFlowWarnings(doc: SequenceFileDoc): string[] {
  const out: string[] = [];
  for (const seq of doc.sequences) for (const step of [...seq.setup, ...seq.main, ...seq.cleanup]) {
    const kind = flowKindOf(step.type);
    if (!kind) continue;
    if (get(step.props, 'Expr') && !get(step.props, FLOW_PROPS.condition))
      out.push(`Step "${step.name}" in ${seq.name} stores its condition as Expr. TestStand uses ${FLOW_PROPS.condition}, so set the condition again.`);
    if (get(step.props, 'Iterations') && !get(step.props, FLOW_PROPS.numLoops))
      out.push(`Step "${step.name}" in ${seq.name} stores its loop count as Iterations. TestStand uses ${FLOW_PROPS.numLoops}, so set the count again.`);
  }
  return out;
}
