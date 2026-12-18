// C prototypes for the C/C++ DLL and LabWindows/CVI adapters (Task 35): a type model the native host turns into
// koffi types, a parser for type strings ("const char *", "double[]", "Point *", "char[64]"), and a parser for the
// subset of C headers DLL vendors ship: typedefs, structs (with #pragma pack), enums, #define constants and
// function prototypes with calling conventions.

export type PrimName =
  | 'int8' | 'uint8' | 'int16' | 'uint16' | 'int32' | 'uint32' | 'int64' | 'uint64'
  | 'float' | 'double' | 'bool' | 'char' | 'intptr' | 'uintptr' | 'size_t' | 'long' | 'ulong';

export type CType =
  | { k: 'prim'; t: PrimName }
  | { k: 'void' }
  /** const char * (in) or a returned C string; wide = UTF-16 (wchar_t on Windows). */
  | { k: 'string'; wide?: boolean }
  | { k: 'struct'; name: string; fields: { name: string; type: CType }[]; pack?: number }
  /** A fixed-size array (struct members such as char name[16], or T x[8] parameters). */
  | { k: 'array'; of: CType; len: number }
  | { k: 'ptr'; to: CType; isConst?: boolean };

export type CallingConvention = 'cdecl' | 'stdcall' | 'fastcall' | 'thiscall';

export interface CParam { name: string; type: CType }
export interface CFunction { name: string; ret: CType; params: CParam[]; convention: CallingConvention }

export interface CHeader {
  structs: Record<string, Extract<CType, { k: 'struct' }>>;
  typedefs: Record<string, CType>;
  enums: Record<string, { name: string; value: number }[]>;
  defines: Record<string, number>;
  functions: Record<string, CFunction>;
  /** Lines the parser skipped, for the "Problem Reading Function Parameter List" dialog. */
  skipped: string[];
}

const PRIMS: Record<string, PrimName> = {
  'char': 'char', 'signed char': 'int8', 'unsigned char': 'uint8', 'int8_t': 'int8', 'uint8_t': 'uint8',
  'short': 'int16', 'short int': 'int16', 'signed short': 'int16', 'unsigned short': 'uint16', 'unsigned short int': 'uint16',
  'int16_t': 'int16', 'uint16_t': 'uint16',
  'int': 'int32', 'signed': 'int32', 'signed int': 'int32', 'unsigned': 'uint32', 'unsigned int': 'uint32', 'int32_t': 'int32', 'uint32_t': 'uint32',
  'long': 'long', 'long int': 'long', 'signed long': 'long', 'unsigned long': 'ulong', 'unsigned long int': 'ulong',
  'long long': 'int64', 'long long int': 'int64', 'signed long long': 'int64', 'unsigned long long': 'uint64', 'unsigned long long int': 'uint64',
  'int64_t': 'int64', 'uint64_t': 'uint64', '__int64': 'int64', 'unsigned __int64': 'uint64',
  'float': 'float', 'double': 'double', 'long double': 'double',
  'bool': 'bool', '_Bool': 'bool',
  'intptr_t': 'intptr', 'uintptr_t': 'uintptr', 'size_t': 'size_t', 'ssize_t': 'intptr', 'ptrdiff_t': 'intptr',
  // Windows and CVI/VISA names.
  'BOOL': 'int32', 'BYTE': 'uint8', 'WORD': 'uint16', 'DWORD': 'uint32', 'INT': 'int32', 'UINT': 'uint32', 'LONG': 'int32', 'ULONG': 'uint32',
  'SHORT': 'int16', 'USHORT': 'uint16', 'INT64': 'int64', 'UINT64': 'uint64', 'LONGLONG': 'int64', 'ULONGLONG': 'uint64',
  'FLOAT': 'float', 'DOUBLE': 'double', 'CHAR': 'char', 'UCHAR': 'uint8', 'INT_PTR': 'intptr', 'UINT_PTR': 'uintptr',
  'LONG_PTR': 'intptr', 'ULONG_PTR': 'uintptr', 'SIZE_T': 'size_t',
  'ViStatus': 'int32', 'ViInt32': 'int32', 'ViUInt32': 'uint32', 'ViInt16': 'int16', 'ViUInt16': 'uint16', 'ViInt8': 'int8', 'ViUInt8': 'uint8',
  'ViInt64': 'int64', 'ViUInt64': 'uint64', 'ViReal32': 'float', 'ViReal64': 'double', 'ViBoolean': 'uint16', 'ViSession': 'uint32',
  'ViAttr': 'uint32', 'ViChar': 'char', 'ViByte': 'uint8',
};

