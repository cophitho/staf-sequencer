// XML .seq writer (Task 10): SequenceFileDoc -> TestStand's XML grammar. A file we read keeps its own header
// (so a 2019-format file stays a 2019-format file); a new file gets the 2026 header. Unknown elements go back
// where they were. Saves are atomic (fs-util.writeAtomic).
import type { SequenceFileDoc, TypeDef } from '../../shared/model/doc';
import type { UnknownXml } from '../../shared/model/property';
import { encodeUtf8Bom, writeAtomic, type SaveOptions } from '../fs-util';
import { el, parseFragment, serialize, type XEl, type XNode } from './dom';
import { HEADER_2026, headerFor, propToEl } from './grammar-teststand';
import { docToTree } from './map';

export interface WriteOptions {
  /** Replace the header with the 2026 one (File Converter "update version"). */
  updateVersion?: boolean;
}

const DEFAULT_TYPEDEF_ATTRS: [string, string][] = [['alwayssavetype', 'false'], ['additionaltypeflags', '0']];

export function typelistEl(types: TypeDef[]): XEl {
  return el('typelist', [], types.map((t) => {
    const root = { ...t.root, name: t.name };
    const wrap = root.xml?.wrapAttrs ?? DEFAULT_TYPEDEF_ATTRS;
    const inner = propToEl({ ...root, xml: root.xml ? { ...root.xml, wrapAttrs: undefined } : undefined });
    const extra = (t.unknown ?? []).map((u) => parseFragment(u.xml));
    return el('typedef', wrap, [inner, ...extra]);
  }));
}

/** Places unknown top-level elements back after the element they followed. */
export function withUnknown(children: XEl[], unknown: UnknownXml[] | undefined): XNode[] {
  const out: XNode[] = [...children];
  let lead = 0;
  for (const u of unknown ?? []) {
    const node = parseFragment(u.xml);
    if (u.after === undefined) { out.splice(lead++, 0, node); continue; }
    let at = -1;
    for (let i = out.length - 1; i >= 0; i--) if ((out[i] as XEl).tag === u.after) { at = i; break; }
    if (at < 0) out.push(node); else out.splice(at + 1, 0, node);
  }
  return out;
}

export function fileText(header: XEl): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\r\n${serialize(header)}\r\n`;
}

export function writeXmlSeq(doc: SequenceFileDoc, opts: WriteOptions = {}): string {
  const tree = docToTree(doc);
  const header = !tree.header?.length || opts.updateVersion ? headerFor('SequenceFile', HEADER_2026) : tree.header;
  const children = withUnknown([typelistEl(tree.types), propToEl(tree.data)], tree.headerUnknown);
  return fileText(el('teststandfileheader', header, children));
}

/** Writes the file atomically as UTF-8 with a byte-order mark, as TestStand does. */
export async function saveXmlSeq(doc: SequenceFileDoc, path: string, opts: WriteOptions & SaveOptions = {}): Promise<void> {
  await writeAtomic(path, encodeUtf8Bom(writeXmlSeq(doc, opts)), opts);
}
