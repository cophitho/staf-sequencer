// Inline SVG graphs for numeric arrays and waveforms (Report Options > Include Arrays > Insert Graph).
// Presentation attributes only (no style attributes), so the markup also renders under the app's CSP.
import { escapeXml, formatNumber } from '../format';

export function lineGraph(series: number[][], opts: { title?: string; x0?: number; dx?: number; width?: number; height?: number } = {}): string {
  const W = opts.width ?? 360, H = opts.height ?? 140, padL = 44, padB = 18, padT = 14, padR = 8;
  const all = series.flat().filter(Number.isFinite);
  if (all.length === 0) return '';
  let lo = Math.min(...all), hi = Math.max(...all);
  if (lo === hi) { lo -= 1; hi += 1; }
  const n = Math.max(...series.map((s) => s.length));
  const x = (i: number) => padL + (n <= 1 ? 0 : (i / (n - 1)) * (W - padL - padR));
  const y = (v: number) => padT + (1 - (v - lo) / (hi - lo)) * (H - padT - padB);
  const lines = series.map((s, k) =>
    `<polyline class="sqr-g-line sqr-g-line${k % 4}" fill="none" stroke="currentColor" stroke-width="1.2" points="${s.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}"/>`);
  const x0 = opts.x0 ?? 0, dx = opts.dx ?? 1;
  const xEnd = x0 + dx * Math.max(0, n - 1);
  return [
    `<svg class="sqr-graph" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img">`,
    opts.title ? `<title>${escapeXml(opts.title)}</title>` : '',
    `<rect class="sqr-g-bg" x="${padL}" y="${padT}" width="${W - padL - padR}" height="${H - padT - padB}" fill="none" stroke="currentColor" stroke-opacity="0.3"/>`,
    `<text class="sqr-g-axis" x="${padL - 4}" y="${padT + 8}" text-anchor="end" font-size="9" fill="currentColor">${escapeXml(formatNumber(hi, '%.4g'))}</text>`,
    `<text class="sqr-g-axis" x="${padL - 4}" y="${H - padB}" text-anchor="end" font-size="9" fill="currentColor">${escapeXml(formatNumber(lo, '%.4g'))}</text>`,
    `<text class="sqr-g-axis" x="${padL}" y="${H - 4}" font-size="9" fill="currentColor">${escapeXml(formatNumber(x0, '%.4g'))}</text>`,
    `<text class="sqr-g-axis" x="${W - padR}" y="${H - 4}" text-anchor="end" font-size="9" fill="currentColor">${escapeXml(formatNumber(xEnd, '%.4g'))}</text>`,
    ...lines,
    '</svg>',
  ].join('');
}

/** A 2D array graphs one line per row. */
export function arrayGraph(values: number[] | number[][], title?: string): string {
  const series = Array.isArray(values[0]) ? (values as number[][]) : [values as number[]];
  return lineGraph(series, { title });
}