const STRING_TYPES: Record<string, CType> = {
  LPCSTR: { k: 'string' }, LPSTR: { k: 'ptr', to: { k: 'prim', t: 'char' } }, LPCWSTR: { k: 'string', wide: true },
  ViConstString: { k: 'string' }, ViString: { k: 'ptr', to: { k: 'prim', t: 'char' } }, ViRsrc: { k: 'string' },
};

const CONVENTIONS: Record<string, CallingConvention> = {
  __cdecl: 'cdecl', _cdecl: 'cdecl', cdecl: 'cdecl', CVICALLBACK: 'cdecl', CVIFUNC: 'stdcall', CDECL: 'cdecl',
  __stdcall: 'stdcall', _stdcall: 'stdcall', WINAPI: 'stdcall', APIENTRY: 'stdcall', CALLBACK: 'stdcall', _VI_FUNC: 'stdcall', PASCAL: 'stdcall',
  __fastcall: 'fastcall', __thiscall: 'thiscall',
};

/** Words that decorate declarations without changing the type. */
const NOISE = /\b(extern|static|inline|__inline|__declspec\s*\([^)]*\)|__attribute__\s*\(\([^)]*\)\)|volatile|register|struct|enum|union|DLLEXPORT|DLLIMPORT|EXPORT|__export|_VI_FAR|FAR|NEAR)\b/g;

export class CParseError extends Error {}

/** Parses a type string. `known` supplies structs and typedefs (from a header or the step's struct list). */
export function parseCType(src: string, known: Partial<Pick<CHeader, 'structs' | 'typedefs' | 'defines'>> = {}): CType {
  let s = src.replace(/\s+/g, ' ').trim();
  // Trailing array dimensions: "char[64]", "double []", "int[N]".
  const dims: number[] = [];
  let m: RegExpExecArray | null;
  while ((m = /\[\s*([A-Za-z0-9_]*)\s*\]\s*$/.exec(s))) {
    const t = m[1];
    dims.unshift(t === '' ? 0 : /^\d+$/.test(t) ? Number(t) : known.defines?.[t] ?? NaN);
    if (Number.isNaN(dims[0])) throw new CParseError(`Unknown array size "${t}" in "${src}".`);
    s = s.slice(0, m.index).trim();
  }
  let stars = 0;
  while (s.endsWith('*')) { stars++; s = s.slice(0, -1).trim(); }
  s = s.replace(/\*\s*const\b/g, '*');
  const parts = s.replace(NOISE, ' ').replace(/\s+/g, ' ').trim();
  const isConst = /\bconst\b/.test(parts);
  let base = parts.replace(/\bconst\b/g, '').replace(/\s+/g, ' ').trim();
  // Pointers inside the base text ("char *const") were removed above; count leftovers.
  while (base.endsWith('*')) { stars++; base = base.slice(0, -1).trim(); }

  let t: CType = resolveBase(base, known, src);
  if (t.k === 'prim' && t.t === 'char' && stars >= 1 && isConst && dims.length === 0) { t = { k: 'string' }; stars--; }
  else if (base === 'wchar_t' && stars >= 1 && isConst) { t = { k: 'string', wide: true }; stars--; }
  for (let i = 0; i < stars; i++) t = { k: 'ptr', to: t, ...(isConst && i === 0 ? { isConst: true } : {}) };
  for (let i = dims.length - 1; i >= 0; i--) {
    // "T x[]" as a parameter is a pointer; a sized dimension is a fixed array.
    t = dims[i] === 0 ? { k: 'ptr', to: t, ...(isConst ? { isConst: true } : {}) } : { k: 'array', of: t, len: dims[i] };
  }
  return t;
}

