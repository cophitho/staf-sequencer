// Value and limit formatting shared by every report format. Numbers print exactly as recorded unless the
// Report Options name a numeric format, so a report never shows a value the result list does not hold.
import type { Comparison, Measurement } from '../engine/contracts';

/** Comparison operator symbols, shown as `GTLT(> <)` in reports (as in the 2026 report view). */
export const COMP_SYMBOLS: Record<string, string> = {
  EQ: '==', NE: '!=', GT: '>', GE: '>=', LT: '<', LE: '<=',
  GELE: '>= <=', GELT: '>= <', GTLE: '> <=', GTLT: '> <',
  LTGT: '< >', LEGE: '<= >=', LEGT: '<= >', LTGE: '< >=', LOG: 'LOG',
  IgnoreCase: 'IgnoreCase', CaseSensitive: 'CaseSensitive',
};

export function compLabel(comp?: string): string {
  if (!comp) return '';
  const sym = COMP_SYMBOLS[comp];
  return sym && sym !== comp ? `${comp}(${sym})` : comp;
}

/** Plain-English limit text, ported from the gateway's LimitText (Gateway.cs). */
export function limitText(comp: string | undefined, low: unknown, high: unknown, units?: string): string | null {
  if (low === undefined && high === undefined) return null;
  const c = (comp ?? '').trim().toUpperCase();
  const u = units && units.trim() ? ` ${units.trim()}` : '';
  const L = low === undefined ? '?' : String(low);
  const H = high === undefined ? '?' : String(high);
  let e: string;
  switch (c) {
    case 'EQ': e = `x == ${L}`; break;
    case 'NE': case 'NEQ': e = `x != ${L}`; break;
    case 'GT': e = `x > ${L}`; break;
    case 'GE': e = `x >= ${L}`; break;
    case 'LT': e = `x < ${H === '?' ? L : H}`; break;
    case 'LE': e = `x <= ${H === '?' ? L : H}`; break;
    case 'GTLT': e = `${L} < x < ${H}`; break;
    case 'GELE': e = `${L} <= x <= ${H}`; break;
    case 'GELT': e = `${L} <= x < ${H}`; break;
    case 'GTLE': e = `${L} < x <= ${H}`; break;
    case 'LTGT': e = `x < ${L} or x > ${H}`; break;
    case 'LEGE': e = `x <= ${L} or x >= ${H}`; break;
    case 'LEGT': e = `x <= ${L} or x > ${H}`; break;
    case 'LTGE': e = `x < ${L} or x >= ${H}`; break;
    case 'LOG': return 'no limit (LOG: the value is only recorded)';
    default: return `${c ? `${c} ` : ''}low ${L} high ${H}${u}`;
  }
  return `${e}${u} (${c})`;
}

/**
 * Formats a number. 'auto' (the default) is the shortest text that reads back to the same double,
 * so reports equal the result list exactly. Printf-style formats (%.3f, %g, %e, %d, %x) are supported.
 */
export function formatNumber(n: number, fmt = 'auto'): string {
  if (!Number.isFinite(n)) return Number.isNaN(n) ? 'NaN' : n > 0 ? '+Inf' : '-Inf';
  if (!fmt || fmt === 'auto') return String(n);
  const m = /^%(\$)?([-+ 0#]*)(\d+)?(?:\.(\d+))?([fgeEdxX])$/.exec(fmt.trim());
  if (!m) return String(n);
  const prec = m[4] === undefined ? undefined : Number(m[4]);
  let s: string;
  switch (m[5]) {
    case 'f': s = n.toFixed(prec ?? 6); break;
    case 'e': s = n.toExponential(prec ?? 6); break;
    case 'E': s = n.toExponential(prec ?? 6).toUpperCase(); break;
    case 'd': s = Math.trunc(n).toString(); break;
    case 'x': s = Math.trunc(n).toString(16); break;
    case 'X': s = Math.trunc(n).toString(16).toUpperCase(); break;
    default: { // g: significant digits, trailing zeros trimmed
      const p = prec === 0 ? 1 : prec ?? 6;
      s = String(Number(n.toPrecision(Math.min(Math.max(p, 1), 100))));
    }
  }
  if (m[3]) s = s.padStart(Number(m[3]), m[2].includes('0') ? '0' : ' ');
  return s;
}

export function formatValue(v: unknown, fmt = 'auto'): string {
  if (v === undefined || v === null) return '';
  if (typeof v === 'number') return formatNumber(v, fmt);
  if (typeof v === 'bigint') return v.toString();
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  if (typeof v === 'string') return v;
  try { return JSON.stringify(v); } catch { return String(v); }
}

/** Exact machine text of a value (XML, ATML, DB DATA columns): never rounded. */
export function exactText(v: unknown): string {
  if (v === undefined || v === null) return '';
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  if (typeof v === 'number' || typeof v === 'bigint') return String(v);
  if (typeof v === 'string') return v;
  return JSON.stringify(v);
}

export function measurementLimits(m: Measurement): { low?: string; high?: string } {
  return {
    low: m.low === undefined ? undefined : exactText(m.low),
    high: m.high === undefined ? undefined : exactText(m.high),
  };
}

export const isComparison = (c: unknown): c is Comparison => typeof c === 'string' && c in COMP_SYMBOLS;

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** XML 1.0 text escape; drops characters XML cannot carry (NI "Escaping Special Characters in Reports"). */
export function escapeXml(s: string): string {
  // eslint-disable-next-line no-control-regex
  return escapeHtml(s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ''));
}

export function isoTime(ms: number): string { return new Date(ms).toISOString(); }

/** Local date and time strings, fixed layout (not locale-dependent) so reports are reproducible. */
export function dateParts(ms: number): { date: string; time: string } {
  const d = new Date(ms);
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  return {
    date: `${days[d.getDay()]}, ${months[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`,
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`,
  };
}

export const seconds = (ms: number) => ms / 1000;
