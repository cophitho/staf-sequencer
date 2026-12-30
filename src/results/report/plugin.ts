// The built-in Report plug-in (Task 49): writes the report file per the Report Options, on the fly when
// asked, with batch reports and the PDF copy. Reads only UutResult / ResultRecord.
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, sep } from 'node:path';
import type { ResultRecord, UutResult } from '../../engine/contracts';
import { registerPluginFactory, type BatchInfo, type PluginContext, type PluginInstance, type ResultPlugin, type UutInfo } from '../plugins';
import { STYLE_SHEETS } from '../xsl/index';
import { generateHtml } from './html';
import { isAtml, normalizeReportOptions, reportFilePath, reportOptionsSummary, type ReportOptions } from './options';
import { writePdf, type PdfWindow } from './pdf';
import { appendReport, renderReport, type Batch } from './render';
import { generateText } from './text';

export interface WrittenReport { path: string; pdfPath?: string; content: string }

/** Writes one report file (plus the PDF and style sheet copies). Used by the plug-in and the offline utility. */
export async function writeReportFile(
  path: string, uuts: UutResult[], o: ReportOptions,
  opts: { batch?: Batch; prefix?: string; headerText?: string; footerText?: string; pdfWindow?: () => PdfWindow | Promise<PdfWindow> } = {},
): Promise<WrittenReport> {
  await mkdir(dirname(path), { recursive: true });
  let href: string | undefined;
  if ((o.format === 'xml' || isAtml(o.format)) && o.styleSheet) {
    const ours = STYLE_SHEETS[basename(o.styleSheet)];
    if (ours && !isAbsolute(o.styleSheet)) {
      const target = join(dirname(path), basename(o.styleSheet));
      if (!existsSync(target)) await writeFile(target, ours);
      href = o.storeAbsolutePath ? target : basename(o.styleSheet);
    } else if (isAbsolute(o.styleSheet) && !o.storeAbsolutePath && existsSync(o.styleSheet)) {
      const target = join(dirname(path), basename(o.styleSheet));
      if (!existsSync(target)) await copyFile(o.styleSheet, target);
      href = basename(o.styleSheet);
    } else href = o.styleSheet;
  }
  let content = renderReport(uuts, o, { styleSheetHref: href, batch: opts.batch, headerText: opts.headerText, footerText: opts.footerText });
  if (opts.prefix) content = appendReport(opts.prefix, content, o.format);
  await writeFile(path, content);
  let pdfPath: string | undefined;
  if (o.generatePdf) {
    pdfPath = path.replace(/\.[^./\\]+$/, '') + '.pdf';
    await writePdf(pdfPath, generateHtml(uuts, o, opts.batch), generateText(uuts, o, opts.batch), opts.pdfWindow);
  }
  return { path, pdfPath, content };
}

interface FileState { path: string; uuts: UutResult[]; prefix: string }

export class ReportPlugin implements ResultPlugin {
  readonly o: ReportOptions;
  private files = new Map<string, FileState>();
  private live = new Map<number, { info: UutInfo; results: ResultRecord[] }>();
  /** The last written report (the Report pane shows the display instance's). */
  last: WrittenReport | null = null;

  constructor(private inst: PluginInstance<Partial<ReportOptions>>, private pdfWindow?: () => PdfWindow | Promise<PdfWindow>) {
    this.o = normalizeReportOptions(inst.options);
  }

  private pathFor(ctx: PluginContext, u: { serialNumber?: string; socket?: number; batchSerialNumber?: string; status?: string }, kind: 'uut' | 'batch' = 'uut'): string {
    return reportFilePath(this.o, {
      clientFile: ctx.clientFile, tempDir: ctx.tempDir, serialNumber: u.serialNumber, socket: u.socket,
      batchSerialNumber: u.batchSerialNumber, uutStatus: u.status, now: ctx.now(), sep, kind,
      exists: (p) => existsSync(p) && !this.files.has(p),
    });
  }

  private async state(path: string): Promise<FileState> {
    let f = this.files.get(path);
    if (!f) {
      const prefix = this.o.appendIfExists && existsSync(path) ? await readFile(path, 'utf8') : '';
      f = { path, uuts: [], prefix };
      this.files.set(path, f);
    }
    return f;
  }

  /** One file per execution unless a per-UUT / socket / batch option splits it. */
  private keyFor(ctx: PluginContext, u: { serialNumber?: string; socket?: number; batchSerialNumber?: string; status?: string }): string {
    const p = this.o.path;
    const split = p.newFilePerUut || p.newFilePerSocket || p.newFilePerBatch || /\$\((SerialNumber|UUTStatus|TestSocket|BatchSerialNumber)\)/.test(p.expression);
    if (!split) {
      const existing = [...this.files.keys()][0];
      if (existing) return existing;
    }
    return this.pathFor(ctx, u);
  }

  private async write(ctx: PluginContext, f: FileState, extra?: UutResult, headerText?: string, footerText?: string): Promise<void> {
    const uuts = extra ? [...f.uuts, extra] : f.uuts;
    this.last = await writeReportFile(f.path, uuts, this.o, { prefix: f.prefix, headerText, footerText, pdfWindow: extra ? undefined : this.pdfWindow });
    if (!extra) ctx.emit({ t: 'report', instanceId: this.inst.id, executionId: ctx.executionId, path: f.path, format: this.o.format, pdfPath: this.last.pdfPath });
  }

