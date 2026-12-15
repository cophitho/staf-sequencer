// Reads a TestStand (or STAF Sequencer) report: XML, ATML, HTML or text. A TypeScript port of the TestFlow
// gateway's ReadReportFile / ReadTestStandXml / ReadAtml (_ours/desktop/teststand-gateway/src/WorkOps.cs),
// used by the agent's ts_read_report and the Report view's Open. Fixes over the port source: header fields
// are read from the first <Report> as well as the root, the sequence-level MainSequenceResults wrapper is
// not counted as a step, and String / PassFail values, multiple measurements and Simulated are read too.
import { readFile, stat } from 'node:fs/promises';
import { extname } from 'node:path';
import { limitText } from './format';
import { descendants, elements, firstDesc, firstEl, namespaceOf, parseXml, type XEl } from './xmltree';

export interface ReadStep {
  step: string;
  status?: string;
  qualifier?: string;
  value?: string;
  units?: string;
  limits?: string;
  error?: string;
  type?: string;
  simulated?: boolean;
  measurements?: { name: string; value?: string; limits?: string; status?: string; units?: string }[];
}

export interface ReadReport {
  path: string;
  bytes: number;
  format: string;
  overall?: string;
  uutSerialNumber?: string;
  stationID?: string;
  type?: string;
  title?: string;
  executionTime?: string;
  results?: ReadStep[];
  truncated?: string;
  text?: string;
}

