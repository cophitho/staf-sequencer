// Any TestStand XML file that is not a sequence file (workspace, project, options, XML station files): the
// same `<teststandfileheader type=...>` grammar holding one Data tree. Read and written losslessly.
import type { TypeDef } from '../../shared/model/doc';
import type { PropertyObject, UnknownXml } from '../../shared/model/property';
import { attr, el, elements, parseXml } from './dom';
import { HEADER_2026, headerFor, propFromEl, propToEl } from './grammar-teststand';
import { headerUnknown, readTypelist } from './read';
import { fileText, typelistEl, withUnknown } from './write';

export interface TsPropertyFile {
  /** The header's `type` attribute ("Workspace", "Project", ...). */
  type: string;
  header: [string, string][];
  types: TypeDef[];
  data: PropertyObject;
  unknown?: UnknownXml[];
  /** True when the file had a <typelist> element (always written back when it did). */
  hasTypelist: boolean;
}

export function readTsPropertyFile(text: string, sourceFile = ''): TsPropertyFile {
  const root = parseXml(text).root;
  if (root.tag !== 'teststandfileheader') throw new Error(`Not a TestStand XML file (root element <${root.tag}>).`);
  const dataEl = elements(root).find((c) => c.tag === 'Data');
  const typelist = elements(root).find((c) => c.tag === 'typelist');
  const data = dataEl ? propFromEl(dataEl) : { name: 'Data', kind: 'Container' as const, flags: 0, fields: [] };
  const f: TsPropertyFile = {
    type: attr(root, 'type') ?? '',
    header: root.attrs.map(([k, v]) => [k, v] as [string, string]),
    types: readTypelist(typelist, sourceFile),
    data,
    hasTypelist: !!typelist,
  };
  const u = headerUnknown(root, ['typelist', 'Data']);
  if (u.length) f.unknown = u;
  return f;
}

export function writeTsPropertyFile(f: TsPropertyFile): string {
  const header = f.header.length ? f.header : headerFor(f.type, HEADER_2026);
  const kids = [...(f.hasTypelist || f.types.length ? [typelistEl(f.types)] : []), propToEl({ ...f.data, name: 'Data' })];
  return fileText(el('teststandfileheader', header, withUnknown(kids, f.unknown)));
}

export function newTsPropertyFile(type: string, dataClass: string): TsPropertyFile {
  return {
    type, header: headerFor(type), types: [], hasTypelist: true,
    data: { name: 'Data', kind: 'Container', flags: 0, fields: [], xml: { attrs: [['classname', dataClass]] } },
  };
}
