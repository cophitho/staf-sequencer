// Length-prefixed JSON over stdio for the Node-based adapter hosts (native-host, labflow-host).
// Frame: 4-byte little-endian length, then UTF-8 JSON. Same protocol as src/adapters/host-client.ts.
// stdout belongs to the protocol: console.log in a host or a module it loads is sent to stderr.
const out = process.stdout;
console.log = (...a) => process.stderr.write(a.map(String).join(' ') + '\n');
console.info = console.log;

export function send(msg) {
  const body = Buffer.from(JSON.stringify(msg), 'utf8');
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length, 0);
  out.write(Buffer.concat([head, body]));
}

/** Serves requests: `handle(method, params, id)` returns the result or throws. Requests run one at a time. */
export function serve(handle) {
  let buf = Buffer.alloc(0);
  let chain = Promise.resolve();
  process.stdin.on('data', (chunk) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    while (buf.length >= 4) {
      const len = buf.readUInt32LE(0);
      if (buf.length < 4 + len) break;
      const msg = JSON.parse(buf.subarray(4, 4 + len).toString('utf8'));
      buf = buf.subarray(4 + len);
      if (msg.method === 'ping') { send({ id: msg.id, result: { pong: true, pid: process.pid } }); continue; }
      chain = chain.then(async () => {
        try {
          send({ id: msg.id, result: (await handle(msg.method, msg.params ?? {}, msg.id)) ?? null });
        } catch (e) {
          const err = e instanceof Error ? e : new Error(String(e));
          send({ id: msg.id, error: { message: err.message, traceback: err.stack ?? '', code: typeof err.code === 'number' ? err.code : -17000 } });
        }
      });
    }
  });
  process.stdin.on('end', () => process.exit(0));
}

const MAX_SAFE = 2 ** 53;

/** Wire value -> JS (tags from src/adapters/wire.ts). `lookup` resolves {$ref} handles. */
export function fromWire(w, lookup) {
  if (w === null || w === undefined || typeof w !== 'object') return w;
  if (Array.isArray(w)) return w.map((x) => fromWire(x, lookup));
  if ('$i64' in w || '$u64' in w) return BigInt(w.$i64 ?? w.$u64);
  if ('$f' in w) return w.$f === 'NaN' ? NaN : w.$f === 'Infinity' ? Infinity : -Infinity;
  if ('$ref' in w) return lookup ? lookup(w.$ref) : w.$ref;
  if ('$b64' in w) return Buffer.from(w.$b64, 'base64');
  if ('$tuple' in w) return w.$tuple.map((x) => fromWire(x, lookup));
  const fields = '$c' in w ? w.$c : w;
  return Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, fromWire(v, lookup)]));
}

/** JS -> wire value. `store` turns anything without a TestStand equivalent into a handle id. */
export function toWire(v, store) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'bigint') return v >= -BigInt(MAX_SAFE) && v <= BigInt(MAX_SAFE) ? Number(v) : { $i64: v.toString() };
  if (typeof v === 'number') return Number.isFinite(v) ? v : { $f: Number.isNaN(v) ? 'NaN' : v > 0 ? 'Infinity' : '-Infinity' };
  if (typeof v === 'string' || typeof v === 'boolean') return v;
  if (Buffer.isBuffer(v)) return { $b64: v.toString('base64') };
  if (ArrayBuffer.isView(v)) return Array.from(v, (x) => toWire(x, store));
  if (Array.isArray(v)) return v.map((x) => toWire(x, store));
  if (Object.getPrototypeOf(v) === Object.prototype) return { $c: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toWire(x, store)])) };
  return store ? { $ref: store(v) } : null;
}
