// JSON that keeps bigint (Int64/UInt64 values). Used for .tsqa/.tsqd side files, snapshots and test fixtures.
export function toJson(v: unknown, space?: number): string {
  return JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? { $bigint: x.toString() } : x), space);
}
export function fromJson<T>(text: string): T {
  return JSON.parse(text, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) && typeof x.$bigint === 'string' && Object.keys(x).length === 1 ? BigInt(x.$bigint) : x)) as T;
}
