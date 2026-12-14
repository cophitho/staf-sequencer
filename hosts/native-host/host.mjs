// Test Sequencer native host (Task 35): C/C++ DLL and LabWindows/CVI code modules through koffi, in a separate Node
// process so a crash in a DLL cannot take the engine down. Prototypes arrive as the CType model of
// src/adapters/c-proto.ts; values use the tagged wire encoding of src/adapters/wire.ts.
// On Windows the x86 build of this host runs under a 32-bit Node for 32-bit DLLs.
//
// Requests: ping, call, unload, info.
import { createRequire } from 'node:module';
import { fromWire, serve, toWire } from '../common/protocol.mjs';

const require = createRequire(process.env.SQ_KOFFI_FROM || import.meta.url);
const koffi = require('koffi');

const PRIM = {
  int8: 'int8_t', uint8: 'uint8_t', int16: 'int16_t', uint16: 'uint16_t', int32: 'int32_t', uint32: 'uint32_t',
  int64: 'int64_t', uint64: 'uint64_t', float: 'float', double: 'double', bool: 'bool', char: 'char',
  intptr: 'intptr_t', uintptr: 'uintptr_t', size_t: 'size_t', long: 'long', ulong: 'unsigned long',
};
const PTR64 = koffi.sizeof('void *') === 8;
const TYPED = {
  int8: Int8Array, uint8: Uint8Array, char: Int8Array, bool: Uint8Array, int16: Int16Array, uint16: Uint16Array,
  int32: Int32Array, uint32: Uint32Array, int64: BigInt64Array, uint64: BigUint64Array, float: Float32Array, double: Float64Array,
  intptr: PTR64 ? BigInt64Array : Int32Array, uintptr: PTR64 ? BigUint64Array : Uint32Array, size_t: PTR64 ? BigUint64Array : Uint32Array,
  long: koffi.sizeof('long') === 8 ? BigInt64Array : Int32Array, ulong: koffi.sizeof('long') === 8 ? BigUint64Array : Uint32Array,
};
const CONV = { cdecl: null, stdcall: '__stdcall', fastcall: '__fastcall', thiscall: '__thiscall' };

const libs = new Map();
const fns = new Map();
const structs = new Map();
const handles = new Map();
let nextHandle = 1;

function store(v) {
  for (const [id, o] of handles) if (o === v) return id;
  const id = `ptr:${nextHandle++}`;
  handles.set(id, v);
  return id;
}
function lookup(id) {
  if (!handles.has(id)) throw new Error(`The object reference ${id} no longer holds a pointer.`);
  return handles.get(id);
}

function ktype(t) {
  switch (t.k) {
    case 'void': return 'void';
    case 'prim': return PRIM[t.t];
    case 'string': return t.wide ? 'const char16_t *' : 'const char *';
    case 'array': return koffi.array(ktype(t.of), t.len, t.of.k === 'prim' && t.of.t === 'char' ? 'String' : 'Array');
    case 'ptr': return t.to.k === 'void' ? 'void *' : koffi.pointer(ktype(t.to));
    case 'struct': {
      const key = JSON.stringify(t);
      let s = structs.get(key);
      if (!s) {
        const def = {};
        for (const f of t.fields) {
          const ft = ktype(f.type);
          // C Struct Passing packing: a member aligns to min(pack, its natural alignment).
          def[f.name] = t.pack && t.pack > 1 ? [Math.min(t.pack, koffi.alignof(ft)), ft] : ft;
        }
        s = t.pack === 1 ? koffi.pack(def) : koffi.struct(def);
        structs.set(key, s);
      }
      return s;
    }
    default: throw new Error(`Unknown C type ${JSON.stringify(t)}`);
  }
}

/** A container (by field name, or by position as TestStand's C Struct Passing maps them) -> a koffi struct value. */
function structValue(t, v) {
  const src = v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  const keys = Object.keys(src);
  const out = {};
  t.fields.forEach((f, i) => {
    let x = f.name in src ? src[f.name] : undefined;
    if (x === undefined) {
      const k = keys.find((key) => key.toLowerCase() === f.name.toLowerCase());
      x = k !== undefined ? src[k] : Array.isArray(v) ? v[i] : src[keys[i]];
    }
    out[f.name] = memberValue(f.type, x);
  });
  return out;
}

