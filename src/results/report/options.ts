// Report Options (NI "Report Options Dialog Box": Contents and Report File Pathname tabs) and the report
// file path rules. Pure: no fs, so the renderer's Report Options dialog shares it.
import { PREDEFINED_FILTERS } from '../filter';

export type ReportFormat = 'html' | 'txt' | 'xml' | 'atml6' | 'atml5' | 'atml2';

export const REPORT_FORMATS: { id: ReportFormat; label: string; ext: string }[] = [
  { id: 'html', label: 'HTML Document', ext: 'html' },
  { id: 'txt', label: 'ASCII Text File', ext: 'txt' },
  { id: 'xml', label: 'XML Document', ext: 'xml' },
  { id: 'atml2', label: 'ATML 2.02 Standards Report Document', ext: 'xml' },
  { id: 'atml5', label: 'ATML 5.00 Standards Report Document', ext: 'xml' },
  { id: 'atml6', label: 'ATML 6.01 Standards Report Document', ext: 'xml' },
];

export type ArrayMode = 'none' | 'table' | 'graph';
export type ArrayFilter = 'all' | 'upToMax' | 'excludeIfLarger' | 'decimate';
export type TimeDateMode = 'none' | 'timeFirst' | 'dateFirst' | 'timeOnly' | 'dateOnly';
export type ReportDirectory = 'clientFile' | 'temp' | 'specific';

export interface ReportOptions {
  // ---- Contents tab ----
  format: ReportFormat;
  /** XML / ATML style sheet stored in the processing instruction. */
  styleSheet: string;
  storeAbsolutePath: boolean;
  generatePdf: boolean;
  /** 'auto' prints values exactly as recorded; else a printf format such as "%.13g". */
  numericFormat: string;
  colors: { passed: string; failed: string; error: string; done: string; skipped: string; terminated: string; header: string };
  includeStepResults: boolean;
  /** 'all' | 'failed' | 'passed' or a custom expression over Result.* */
  resultFilter: string;
  includeLimits: boolean;
  includeAttributes: boolean;
  includeExtensionElements: boolean;
  includeMeasurements: boolean;
  arrays: { mode: ArrayMode; filter: ArrayFilter; maxElements: number };
  includeExecutionTimes: boolean;
  appendIfExists: boolean;
  onTheFly: boolean;
  onlyLatestResults: boolean;
  // ---- Report File Pathname tab ----
  path: {
    fixed: boolean;
    fixedPath: string;
    modelType: 'Sequential' | 'Parallel' | 'Batch';
    useTemporaryFile: boolean;
    directory: ReportDirectory;
    specificDirectory: string;
    /** Report path by expression: macros $(ClientFileName) $(ClientFileDir) $(UUTStatus) $(SerialNumber)
     *  $(BatchSerialNumber) $(TestSocket) $(FileDate) $(FileTime) $(FileExtension) $(ReportDir) $(BaseName). '' = off. */
    expression: string;
    baseName: string;
    batchBaseName: string;
    prefixSequenceFileName: boolean;
    addTimeDate: TimeDateMode;
    forceUnique: boolean;
    useStandardExtension: boolean;
    extension: string;
    newFilePerUut: boolean;
    newFilePerBatch: boolean;
    newFilePerSocket: boolean;
    newBatchFilePerBatch: boolean;
    storeUutInBatchFile: boolean;
  };
}

/** Report colours are data written into report files, not UI colours, so they live here as values. */
export const DEFAULT_REPORT_COLORS: ReportOptions['colors'] = {
  passed: 'green', failed: 'red', error: 'red', done: 'black', skipped: 'darkorange', terminated: 'darkorange', header: 'black',
};

export function defaultReportOptions(): ReportOptions {
  return {
    format: 'html',
    styleSheet: 'horizontal.xsl',
    storeAbsolutePath: false,
    generatePdf: false,
    numericFormat: 'auto',
    colors: { ...DEFAULT_REPORT_COLORS },
    includeStepResults: true,
    resultFilter: 'all',
    includeLimits: true,
    includeAttributes: false,
    includeExtensionElements: true,
    includeMeasurements: true,
    arrays: { mode: 'graph', filter: 'decimate', maxElements: 100 },
    includeExecutionTimes: true,
    appendIfExists: false,
    onTheFly: false,
    onlyLatestResults: false,
    path: {
      fixed: false,
      fixedPath: '',
      modelType: 'Sequential',
      useTemporaryFile: false,
      directory: 'clientFile',
      specificDirectory: '',
      expression: '',
      baseName: 'report',
      batchBaseName: 'batch_report',
      prefixSequenceFileName: true,
      addTimeDate: 'none',
      forceUnique: true,
      useStandardExtension: true,
      extension: 'html',
      newFilePerUut: false,
      newFilePerBatch: false,
      newFilePerSocket: false,
      newBatchFilePerBatch: false,
      storeUutInBatchFile: false,
    },
  };
}

/** Merges stored options over defaults so files written by older versions still load. */
export function normalizeReportOptions(o?: Partial<ReportOptions> | null): ReportOptions {
  const d = defaultReportOptions();
  if (!o) return d;
  return { ...d, ...o, colors: { ...d.colors, ...o.colors }, arrays: { ...d.arrays, ...o.arrays }, path: { ...d.path, ...o.path } };
}

export function filterExpression(o: ReportOptions): string {
  const k = o.resultFilter as keyof typeof PREDEFINED_FILTERS;
  return PREDEFINED_FILTERS[k] ?? o.resultFilter;
}