function resolveBase(base: string, known: Partial<Pick<CHeader, 'structs' | 'typedefs'>>, src: string): CType {
  if (base === 'void') return { k: 'void' };
  if (base === 'wchar_t' || base === 'WCHAR') return { k: 'prim', t: 'uint16' };
  if (PRIMS[base]) return { k: 'prim', t: PRIMS[base] };
  if (STRING_TYPES[base]) return STRING_TYPES[base];
  if (base === 'LPVOID' || base === 'HANDLE' || base === 'HMODULE' || base === 'PVOID') return { k: 'ptr', to: { k: 'void' } };
  if (known.typedefs?.[base]) return known.typedefs[base];
  if (known.structs?.[base]) return known.structs[base];
  throw new CParseError(`Unknown type "${base}" in "${src}".`);
}

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, '');
}

/** Splits "type name" (or "type *name", "type name[8]") into type text and name. */
function splitDecl(decl: string): { typeText: string; name: string } {
  const d = decl.trim();
  const m = /^(.*?)([A-Za-z_]\w*)\s*((?:\[[^\]]*\]\s*)*)$/.exec(d);
  if (!m || !m[1].trim()) return { typeText: d, name: '' };
  return { typeText: `${m[1].trim()}${m[3] ? ` ${m[3].trim()}` : ''}`, name: m[2] };
}

/** "double x, *y, z[3]" -> one declaration per name, sharing the base type. */
function fieldDecls(decl: string): { typeText: string; name: string }[] {
  const pieces = decl.split(',').map((p) => p.trim());
  const first = splitDecl(pieces[0]);
  if (pieces.length === 1) return [first];
  const base = first.typeText.replace(/\[[^\]]*\]/g, '').replace(/\*/g, '').trim();
  return [first, ...pieces.slice(1).map((p) => {
    const m = /^(\**)\s*(\w+)\s*((?:\[[^\]]*\]\s*)*)$/.exec(p);
    if (!m) throw new CParseError(`Cannot read the declaration "${p}".`);
    return { typeText: `${base}${m[1] ? ` ${m[1]}` : ''}${m[3] ? ` ${m[3].trim()}` : ''}`, name: m[2] };
  })];
}