function memberValue(t, x) {
  if (t.k === 'struct') return structValue(t, x);
  if (t.k === 'array') {
    if (t.of.k === 'prim' && t.of.t === 'char') return x == null ? '' : String(x);
    const arr = Array.isArray(x) ? x : [];
    return Array.from({ length: t.len }, (_, i) => memberValue(t.of, arr[i]));
  }
  if (t.k === 'prim') return primValue(t.t, x);
  if (t.k === 'ptr') return x == null ? null : x;
  return x;
}

function primValue(p, x) {
  if (x == null) x = 0;
  if (p === 'bool') return Boolean(x);
  const big = ['int64', 'uint64', 'intptr', 'uintptr', 'size_t', 'long', 'ulong'].includes(p);
  if (typeof x === 'boolean') x = x ? 1 : 0;
  if (typeof x === 'string') x = Number(x);
  if (big) return typeof x === 'bigint' ? x : Number.isSafeInteger(x) ? x : BigInt(Math.trunc(x));
  if (typeof x === 'bigint') return Number(x);
  if (p !== 'float' && p !== 'double') return Math.trunc(x);
  return x;
}

/** Result -> wire, with struct fields in declared order. */
function resultWire(t, v) {
  if (v === undefined || t.k === 'void') return null;
  if (t.k === 'struct') return { $c: Object.fromEntries(t.fields.map((f) => [f.name, resultWire(f.type, v?.[f.name])])) };
  if (t.k === 'array') return t.of.k === 'prim' && t.of.t === 'char' ? String(v ?? '') : Array.from(v ?? [], (x) => resultWire(t.of, x));
  if (t.k === 'ptr') return v == null ? null : { $ref: store(v) };
  if (t.k === 'prim' && t.t === 'bool') return Boolean(v);
  return toWire(v, store);
}

function decodeBuffer(buf, wide) {
  if (wide) {
    let end = 0;
    while (end + 1 < buf.length && (buf[end] | buf[end + 1]) !== 0) end += 2;
    return buf.subarray(0, end).toString('utf16le');
  }
  const z = buf.indexOf(0);
  return buf.subarray(0, z < 0 ? buf.length : z).toString('utf8');
}

/** Builds the koffi parameter type and the argument for one C parameter, plus how to read it back. */
function prepareParam(p, dir, value, arrayLen, bufferSize) {
  const t = p.type;
  if (t.k === 'ptr' || (t.k === 'array' && dir !== 'value')) {
    const to = t.k === 'ptr' ? t.to : t.of;
    const isConst = t.k === 'ptr' && t.isConst;
    const writable = !isConst && dir !== 'in';
    if (to.k === 'prim' && (to.t === 'char' || to.t === 'uint16') && !(Array.isArray(value) || typeof value === 'object' && value)) {
      // char * : a string buffer the function fills (TestStand String parameter, C String Buffer).
      const wide = to.t === 'uint16';
      const unit = wide ? 2 : 1;
      const text = typeof value === 'string' ? value : '';
      const size = Math.max(bufferSize ?? 1024, (text.length + 1) * unit) * (bufferSize ? unit : 1);
      const buf = Buffer.alloc(size);
      buf.write(text, wide ? 'utf16le' : 'utf8');
      return { type: wide ? 'char16_t *' : 'char *', arg: buf, read: writable ? () => decodeBuffer(buf, wide) : null };
    }
    if (to.k === 'void') return { type: 'void *', arg: value ?? null, read: null };
    if (to.k === 'ptr') {
      const box = [null];
      return { type: koffi.out(koffi.pointer('void *')), arg: box, read: () => (box[0] == null ? null : { $ref: store(box[0]) }) };
    }
    if (to.k === 'prim') {
      if (Array.isArray(value) || arrayLen != null || t.k === 'array') {
        const TA = TYPED[to.t];
        const n = Array.isArray(value) ? value.length : arrayLen ?? (t.k === 'array' ? t.len : 0);
        const ta = new TA(Math.max(n, arrayLen ?? 0));
        (Array.isArray(value) ? value : []).forEach((x, i) => {
          ta[i] = TA === BigInt64Array || TA === BigUint64Array ? BigInt(primValue('int64', x)) : (to.t === 'bool' ? (x ? 1 : 0) : Number(primValue(to.t, x)));
        });
        return { type: `${PRIM[to.t]} *`, arg: ta, read: writable ? () => Array.from(ta, (x) => (to.t === 'bool' ? x !== 0 : x)) : null };
      }
      const box = [primValue(to.t, value)];
      const type = dir === 'out' && !isConst ? koffi.out(koffi.pointer(ktype(to))) : writable ? koffi.inout(koffi.pointer(ktype(to))) : koffi.pointer(ktype(to));
      return { type, arg: box, read: writable ? () => (to.t === 'bool' ? Boolean(box[0]) : box[0]) : null };
    }
    if (to.k === 'struct') {
      const S = ktype(to);
      if (Array.isArray(value)) return { type: koffi.pointer(S), arg: value.map((x) => structValue(to, x)), read: null };
      if (!writable) return { type: koffi.pointer(S), arg: structValue(to, value), read: null };
      const box = [dir === 'out' ? null : structValue(to, value)];
      return { type: dir === 'out' ? koffi.out(koffi.pointer(S)) : koffi.inout(koffi.pointer(S)), arg: box, read: () => box[0] };
    }
    if (to.k === 'string') return { type: koffi.pointer(ktype(to)), arg: [value ?? null], read: null };
    throw new Error(`Parameter ${p.name}: cannot pass a pointer to ${to.k}.`);
  }
  if (t.k === 'struct') return { type: ktype(t), arg: structValue(t, value), read: null };
  if (t.k === 'string') return { type: ktype(t), arg: value == null ? null : String(value), read: null };
  if (t.k === 'prim') return { type: ktype(t), arg: primValue(t.t, value), read: null };
  throw new Error(`Parameter ${p.name}: unsupported type ${t.k}.`);
}