  uutStart(_ctx: PluginContext, info: UutInfo): void {
    if (this.o.onTheFly) this.live.set(info.socket ?? 0, { info, results: [] });
  }

  async onTheFly(ctx: PluginContext, records: ResultRecord[], socket?: number): Promise<void> {
    if (!this.o.onTheFly) return;
    let l = this.live.get(socket ?? 0);
    if (!l) { l = { info: { serialNumber: '', socket, startedAt: records[0]?.startedAt ?? ctx.now() }, results: [] }; this.live.set(socket ?? 0, l); }
    l.results.push(...records);
    if (this.o.onlyLatestResults && l.results.length > 200) l.results.splice(0, l.results.length - 200);
    const partial: UutResult = {
      executionId: ctx.executionId, serialNumber: l.info.serialNumber, socket: l.info.socket, batchSerialNumber: l.info.batchSerialNumber,
      // Shown as the UUT Result while testing continues; replaced by the recorded status at UUT Done.
      status: 'Running' as UutResult['status'],
      startedAt: l.info.startedAt, durationMs: ctx.now() - l.info.startedAt, stationId: '', loginName: '', sequenceFile: ctx.clientFile,
      entryPoint: '', results: l.results,
    };
    const f = await this.state(this.keyFor(ctx, { serialNumber: l.info.serialNumber, socket, batchSerialNumber: l.info.batchSerialNumber }));
    await this.write(ctx, f, partial);
  }

  async uutDone(ctx: PluginContext, uut: UutResult): Promise<void> {
    this.live.delete(uut.socket ?? 0);
    let targetUut = uut;
    const lc = ctx.legacyCallbacks;
    let headerText: string | undefined;
    let footerText: string | undefined;

    if (lc?.has('ModifyReportEntry')) {
      const nextResults: ResultRecord[] = [];
      for (const r of uut.results) {
        const ret = await lc.invoke('ModifyReportEntry', {
          StepName: r.stepName,
          Status: r.status,
          ReportEntry: r.reportText ?? '',
        });
        const mod = typeof ret?.ReportEntry === 'string' ? ret.ReportEntry : r.reportText;
        nextResults.push(mod !== r.reportText ? { ...r, reportText: mod } : r);
      }
      targetUut = { ...uut, results: nextResults };
    }
    if (lc?.has('ModifyReportHeader')) {
      const ret = await lc.invoke('ModifyReportHeader', {
        ReportHeader: '',
        SerialNumber: targetUut.serialNumber ?? '',
        Status: targetUut.status,
      });
      if (typeof ret?.ReportHeader === 'string' && ret.ReportHeader.trim()) headerText = ret.ReportHeader;
    }
    if (lc?.has('ModifyReportFooter')) {
      const ret = await lc.invoke('ModifyReportFooter', {
        ReportFooter: '',
        SerialNumber: targetUut.serialNumber ?? '',
        Status: targetUut.status,
      });
      if (typeof ret?.ReportFooter === 'string' && ret.ReportFooter.trim()) footerText = ret.ReportFooter;
    }

    if (this.o.path.modelType === 'Batch' && this.o.path.storeUutInBatchFile && targetUut.batchSerialNumber !== undefined) {
      const f = await this.state(this.pathFor(ctx, { batchSerialNumber: targetUut.batchSerialNumber }, 'batch'));
      f.uuts.push(targetUut);
      return; // written with the batch report
    }

    let outPath = this.keyFor(ctx, targetUut);
    if (lc?.has('GetReportFilePath')) {
      const ret = await lc.invoke('GetReportFilePath', {
        ReportFilePath: outPath,
        SerialNumber: targetUut.serialNumber ?? '',
        Status: targetUut.status,
      });
      if (typeof ret?.ReportFilePath === 'string' && ret.ReportFilePath.trim()) {
        outPath = ret.ReportFilePath.trim();
      }
    }
    const f = await this.state(outPath);
    f.uuts.push(targetUut);
    await this.write(ctx, f, undefined, headerText, footerText);
  }

  async batchDone(ctx: PluginContext, b: BatchInfo): Promise<void> {
    const path = this.pathFor(ctx, { batchSerialNumber: b.batchSerialNumber }, 'batch');
    const f = await this.state(path);
    const inFile = this.o.path.storeUutInBatchFile;
    const batch: Batch = { serial: b.batchSerialNumber, uuts: b.uuts };
    this.last = await writeReportFile(path, inFile ? b.uuts : [], this.o, { batch, prefix: f.prefix, pdfWindow: this.pdfWindow });
    ctx.emit({ t: 'report', instanceId: this.inst.id, executionId: ctx.executionId, path, format: this.o.format, pdfPath: this.last.pdfPath });
  }
}

registerPluginFactory<Partial<ReportOptions>>({
  kind: 'report',
  label: 'Report',
  defaultOutputName: 'Report',
  defaultOptions: () => normalizeReportOptions(),
  summary: (o) => reportOptionsSummary(normalizeReportOptions(o)),
  create: (inst) => new ReportPlugin(inst),
});
