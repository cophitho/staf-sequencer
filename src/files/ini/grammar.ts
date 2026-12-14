// TestStand's INI property format, best effort. TestStand writes the same PropertyObject trees as INI text
// (INI sequence files, StationGlobals.ini, Users.ini, type palettes, Cfg files). We have no INI file saved by
// TestStand yet, so the layout below is our reading of public descriptions and is UNVERIFIED (Task 8,
// docs/format/probes.md section INI). Everything INI-specific lives here so the probes change one file.
//
//   [Def, <Root>]                 declarations: one line per property whose kind a value cannot show
//   <lookup> = <Class>            Class: Num Str Bool ExprValue PathValue Ref Obj, arrays Nums Strs Bools Objs,
//                                 or a named object class (Sequence, Step, SequenceFileData...) = an object
//   [<Root>]                      values
//   <lookup> = <value>            "text" (\" \\ \n \r \t escapes), a number, True/False
//   %FLG: <lookup> = <n>          property flags
//   %TYPE: <lookup> = "<name>"    named type (typename)
//   %NAME: <lookup> = "<name>"    an array item's name
//   %CMT: <lookup> = "<text>"     comment
//   %LO: / %HI: <lookup> = [i]    array bounds (an empty array is %HI: x = [])
//
// Lookups are TestStand lookup strings relative to the root: `Seq[0].Main[1].TS.PreCond`.
import { parseLookup, type PathSeg, type PropKind, type PropertyObject, type Scalar } from '../../shared/model/property';
import { classFor, kindOfClass, parseBounds } from '../xml/grammar-teststand';

export interface IniEntry { key: string; value: string; meta?: string; line: number }
export interface IniSection { name: string; entries: IniEntry[] }

export class IniSyntaxError extends Error {}

export function parseIni(text: string): IniSection[] {
  const sections: IniSection[] = [];
  let cur: IniSection | null = null;
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith(';') || line.startsWith('#')) return;
    const sec = /^\[(.*)\]$/.exec(line);
    if (sec) { cur = { name: sec[1].trim(), entries: [] }; sections.push(cur); return; }
    if (!cur) throw new IniSyntaxError(`Line ${i + 1}: a value before any [section].`);
    const meta = /^%([A-Za-z]+):\s*/.exec(line);
    // `%[0] = "jane"`: an array element of the section's own array (the users lane's Users.ini layout).
    const body = meta ? line.slice(meta[0].length) : line.replace(/^%(\[[^\]]*\])/, '$1');
    const eq = splitAssignment(body);
    if (!eq) throw new IniSyntaxError(`Line ${i + 1}: expected "name = value".`);
    const e: IniEntry = { key: eq[0], value: eq[1], line: i + 1 };
    if (meta) e.meta = meta[1].toUpperCase();
    (cur as IniSection).entries.push(e);
  });
  return sections;
}

/** Splits at the first `=` outside brackets and quotes (`Locals["a=b"] = 1`). */
function splitAssignment(s: string): [string, string] | null {
  let depth = 0, q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"' && s[i - 1] !== '\\') q = !q;
    else if (!q && c === '[') depth++;
    else if (!q && c === ']') depth--;
    else if (!q && depth === 0 && c === '=') return [s.slice(0, i).trim(), s.slice(i + 1).trim()];
  }
  return null;
}