function library(path) {
  let lib = libs.get(path);
  if (!lib) {
    lib = koffi.load(path);
    libs.set(path, lib);
  }
  return lib;
}

function call(params) {
  const { library: path, fn, args = [], dirs = [], arrayLens = [], bufferSizes = [] } = params;
  const lib = library(path);
  const prepared = fn.params.map((p, i) => prepareParam(p, dirs[i] ?? 'in', fromWire(args[i] ?? null, lookup), arrayLens[i] ?? undefined, bufferSizes[i] ?? undefined));
  const types = prepared.map((x) => x.type);
  // Koffi types depend on the prototype, the directions and the shape of each argument (scalar box, typed array).
  const shapes = prepared.map((x) => (ArrayBuffer.isView(x.arg) ? 'ta' : Array.isArray(x.arg) ? 'box' : 'v')).join(',');
  const key = `${path}|${JSON.stringify(fn)}|${dirs.join(',')}|${shapes}`;
  let f = fns.get(key);
  if (!f) {
    const conv = CONV[fn.convention ?? 'cdecl'];
    const ret = ktype(fn.ret);
    f = conv ? lib.func(conv, fn.name, ret, types) : lib.func(fn.name, ret, types);
    fns.set(key, f);
  }
  const result = f(...prepared.map((x) => x.arg));
  return {
    $result: resultWire(fn.ret, result),
    $args: prepared.map((x, i) => {
      if (!x.read) return null;
      const v = x.read();
      const t = fn.params[i].type;
      const to = t.k === 'ptr' ? t.to : t.k === 'array' ? t.of : t;
      if (v && typeof v === 'object' && '$ref' in v) return v;
      return to.k === 'struct' ? resultWire(to, v) : toWire(v, store);
    }),
  };
}

serve(async (method, params) => {
  switch (method) {
    case 'call': return call(params);
    case 'unload': {
      const lib = libs.get(params.library);
      if (lib) { lib.unload(); libs.delete(params.library); }
      for (const k of [...fns.keys()]) if (k.startsWith(`${params.library}|`)) fns.delete(k);
      return Boolean(lib);
    }
    case 'release':
      for (const h of params.handles ?? []) handles.delete(h);
      return null;
    case 'info':
      return { arch: process.arch, pointerSize: koffi.sizeof('void *'), libraries: [...libs.keys()], version: koffi.version };
    case 'sizeof':
      return koffi.sizeof(ktype(params.type));
    default:
      throw new Error(`Unknown request ${method}.`);
  }
});