/** Parses a header. Unknown constructs are skipped and listed, never guessed. */
export function parseHeader(text: string): CHeader {
  const h: CHeader = { structs: {}, typedefs: {}, enums: {}, defines: {}, functions: {}, skipped: [] };
  const src = stripComments(text);
  // Track #pragma pack by position so each struct knows its packing.
  const packAt: { pos: number; pack: number | undefined }[] = [];
  const stack: (number | undefined)[] = [];
  let current: number | undefined;
  for (const m of src.matchAll(/^[ \t]*#[ \t]*(\w+)([^\n]*)$/gm)) {
    const [, directive, rest] = m;
    if (directive === 'define') {
      const d = /^\s+([A-Za-z_]\w*)\s+\(?\s*(-?(?:0x[0-9a-fA-F]+|\d+))[uUlL]*\s*\)?\s*$/.exec(rest);
      if (d) h.defines[d[1]] = Number(d[2]);
    } else if (directive === 'pragma') {
      const p = /pack\s*\(\s*(push)?\s*,?\s*(\d+)?\s*\)|pack\s*\(\s*(pop)\s*\)/.exec(rest);
      if (p) {
        if (p[3]) current = stack.pop();
        else { if (p[1]) stack.push(current); current = p[2] ? Number(p[2]) : undefined; }
        packAt.push({ pos: m.index ?? 0, pack: current });
      }
    }
  }
  const packFor = (pos: number): number | undefined => {
    let p: number | undefined;
    for (const e of packAt) if (e.pos <= pos) p = e.pack;
    return p;
  };
  // Blank out directives and extern "C" with spaces of the same length, so positions still match #pragma pack.
  const blank = (m: string): string => ' '.repeat(m.length);
  const body = src.replace(/^[ \t]*#[^\n]*$/gm, blank).replace(/extern\s+"C"\s*\{/g, blank);
  const known = { structs: h.structs, typedefs: h.typedefs, defines: h.defines };

  // Statements end at ';' at brace depth 0. Each one is a typedef, a struct, an enum or a prototype.
  let depth = 0;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth < 0) { depth = 0; start = i + 1; } }
    else if (c === ';' && depth === 0) {
      const raw = body.slice(start, i);
      statement(raw.trim(), start + raw.length - raw.trimStart().length);
      start = i + 1;
    }
  }

  function statement(st: string, pos: number): void {
    if (!st) return;
    const flat = st.replace(/\s+/g, ' ');
    try {
      // typedef struct [Tag] { ... } Name [, *PName];   or   struct Tag { ... };
      const sm = /^(typedef\s+)?struct\s*(\w+)?\s*\{([\s\S]*)\}\s*([\w\s,*]*)$/.exec(st);
      if (sm) {
        const name = (sm[4] ?? '').split(',')[0].trim() || sm[2] || '';
        const fields = sm[3].split(';').map((f) => f.trim()).filter(Boolean).flatMap((f) => fieldDecls(f.replace(/\s+/g, ' '))
          .map(({ typeText, name: fname }) => ({ name: fname, type: parseCType(typeText, known) })));
        const def: Extract<CType, { k: 'struct' }> = { k: 'struct', name, fields, ...(packFor(pos) ? { pack: packFor(pos) } : {}) };
        if (sm[2]) h.structs[sm[2]] = def;
        if (name) h.structs[name] = def;
        for (const alias of (sm[4] ?? '').split(',').slice(1).map((a) => a.trim())) {
          if (alias.startsWith('*')) h.typedefs[alias.slice(1).trim()] = { k: 'ptr', to: def };
        }
        return;
      }
      const em = /^(typedef\s+)?enum\s*(\w+)?\s*\{([\s\S]*)\}\s*(\w*)$/.exec(st);
      if (em) {
        let next = 0;
        const values = em[3].split(',').map((v) => v.trim()).filter(Boolean).map((v) => {
          const [n, expr] = v.split('=').map((x) => x.trim());
          if (expr !== undefined) next = /^-?(0x[0-9a-f]+|\d+)$/i.test(expr) ? Number(expr) : h.defines[expr] ?? next;
          return { name: n, value: next++ };
        });
        const name = em[4] || em[2] || '';
        if (name) { h.enums[name] = values; h.typedefs[name] = { k: 'prim', t: 'int32' }; }
        for (const v of values) h.defines[v.name] = v.value;
        return;
      }
      if (/^typedef\b/.test(flat)) {
        // typedef struct Tag Name;  typedef int ViStatus;  typedef double (*Fn)(...) is skipped.
        if (flat.includes('(')) { h.skipped.push(flat); return; }
        const { typeText, name } = splitDecl(flat.replace(/^typedef\s+/, ''));
        const tt = typeText.replace(/^struct\s+/, '');
        if (/^\w+$/.test(tt) && h.structs[tt]) h.structs[name] = h.structs[tt];
        else h.typedefs[name] = parseCType(typeText, known);
        return;
      }
      const fm = /^([\s\S]*?)\(\s*([\s\S]*)\)\s*$/.exec(flat.replace(NOISE, ' ').replace(/\s+/g, ' ').trim());
      if (fm && !/[{}=]/.test(flat)) {
        let head = fm[1].trim();
        let convention: CallingConvention = 'cdecl';
        for (const [kw, conv] of Object.entries(CONVENTIONS)) {
          const re = new RegExp(`\\b${kw}\\b`);
          if (re.test(head)) { convention = conv; head = head.replace(re, ' '); }
        }
        const { typeText, name } = splitDecl(head.replace(/\s+/g, ' '));
        const params = fm[2].trim() === '' || fm[2].trim() === 'void' ? [] : fm[2].split(',').map((p, i) => {
          if (p.trim() === '...') throw new CParseError(`${name}: variadic functions are not supported.`);
          const sp = splitDecl(p.trim());
          // An unnamed parameter ("double", "int *") keeps its whole text as the type.
          const unnamed = !sp.name || /^(const|unsigned|signed|struct|enum)$/.test(sp.typeText.trim()) || isTypeName(sp.name, known);
          return unnamed ? { name: `arg${i + 1}`, type: parseCType(p.trim(), known) } : { name: sp.name, type: parseCType(sp.typeText, known) };
        });
        h.functions[name] = { name, ret: parseCType(typeText, known), params, convention };
        return;
      }
      h.skipped.push(flat);
    } catch (e) {
      h.skipped.push(`${flat}  (${(e as Error).message})`);
    }
  }
  return h;
}