export const formatExt = (f: ReportFormat) => REPORT_FORMATS.find((x) => x.id === f)?.ext ?? 'html';
export const isAtml = (f: ReportFormat) => f === 'atml2' || f === 'atml5' || f === 'atml6';

/** What the path rules need to know about the run. */
export interface ReportPathContext {
  /** Client sequence file path ('' for unsaved). */
  clientFile: string;
  /** Folder for <Temp>\Reports. */
  tempDir: string;
  serialNumber?: string;
  batchSerialNumber?: string;
  socket?: number;
  uutStatus?: string;
  /** Time used for time/date parts of names. */
  now: number;
  /** For forceUnique: does a file exist (injected so this module stays pure). */
  exists?: (p: string) => boolean;
  /** Path separator of the target platform. */
  sep?: string;
  kind?: 'uut' | 'batch';
}

const pad = (n: number) => String(n).padStart(2, '0');
function timePart(d: Date): string {
  const h = d.getHours() % 12 || 12;
  return `[${h} ${pad(d.getMinutes())} ${pad(d.getSeconds())} ${d.getHours() < 12 ? 'AM' : 'PM'}]`;
}
const datePart = (d: Date) => `[${d.getMonth() + 1} ${d.getDate()} ${String(d.getFullYear()).slice(-2)}]`;

function dirOf(p: string, sep: string): string {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  return i < 0 ? '.' : p.slice(0, i) || sep;
}
function stemOf(p: string): string {
  const b = p.slice(Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1);
  const i = b.lastIndexOf('.');
  return i > 0 ? b.slice(0, i) : b;
}

/** Report file path per the Report File Pathname tab. Deterministic for a given context. */
export function reportFilePath(o: ReportOptions, ctx: ReportPathContext): string {
  const sep = ctx.sep ?? '/';
  const p = o.path;
  const ext = p.useStandardExtension ? formatExt(o.format) : (p.extension || formatExt(o.format)).replace(/^\./, '');
  if (p.fixed && p.fixedPath) return p.fixedPath;
  const d = new Date(ctx.now);
  const reportDir = p.useTemporaryFile || p.directory === 'temp'
    ? `${ctx.tempDir}${sep}Reports`
    : p.directory === 'specific' && p.specificDirectory ? p.specificDirectory
      : ctx.clientFile ? dirOf(ctx.clientFile, sep) : `${ctx.tempDir}${sep}Reports`;
  const client = ctx.clientFile ? stemOf(ctx.clientFile) : 'SequenceFile';
  const isBatch = ctx.kind === 'batch';
  let full: string;
  if (p.expression.trim()) {
    const macros: Record<string, string> = {
      ClientFileName: client, ClientFileDir: ctx.clientFile ? dirOf(ctx.clientFile, sep) : reportDir,
      UUTStatus: ctx.uutStatus ?? '', SerialNumber: ctx.serialNumber ?? '', BatchSerialNumber: ctx.batchSerialNumber ?? '',
      TestSocket: ctx.socket === undefined ? '' : String(ctx.socket),
      FileDate: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
      FileTime: `${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`,
      FileExtension: ext, ReportDir: reportDir, BaseName: isBatch ? p.batchBaseName : p.baseName,
    };
    full = p.expression.replace(/^"|"$/g, '').replace(/\$\((\w+)\)/g, (_m, k: string) => macros[k] ?? '');
    if (!/^([a-zA-Z]:)?[\\/]/.test(full)) full = `${reportDir}${sep}${full}`;
  } else {
    let name = isBatch ? p.batchBaseName : p.baseName;
    if (p.prefixSequenceFileName) name = `${client}_${name}`;
    const batchFile = isBatch || (p.modelType === 'Batch' && p.storeUutInBatchFile);
    if (!batchFile) {
      if (p.newFilePerUut && ctx.serialNumber !== undefined) name += `[${ctx.serialNumber}]`;
      if (p.newFilePerBatch && ctx.batchSerialNumber !== undefined) name += `[${ctx.batchSerialNumber}]`;
      if (p.newFilePerSocket && ctx.socket !== undefined) name += `[${ctx.socket}]`;
    } else if (isBatch && p.newBatchFilePerBatch && ctx.batchSerialNumber !== undefined) name += `[${ctx.batchSerialNumber}]`;
    switch (p.addTimeDate) {
      case 'timeFirst': name += timePart(d) + datePart(d); break;
      case 'dateFirst': name += datePart(d) + timePart(d); break;
      case 'timeOnly': name += timePart(d); break;
      case 'dateOnly': name += datePart(d); break;
      default: break;
    }
    full = `${reportDir}${sep}${name}.${ext}`;
  }
  if (p.forceUnique && !o.appendIfExists && ctx.exists?.(full)) {
    const dot = full.lastIndexOf('.');
    const base = dot > full.lastIndexOf(sep) ? full.slice(0, dot) : full;
    const e = dot > full.lastIndexOf(sep) ? full.slice(dot) : '';
    for (let n = 2; n < 100000; n++) {
      const cand = `${base}_${String(n).padStart(5, '0')}${e}`;
      if (!ctx.exists(cand)) return cand;
    }
  }
  return full;
}

/** One-line summary for the Result Processing table's Options column. */
export function reportOptionsSummary(o: ReportOptions): string {
  const f = REPORT_FORMATS.find((x) => x.id === o.format)?.label ?? o.format;
  return [f, o.generatePdf ? 'PDF' : '', o.onTheFly ? 'On-The-Fly' : ''].filter(Boolean).join(', ');
}
