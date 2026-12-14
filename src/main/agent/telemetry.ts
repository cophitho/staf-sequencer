// Ported from TestFlow ni-addon/host/src/telemetry.js (feat/teststand-panel).
/**
 * Usage analytics for the agent: PostHog, the same project as the TestFlow web app, every event with surface "ni"
 * (the gateway agent Test Sequencer shares with the add-on) and product "test-sequencer". Sent with PostHog's batch
 * HTTP API and plain fetch; distinct_id is the Firebase uid, so the events land on the same person as their web
 * sessions. No key = nothing is sent. What is sent: event names, tool names, ok/failed, durations, AI cost; never
 * file paths, sequence contents, prompts or answers.
 */
import type { FetchLike } from './auth';

export const DEFAULT_HOST = 'https://us.i.posthog.com';

export type TrackFn = (event: string, properties?: Record<string, unknown>) => void;

export interface Telemetry {
  track: TrackFn;
  flush(): Promise<boolean>;
  enabled: boolean;
}

interface QueuedEvent {
  event: string;
  distinct_id: string;
  timestamp: string;
  properties: Record<string, unknown>;
}

export function createTelemetry({
  key,
  host,
  appVersion = '0.0.0',
  product,
  distinctId = () => null,
  fetchImpl = (url, init) => globalThis.fetch(url, init),
  log = () => {},
  flushMs = 10_000,
  now = () => new Date(),
}: {
  key?: string | null;
  host?: string | null;
  appVersion?: string;
  /** Extra product tag on every event (Test Sequencer passes "test-sequencer"). */
  product?: string;
  distinctId?: () => string | null;
  fetchImpl?: FetchLike;
  log?: (line: string) => void;
  flushMs?: number;
  now?: () => Date;
} = {}): Telemetry {
  // Fork hardening, defense in depth: even with a key, nothing is sent unless SQ_ALLOW_TELEMETRY=1.
  const apiKey = process.env.SQ_ALLOW_TELEMETRY === '1' ? String(key || '').trim() : '';
  const base = String(host || DEFAULT_HOST).trim().replace(/\/+$/, '');
  let queue: QueuedEvent[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  const anon = `ni-anon-${Math.random().toString(36).slice(2, 10)}`;

  async function flush(): Promise<boolean> {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (!apiKey || !queue.length) return true;
    const batch = queue;
    queue = [];
    try {
      const res = await fetchImpl(`${base}/batch/`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ api_key: apiKey, batch }),
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) log(`posthog refused ${batch.length} events (${res.status})`);
      return res.ok;
    } catch (e) {
      log(`posthog send failed: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    }
  }

  function track(event: string, properties: Record<string, unknown> = {}) {
    if (!apiKey) return;
    queue.push({
      event,
      distinct_id: distinctId() || anon,
      timestamp: now().toISOString(),
      properties: { ...properties, surface: 'ni', app_version: appVersion, ...(product ? { product } : {}), $lib: 'testflow-ni-addon' },
    });
    if (queue.length >= 50) void flush();
    else if (!timer) {
      timer = setTimeout(() => void flush(), flushMs);
      if (typeof timer === 'object' && timer && 'unref' in timer) timer.unref();
    }
  }

  return { track, flush, enabled: !!apiKey };
}
