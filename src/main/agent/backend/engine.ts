// What the backend needs from the engine: send a request, hear its events (src/engine/contracts.ts). The engine lane's
// host (src/main/engine-host.ts) is built in parallel; toEngineLike adapts whichever shape it exposes.
import type { EngineEvent, EngineRequest } from '../../../engine/contracts';

export interface EngineLike {
  send(req: EngineRequest): void;
  on(cb: (e: EngineEvent) => void): () => void;
}

type AnyFn = (...a: unknown[]) => unknown;

// One adapter per host object, so the backend sees the same engine on every call and subscribes once.
const adapted = new WeakMap<object, EngineLike>();

/** Adapts an engine host with send|request|post|dispatch and on|onEvent|subscribe|addListener to EngineLike. */
export function toEngineLike(x: unknown): EngineLike | null {
  if (!x || (typeof x !== 'object' && typeof x !== 'function')) return null;
  const known = adapted.get(x as object);
  if (known) return known;
  const e = adapt(x);
  if (e) adapted.set(x as object, e);
  return e;
}

function adapt(x: unknown): EngineLike | null {
  const o = x as Record<string, unknown>;
  const sendName = ['send', 'request', 'post', 'dispatch'].find((k) => typeof o[k] === 'function');
  const onName = ['on', 'onEvent', 'subscribe', 'addListener', 'listen'].find((k) => typeof o[k] === 'function');
  if (!sendName || !onName) return null;
  const send = (o[sendName] as AnyFn).bind(o);
  const on = (o[onName] as AnyFn).bind(o);
  return {
    send: (req) => void send(req),
    on: (cb) => {
      // on('event', cb) (an EventEmitter) or on(cb).
      const off = on.length >= 2 ? on('event', cb) : on(cb);
      if (typeof off === 'function') return off as () => void;
      const removeName = ['off', 'removeListener'].find((k) => typeof o[k] === 'function');
      return () => {
        if (removeName) (o[removeName] as AnyFn).call(o, 'event', cb);
      };
    },
  };
}
