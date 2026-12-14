// From spec rows to proposed tests, and the limit check (plan A9: limits are never wider than the spec). Each test
// is a Numeric Limit Test whose limits are the cited row's own Min and Max, and whose Requirements cite that row.
// checkTest flags any limit that would pass a value the spec does not allow.
import type { ProposedTest, SpecProposal, SpecRow } from '../../../shared/ipc/agent';

const PREFIX: Record<string, number> = { p: 1e-12, n: 1e-9, u: 1e-6, µ: 1e-6, μ: 1e-6, m: 1e-3, k: 1e3, M: 1e6, G: 1e9 };
const BASES = ['V', 'A', 'W', 'Hz', 'Ω', 'ohm', 'Ohm', 's', 'F', 'H', 'dB', '%', '°C', 'C'];

/** The scale and base unit of "mV", "kHz", "V"; null when the units are unknown. */
export function unitScale(u: string | undefined): { base: string; k: number } | null {
  const s = String(u ?? '').trim();
  if (!s) return { base: '', k: 1 };
  if (BASES.includes(s)) return { base: s, k: 1 };
  const p = PREFIX[s[0]];
  if (p && BASES.includes(s.slice(1))) return { base: s.slice(1), k: p };
  return null;
}

/** A test step name from a parameter: "Output voltage (VOUT)" -> "Measure Output voltage (VOUT)". */
const stepName = (p: string) => `Measure ${p}`.slice(0, 80);
/** A Locals name the measurement goes into: "Output voltage (VOUT)" -> "VOUT", else the words joined. */
export function localName(p: string): string {
  const sym = /\(([A-Za-z][A-Za-z0-9_]*)\)\s*$/.exec(p);
  const raw = sym ? sym[1] : p.replace(/[^A-Za-z0-9]+/g, ' ').trim().split(' ').map((w) => w[0].toUpperCase() + w.slice(1)).join('');
  const id = raw.replace(/^[^A-Za-z_]+/, '');
  return (id || 'Measurement').slice(0, 40);
}

export function proposeTests(rows: SpecRow[]): SpecProposal {
  const tests: ProposedTest[] = [];
  const skipped: { id: string; reason: string }[] = [];
  const names = new Set<string>();
  for (const r of rows) {
    if (r.min === undefined && r.max === undefined) {
      skipped.push({ id: r.id, reason: 'The spec gives no Min or Max, only a typical value: there is no limit to test against.' });
      continue;
    }
    let name = stepName(r.parameter);
    for (let k = 2; names.has(name); k++) name = `${stepName(r.parameter)} (${k})`;
    names.add(name);
    const both = r.min !== undefined && r.max !== undefined;
    const t: ProposedTest = {
      name,
      type: 'NumericLimitTest',
      comp: both ? 'GELE' : r.min !== undefined ? 'GE' : 'LE',
      // One-sided comparisons use Limits.Low only (TestStand's rule), so a Max-only row puts Max in Low.
      low: both ? r.min! : (r.min ?? r.max)!,
      high: both ? r.max! : 0,
      units: r.units ?? '',
      dataSource: `Locals.${localName(r.parameter)}`,
      requirements: [r.id],
      spec: { ...(r.min !== undefined ? { min: r.min } : {}), ...(r.max !== undefined ? { max: r.max } : {}), ...(r.units ? { units: r.units } : {}), source: r.source },
    };
    const wider = checkTest(t, rows);
    if (wider) t.wider = wider;
    tests.push(t);
  }
  return { tests, skipped };
}

/** The bounds a comparison accepts: [lo, hi] with -Infinity/Infinity for an open side; null for LOG or unknown. */
function accepted(comp: string, low: number, high: number): [number, number] | null {
  switch (comp.toUpperCase()) {
    case 'GELE': case 'GELT': case 'GTLE': case 'GTLT': return [low, high];
    case 'GE': case 'GT': return [low, Infinity];
    case 'LE': case 'LT': return [-Infinity, low];
    case 'EQ': return [low, low];
    default: return null;
  }
}

/**
 * Why a test's limits are wider than the spec rows it cites, or null when they are within every cited row.
 * A test that cites no row, cites a row that is not in the spec, or has units that cannot be compared is flagged too:
 * a limit that cannot be checked against the spec is not trusted.
 */
export function checkTest(t: Pick<ProposedTest, 'comp' | 'low' | 'high' | 'units' | 'requirements'>, rows: SpecRow[]): string | null {
  if (!t.requirements.length) return 'It cites no spec row.';
  const range = accepted(t.comp, t.low, t.high);
  if (!range) return `${t.comp} does not limit the value, so it cannot be within the spec.`;
  const problems: string[] = [];
  for (const id of t.requirements) {
    const r = rows.find((x) => x.id === id);
    if (!r) { problems.push(`${id} is not a row of the spec.`); continue; }
    const tu = unitScale(t.units);
    const su = unitScale(r.units);
    if (!tu || !su || (tu.base !== su.base && tu.base !== '' && su.base !== '')) { problems.push(`${id}: units ${t.units || '(none)'} cannot be compared with the spec's ${r.units || '(none)'}.`); continue; }
    const k = tu.k / su.k; // test value in spec units
    const lo = range[0] * k;
    const hi = range[1] * k;
    const eps = 1e-9 * Math.max(1, Math.abs(r.min ?? 0), Math.abs(r.max ?? 0));
    if (r.min !== undefined && lo < r.min - eps) problems.push(`${id}: the low limit ${Number.isFinite(lo) ? +lo.toPrecision(6) : 'none'} is below the spec Min ${r.min}${r.units ? ' ' + r.units : ''}.`);
    if (r.max !== undefined && hi > r.max + eps) problems.push(`${id}: the high limit ${Number.isFinite(hi) ? +hi.toPrecision(6) : 'none'} is above the spec Max ${r.max}${r.units ? ' ' + r.units : ''}.`);
  }
  return problems.length ? problems.join(' ') : null;
}
