// Ported from TestFlow ni-addon/host/src/meter.js (feat/teststand-panel).
/**
 * The user's monthly AI meter, as the AI gateway enforces it (POST <gateway>/v1/meter, agent ni). It is the same
 * allowance the TestFlow web app and TestFlow Desktop spend; STAF Sequencer only shows it.
 */
import type { FetchLike } from './auth';

export interface Meter {
  state: string;
  percent: number;
  month?: string;
}

export async function readMeter({ gatewayUrl, idToken, fetchImpl = (url, init) => fetch(url, init) }: { gatewayUrl: string; idToken: string; fetchImpl?: FetchLike }): Promise<Meter> {
  try {
    const res = await fetchImpl(`${gatewayUrl}/v1/meter`, {
      method: 'POST',
      headers: { authorization: `Bearer ${idToken}`, 'x-testflow-agent': 'ni', 'content-type': 'application/json' },
      body: '{}',
    });
    if (!res.ok) return { state: 'unknown', percent: 0 };
    const j = (await res.json()) as { state?: unknown; percent?: unknown; month?: string };
    const percent = typeof j.percent === 'number' && Number.isFinite(j.percent) ? Math.max(0, Math.min(100, j.percent)) : 0;
    return { state: typeof j.state === 'string' ? j.state : 'unknown', percent, month: j.month };
  } catch {
    return { state: 'unknown', percent: 0 };
  }
}

/** What the pane's meter pill says. */
export function meterLabel(m: Meter | null | undefined): string {
  if (!m || m.state === 'unknown') return 'AI –';
  if (m.state === 'unlimited') return 'AI unlimited';
  return `AI ${m.percent}%`;
}