export function unquote(v: string): string {
  const t = v.trim();
  if (!(t.length >= 2 && t.startsWith('"') && t.endsWith('"'))) return t;
  return t.slice(1, -1).replace(/\\(["\\nrt])/g, (_m, c: string) => ({ n: '\n', r: '\r', t: '\t' } as Record<string, string>)[c] ?? c);
}

export function quote(s: string): string {
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t')}"`;
}

function inferKind(v: string): PropKind {
  const t = v.trim();
  if (t.startsWith('"')) return 'String';
  if (/^(true|false)$/i.test(t)) return 'Boolean';
  if (t === '') return 'Reference';
  return 'Number';
}

function scalarFrom(kind: PropKind, v: string, p: PropertyObject): Scalar {
  switch (kind) {
    case 'Number': {
      const t = unquote(v);
      return p.numRep && p.numRep !== 'Double' ? BigInt(t || '0') : t === '' ? 0 : Number(t);
    }
    case 'Boolean': return /^true$/i.test(unquote(v));
    case 'Reference': return null;
    default: return unquote(v);
  }
}

// ---- tree building --------------------------------------------------------------------------------

function newNode(name: string, kind: PropKind): PropertyObject {
  const p: PropertyObject = { name, kind, flags: 0 };
  if (kind === 'Container') p.fields = [];
  if (kind === 'Array') { p.elements = []; p.elementType = { kind: 'Container' }; p.lowerBounds = [0]; p.upperBounds = [-1]; }
  return p;
}

function setKind(p: PropertyObject, cls: string): void {
  const info = kindOfClass(cls);
  p.kind = info.kind;
  if (info.numRep) p.numRep = info.numRep;
  if (info.kind !== 'Container') delete p.fields;
  if (info.kind !== 'Array') { delete p.elements; delete p.elementType; delete p.lowerBounds; delete p.upperBounds; }
  if (info.kind === 'Container') { p.fields ??= []; delete p.value; }
  else if (info.kind === 'Array') {
    p.elements ??= []; p.elementType = info.elemRep ? { kind: info.elem!, numRep: info.elemRep } : { kind: info.elem! };
    p.lowerBounds ??= [0]; p.upperBounds ??= [p.elements.length - 1]; delete p.value;
  } else if (p.value === undefined) p.value = info.kind === 'Number' ? 0 : info.kind === 'Boolean' ? false : info.kind === 'Reference' ? null : '';
  // A named class (Sequence, Step...) is kept as the item's tag, as the XML grammar writes it.
  if (!(cls in KNOWN_CLASSES)) p.xml = { ...(p.xml ?? {}), tag: cls };
}
const KNOWN_CLASSES = Object.fromEntries(['Str', 'Num', 'Bool', 'ExprValue', 'PathValue', 'Ref', 'Obj', 'I64', 'U64', 'Enum', 'Objs', 'Nums', 'Strs', 'Bools', 'Refs', 'ExprValues', 'PathValues', 'I64s', 'U64s', 'Enums'].map((c) => [c, true]));

/** Walks to a node, creating containers, arrays and items on the way. `leafKind` types a new leaf. */
function walk(root: PropertyObject, segs: PathSeg[], leafKind?: PropKind): PropertyObject {
  let cur = root;
  segs.forEach((seg, k) => {
    const last = k === segs.length - 1;
    const nextIsIndex = !last && 'index' in segs[k + 1];
    if ('name' in seg) {
      if (cur.kind !== 'Container') { cur.kind = 'Container'; cur.fields ??= []; }
      let next = cur.fields!.find((f) => f.name === seg.name);
      if (!next) { next = newNode(seg.name, last ? leafKind ?? 'Container' : nextIsIndex ? 'Array' : 'Container'); cur.fields!.push(next); }
      cur = next;
    } else {
      if (cur.kind !== 'Array') setKind(cur, 'Objs');
      const off = seg.index.length === 1 ? seg.index[0] - (cur.lowerBounds?.[0] ?? 0) : seg.index[0];
      const els = cur.elements!;
      const elemKind = last ? leafKind ?? cur.elementType!.kind : nextIsIndex ? 'Array' : 'Container';
      if (last && leafKind && leafKind !== 'Container' && !els.length) cur.elementType = { kind: leafKind };
      while (els.length <= off) els.push(newNode('', elemKind));
      cur.upperBounds = [Math.max(cur.upperBounds?.[0] ?? -1, (cur.lowerBounds?.[0] ?? 0) + els.length - 1)];
      cur = els[off];
    }
  });
  return cur;
}

/** INI sections -> one PropertyObject tree per root (the name after "Def," or the section name). */
export function iniToTrees(sections: IniSection[], warnings: string[] = []): Map<string, PropertyObject> {
  const roots = new Map<string, PropertyObject>();
  const rootOf = (name: string) => {
    let r = roots.get(name);
    if (!r) { r = newNode(name, 'Container'); roots.set(name, r); }
    return r;
  };
  for (const sec of sections) {
    const def = /^Def\s*,\s*(.+)$/i.exec(sec.name);
    const [first, ...prefix] = (def ? def[1] : sec.name).split('.');
    // A root may carry an index: [UserList[0].Privileges] is element 0 of the root array UserList.
    const bracket = first.indexOf('[');
    const rootName = bracket > 0 ? first.slice(0, bracket) : first;
    const root = rootOf(rootName.trim());
    const rest = (bracket > 0 ? first.slice(bracket) : '') + (prefix.length ? `${bracket > 0 ? '.' : ''}${prefix.join('.')}` : '');
    let pre: PathSeg[];
    try { pre = rest ? parseLookup(rest) : []; } catch { warnings.push(`Section [${sec.name}] cannot be read.`); continue; }
    for (const e of sec.entries) {
      let segs: PathSeg[];
      try { segs = [...pre, ...parseLookup(e.key)]; } catch { warnings.push(`Line ${e.line}: cannot read "${e.key}".`); continue; }
      if (def && !e.meta) { setKind(walk(root, segs), e.value.trim()); continue; }
      if (e.meta) {
        const n = walk(root, segs);
        switch (e.meta) {
          case 'FLG': n.flags = Number(unquote(e.value)) || 0; break;
          case 'TYPE': n.typeName = unquote(e.value); break;
          case 'NAME': n.name = unquote(e.value); break;
          case 'CMT': n.comment = unquote(e.value); break;
          case 'LO': n.lowerBounds = parseBounds(e.value).length ? parseBounds(e.value) : [0]; break;
          case 'HI': {
            const hi = parseBounds(e.value);
            if (n.kind !== 'Array') setKind(n, 'Objs');
            n.upperBounds = hi.length ? hi : (n.lowerBounds ?? [0]).map((l) => l - 1);
            break;
          }
          default: warnings.push(`Line ${e.line}: unknown %${e.meta} kept out of the tree.`);
        }
        continue;
      }
      const n = walk(root, segs, inferKind(e.value));
      if (n.kind === 'Container' || n.kind === 'Array') { warnings.push(`Line ${e.line}: "${e.key}" is an object; its value is ignored.`); continue; }
      n.value = scalarFrom(n.kind, e.value, n);
    }
  }
  return roots;
}

// ---- writer ---------------------------------------------------------------------------------------

function lookupOf(prefix: string, p: PropertyObject, index?: number): string {
  if (index !== undefined) return `${prefix}[${index}]`;
  const safe = /^[A-Za-z_][A-Za-z0-9_]*$/.test(p.name) ? p.name : `["${p.name}"]`;
  return prefix ? (safe.startsWith('[') ? `${prefix}${safe}` : `${prefix}.${safe}`) : safe;
}

function scalarOut(p: PropertyObject): string {
  const v = p.value;
  switch (p.kind) {
    case 'Number': return typeof v === 'bigint' ? v.toString() : String(v ?? 0);
    case 'Boolean': return v ? 'True' : 'False';
    case 'Reference': return '';
    default: return quote(String(v ?? ''));
  }
}

/** One root tree -> `[Def, Root]` and `[Root]` sections. */
export function treeToIni(root: PropertyObject): string {
  const defs: string[] = [];
  const vals: string[] = [];
  const visit = (p: PropertyObject, lookup: string, inArray: boolean) => {
    const cls = p.xml?.tag && !(p.xml.tag in KNOWN_CLASSES) && p.kind === 'Container' ? p.xml.tag : classFor(p);
    defs.push(`${lookup} = ${cls}`);
    if (p.typeName) vals.push(`%TYPE: ${lookup} = ${quote(p.typeName)}`);
    if (inArray && p.name) vals.push(`%NAME: ${lookup} = ${quote(p.name)}`);
    if (p.flags) vals.push(`%FLG: ${lookup} = ${p.flags}`);
    if (p.comment !== undefined) vals.push(`%CMT: ${lookup} = ${quote(p.comment)}`);
    if (p.kind === 'Container') (p.fields ?? []).forEach((f) => visit(f, lookupOf(lookup, f), false));
    else if (p.kind === 'Array') {
      const els = p.elements ?? [];
      if (!els.length) vals.push(`%HI: ${lookup} = []`);
      els.forEach((e, i) => visit(e, lookupOf(lookup, e, i), true));
    } else vals.push(`${lookup} = ${scalarOut(p)}`);
  };
  // An array root (UserList in Users.ini) writes its elements as [0], [1]... under [Root].
  if (root.kind === 'Array') (root.elements ?? []).forEach((e, i) => visit(e, lookupOf('', e, i), true));
  else for (const f of root.fields ?? []) visit(f, lookupOf('', f), false);
  return [`[Def, ${root.name}]`, ...defs, '', `[${root.name}]`, ...vals, ''].join('\r\n');
}