function isTypeName(word: string, known: Partial<Pick<CHeader, 'structs' | 'typedefs'>>): boolean {
  return word in PRIMS || word in STRING_TYPES || word === 'void' || !!known.structs?.[word] || !!known.typedefs?.[word];
}

/** Renders a type back to C, for the Module tab and error messages. */
export function cTypeName(t: CType): string {
  switch (t.k) {
    case 'void': return 'void';
    case 'prim': return t.t;
    case 'string': return t.wide ? 'const wchar_t *' : 'const char *';
    case 'struct': return t.name || 'struct';
    case 'array': return `${cTypeName(t.of)}[${t.len}]`;
    case 'ptr': return `${t.isConst ? 'const ' : ''}${cTypeName(t.to)} *`;
  }
}

// ---- Windows DLL bitness (plan Task 32: native-host has x64 and x86 builds on Windows) ------------------

export type PeMachine = 'x86' | 'x64' | 'arm64' | 'other';

export interface PeImageInfo {
  machine: PeMachine;
  isManaged: boolean;
  corFlags: number;
  bitness: 'x86' | 'x64' | 'arm64' | 'anycpu' | 'other';
}

/** Reads the machine type of a PE file (a Windows DLL); null when the bytes are not a PE image. */
export function peMachine(bytes: Uint8Array): PeMachine | null {
  if (bytes.length < 0x40 || bytes[0] !== 0x4d || bytes[1] !== 0x5a) return null;   // "MZ"
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const pe = dv.getUint32(0x3c, true);
  if (pe + 6 > bytes.length || dv.getUint32(pe, true) !== 0x00004550) return null;   // "PE\0\0"
  const m = dv.getUint16(pe + 4, true);
  return m === 0x014c ? 'x86' : m === 0x8664 ? 'x64' : m === 0xaa64 ? 'arm64' : 'other';
}

function rvaToOffset(dv: DataView, byteLen: number, numSections: number, optStart: number, sizeOfOptionalHeader: number, rva: number): number | null {
  const secTable = optStart + sizeOfOptionalHeader;
  for (let i = 0; i < numSections; i++) {
    const s = secTable + i * 40;
    if (s + 40 > byteLen) break;
    const virtSize = dv.getUint32(s + 8, true);
    const virtAddr = dv.getUint32(s + 12, true);
    const rawSize = dv.getUint32(s + 16, true);
    const rawPtr = dv.getUint32(s + 20, true);
    const span = Math.max(virtSize, rawSize);
    if (rva >= virtAddr && rva < virtAddr + span) {
      const off = rawPtr + (rva - virtAddr);
      return off < byteLen ? off : null;
    }
  }
  return null;
}

/** Reads PE machine type and CLR COR20 flags to distinguish native x86/x64 and managed AnyCPU / 32BITREQUIRED / x64 images. */
export function peImageInfo(bytes: Uint8Array): PeImageInfo | null {
  const machine = peMachine(bytes);
  if (!machine) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const pe = dv.getUint32(0x3c, true);
  if (pe + 26 > bytes.length) return { machine, isManaged: false, corFlags: 0, bitness: machine };

  const numSections = dv.getUint16(pe + 6, true);
  const sizeOfOptionalHeader = dv.getUint16(pe + 20, true);
  const optStart = pe + 24;
  if (optStart + 2 > bytes.length) return { machine, isManaged: false, corFlags: 0, bitness: machine };

  const magic = dv.getUint16(optStart, true);
  let numRvaOffset: number;
  let dataDirOffset: number;
  if (magic === 0x010b) {        // PE32
    numRvaOffset = optStart + 92;
    dataDirOffset = optStart + 96 + 14 * 8;
  } else if (magic === 0x020b) { // PE32+
    numRvaOffset = optStart + 108;
    dataDirOffset = optStart + 112 + 14 * 8;
  } else {
    return { machine, isManaged: false, corFlags: 0, bitness: machine };
  }

  if (numRvaOffset + 4 > bytes.length || dataDirOffset + 8 > bytes.length) {
    return { machine, isManaged: false, corFlags: 0, bitness: machine };
  }
  const numRvaAndSizes = dv.getUint32(numRvaOffset, true);
  if (numRvaAndSizes <= 14) {
    return { machine, isManaged: false, corFlags: 0, bitness: machine };
  }
  const clrRva = dv.getUint32(dataDirOffset, true);
  const clrSize = dv.getUint32(dataDirOffset + 4, true);
  if (clrRva === 0 || clrSize === 0) {
    return { machine, isManaged: false, corFlags: 0, bitness: machine };
  }

  // Translate CLR header RVA -> file offset using the PE section table.
  let corFlags = 0;
  const clrOffset = rvaToOffset(dv, bytes.length, numSections, optStart, sizeOfOptionalHeader, clrRva);
  if (clrOffset !== null && clrOffset + 20 <= bytes.length) {
    corFlags = dv.getUint32(clrOffset + 16, true);
  }

  const ILONLY = 0x00000001;
  const REQ32 = 0x00000002;
  let bitness: PeImageInfo['bitness'];
  if (machine === 'x64') bitness = 'x64';
  else if (machine === 'arm64') bitness = 'arm64';
  else if (machine === 'x86') {
    bitness = (corFlags & REQ32) !== 0 || (corFlags & ILONLY) === 0 ? 'x86' : 'anycpu';
  } else {
    bitness = 'other';
  }
  return { machine, isManaged: true, corFlags, bitness };
}