const MAX_BYTES = 50_000_000;
const MAX_RESULTS = 400;
const cap = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max)}…`);

export class ReportReadError extends Error {
  constructor(public code: 'not_found' | 'bad_request', message: string) { super(message); }
}

export async function readReportFile(path: string): Promise<ReadReport> {
  let size: number;
  try { size = (await stat(path)).size; } catch { throw new ReportReadError('not_found', `There is no report at ${path}.`); }
  if (size > MAX_BYTES) throw new ReportReadError('bad_request', `The report is ${Math.floor(size / 1_000_000)} MB: too large to read.`);
  return readReportText(await readFile(path, 'utf8'), path, size);
}

export function readReportText(text: string, path = '', bytes = Buffer.byteLength(text)): ReadReport {
  const r: ReadReport = { path, bytes, format: '' };
  const ext = extname(path).toLowerCase();
  if (ext === '.xml' || text.trimStart().startsWith('<?xml')) {
    let root: XEl;
    try { root = parseXml(text); } catch (e) { throw new ReportReadError('bad_request', `The report is not valid XML: ${(e as Error).message}`); }
    const ns = namespaceOf(root);
    const atml = root.local.startsWith('TestResults') || ns.includes('1671') || ns.includes('1636') || /atml/i.test(ns);
    if (atml) readAtml(root, r); else readTestStandXml(root, r);
    r.format ||= 'XML';
    return r;
  }
  // HTML or text: the visible text.
  let plain = text.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  plain = plain.replace(/<br\s*\/?>|<\/(tr|p|div|h\d|li)>/gi, '\n');
  plain = plain.replace(/<[^>]+>/g, ' ');
  plain = decodeEntities(plain).replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
  r.format = ext === '.html' || ext === '.htm' || /<html/i.test(text) ? 'HTML' : 'text';
  r.text = cap(plain, 20000);
  return r;
}

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (m, e: string) => {
    const k = e.toLowerCase();
    if (k[0] === '#') return String.fromCodePoint(k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10));
    return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' } as Record<string, string>)[k] ?? m;
  });
}

const propChild = (el: XEl | null, name: string) => (el ? el.children.find((x) => x.local === 'Prop' && x.attrs.Name === name) ?? null : null);

/** Value of a dotted Prop path under `p` (e.g. "TS.StepName", "Limits.Low"). */
function field(p: XEl, path: string): string | undefined {
  let cur: XEl | null = p;
  for (const part of path.split('.')) { cur = propChild(cur, part); if (!cur) return undefined; }
  const v = firstEl(cur, 'Value');
  return v ? v.text : undefined;
}

/** TestStand's own XML report: Report > Prop trees; each step result is a Prop of type TEResult. */
function readTestStandXml(root: XEl, r: ReadReport): void {
  r.format = 'TestStand XML';
  const report = root.local === 'Report' ? root : firstEl(root, 'Report');
  const attr = (k: string) => root.attrs[k] ?? report?.attrs[k];
  if (attr('StationID') !== undefined) r.stationID = attr('StationID');
  if (attr('UUTSerialNumber') !== undefined) r.uutSerialNumber = attr('UUTSerialNumber');
  if (attr('Type') !== undefined) r.type = attr('Type');
  if (attr('Title') !== undefined) r.title = attr('Title');
  if (attr('ExecutionTime') !== undefined) r.executionTime = attr('ExecutionTime');
  if (r.uutSerialNumber === undefined && report) {
    const sn = field(report, 'UUT.SerialNumber');
    if (sn !== undefined) r.uutSerialNumber = sn;
  }
  if (r.stationID === undefined && report) {
    const st = field(report, 'StationInfo.StationID');
    if (st !== undefined) r.stationID = st;
  }
  const uutResult = attr('UUTResult');
  const steps: ReadStep[] = [];
  for (const p of descendants(root)) {
    if (p.local !== 'Prop' || p.attrs.Type !== 'TEResult') continue;
    // The sequence-level wrapper (MainSequenceResults) holds the client's results; it is not a step.
    if (p.parent && p.parent.local === 'Report') continue;
    if (steps.length >= MAX_RESULTS) { r.truncated = `more than ${MAX_RESULTS} step results`; break; }
    const s: ReadStep = { step: field(p, 'TS.StepName') ?? p.attrs.Name ?? '', status: field(p, 'Status') };
    const val = field(p, 'Numeric') ?? field(p, 'String') ?? field(p, 'PassFail');
    if (val !== undefined) s.value = val;
    const lo = field(p, 'Limits.Low'), hi = field(p, 'Limits.High'), comp = field(p, 'Comp'), units = field(p, 'Units');
    const lim = limitText(comp, lo, hi, units);
    if (lim) s.limits = lim;
    if (units) s.units = units;
    const err = field(p, 'Error.Msg');
    if (err && field(p, 'Error.Occurred') === 'True') s.error = cap(err, 300);
    const type = field(p, 'TS.StepType');
    if (type !== undefined) s.type = type;
    if (field(p, 'Simulated') === 'True') s.simulated = true;
    const meas = propChild(p, 'Measurement');
    if (meas) {
      s.measurements = elements(meas, 'Value').flatMap((v) => elements(v, 'Prop')).map((m) => ({
        name: m.attrs.Name ?? '',
        value: field(m, 'Data'),
        limits: limitText(field(m, 'Comp'), field(m, 'Limits.Low'), field(m, 'Limits.High'), field(m, 'Units')) ?? undefined,
        status: field(m, 'Status'),
        units: field(m, 'Units'),
      }));
    }
    steps.push(s);
  }
  r.results = steps;
  if (uutResult !== undefined) r.overall = uutResult;
  else {
    const overall = steps.some((n) => n.status === 'Error') ? 'Error' : steps.some((n) => n.status === 'Failed') ? 'Failed' : steps.length > 0 ? 'Passed' : undefined;
    if (overall) r.overall = overall;
  }
}

/** ATML (IEEE 1636.1) Test Results: tr:Test and tr:SessionAction elements with their outcomes. */
function readAtml(root: XEl, r: ReadReport): void {
  r.format = 'ATML';
  const steps: ReadStep[] = [];
  const uut = firstDesc(root, (x) => x.local === 'UUT');
  const serial = uut ? firstDesc(uut, (x) => x.local === 'SerialNumber') : null;
  if (serial) r.uutSerialNumber = serial.text;
  const station = firstDesc(root, (x) => x.local === 'TestStation');
  const stationSerial = station ? firstDesc(station, (x) => x.local === 'SerialNumber') : null;
  if (stationSerial) r.stationID = stationSerial.text;
  const resultSet = firstDesc(root, (x) => x.local === 'ResultSet');
  const overall = resultSet ? elements(resultSet, 'Outcome')[0] : undefined;
  if (overall?.attrs.value !== undefined) r.overall = statusFromOutcome(overall.attrs.value, overall.attrs.qualifier);
  for (const t of descendants(root)) {
    if (t.local !== 'Test' && t.local !== 'SessionAction') continue;
    if (steps.length >= MAX_RESULTS) { r.truncated = `more than ${MAX_RESULTS} results`; break; }
    const s: ReadStep = { step: t.attrs.name ?? t.attrs.ID ?? '' };
    // Tests carry Outcome, session actions ActionOutcome; the qualifier says why (Aborted / Error / Skipped).
    const oc = t.children.find((x) => x.local === 'Outcome' || x.local === 'ActionOutcome');
    if (oc?.attrs.value !== undefined) s.status = statusFromOutcome(oc.attrs.value, oc.attrs.qualifier);
    if (oc?.attrs.qualifier) s.qualifier = oc.attrs.qualifier;
    const datum = firstDesc(t, (x) => x.local === 'Datum' && x.attrs.value !== undefined && !insideLimits(x, t));
    if (datum) {
      s.value = datum.attrs.value;
      const u = datum.attrs.nonStandardUnit ?? datum.attrs.unit;
      if (u !== undefined) s.units = u;
    }
    const lims = firstDesc(t, (x) => x.local === 'Limits' || x.local === 'TestLimits');
    if (lims) {
      const vals = [...descendants(lims)].filter((x) => x.local === 'Datum' && x.attrs.value !== undefined).map((x) => x.attrs.value);
      if (vals.length) s.limits = vals.join(' .. ');
    }
    if (firstDesc(t, (x) => x.local === 'Simulated' && x.text.trim() === 'true')) s.simulated = true;
    const err = firstDesc(t, (x) => x.local === 'Error' && x.parent?.local === 'Extension');
    if (err) s.error = cap(err.text, 300);
    steps.push(s);
  }
  r.results = steps;
}

function insideLimits(x: XEl, stop: XEl): boolean {
  for (let p = x.parent; p && p !== stop; p = p.parent) if (p.local === 'Limits' || p.local === 'TestLimits') return true;
  return false;
}

/** ATML outcome back to a step status: the qualifier carries statuses ATML has no value for. */
function statusFromOutcome(value: string, qualifier?: string): string {
  if (qualifier && ['Error', 'Skipped', 'Terminated'].includes(qualifier)) return qualifier;
  return value;
}