/** Reads named exports from a Windows PE DLL export directory. Returns [] if non-PE or no named exports. */
export function peExports(bytes: Uint8Array): string[] {
  if (!peMachine(bytes)) return [];
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const pe = dv.getUint32(0x3c, true);
  if (pe + 26 > bytes.length) return [];

  const numSections = dv.getUint16(pe + 6, true);
  const sizeOfOptionalHeader = dv.getUint16(pe + 20, true);
  const optStart = pe + 24;
  if (optStart + 2 > bytes.length) return [];

  const magic = dv.getUint16(optStart, true);
  let numRvaOffset: number;
  let expDirOffset: number;
  if (magic === 0x010b) {        // PE32
    numRvaOffset = optStart + 92;
    expDirOffset = optStart + 96;
  } else if (magic === 0x020b) { // PE32+
    numRvaOffset = optStart + 108;
    expDirOffset = optStart + 112;
  } else {
    return [];
  }

  if (numRvaOffset + 4 > bytes.length || expDirOffset + 8 > bytes.length) return [];
  if (dv.getUint32(numRvaOffset, true) < 1) return [];

  const expRva = dv.getUint32(expDirOffset, true);
  const expSize = dv.getUint32(expDirOffset + 4, true);
  if (expRva === 0 || expSize === 0) return [];

  const expOff = rvaToOffset(dv, bytes.length, numSections, optStart, sizeOfOptionalHeader, expRva);
  if (expOff === null || expOff + 36 > bytes.length) return [];

  const numberOfNames = Math.min(dv.getUint32(expOff + 24, true), 4096);
  const addrOfNamesRva = dv.getUint32(expOff + 32, true);
  const namesOff = rvaToOffset(dv, bytes.length, numSections, optStart, sizeOfOptionalHeader, addrOfNamesRva);
  if (namesOff === null) return [];

  const seen = new Set<string>();
  const out: string[] = [];
  for (let i = 0; i < numberOfNames; i++) {
    const entryOff = namesOff + i * 4;
    if (entryOff + 4 > bytes.length) break;
    const nameRva = dv.getUint32(entryOff, true);
    const nameOff = rvaToOffset(dv, bytes.length, numSections, optStart, sizeOfOptionalHeader, nameRva);
    if (nameOff === null) continue;
    let end = nameOff;
    const limit = Math.min(bytes.length, nameOff + 256);
    while (end < limit && bytes[end] !== 0) end++;
    if (end <= nameOff) continue;
    const name = Buffer.from(bytes.buffer, bytes.byteOffset + nameOff, end - nameOff).toString('ascii');
    if (name && !seen.has(name)) {
      seen.add(name);
      out.push(name);
    }
  }
  return out;
}

/** Mach-O or ELF: a library this macOS or Linux machine can load. */
export function isUnixLibrary(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  const magic = (bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3];
  const elf = bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46;
  const macho = [0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xbebafeca].includes(magic >>> 0);
  return elf || macho;
}
