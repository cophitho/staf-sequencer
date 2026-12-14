// One entry point for report text in any format. Pure (no fs): the plug-in, the offline utility and the
// main-process "Save report as" all call this, so the same UutResult always gives the same report.
import type { UutResult } from '../../engine/contracts';
import { generateAtml } from './atml';
import { generateHtml } from './html';
import { isAtml, type ReportFormat, type ReportOptions } from './options';
import { generateText } from './text';
import { generateXml } from './xml';

export interface Batch { serial: string; uuts: UutResult[] }

export function renderReport(uuts: UutResult[], o: ReportOptions, opts: { format?: ReportFormat; styleSheetHref?: string; batch?: Batch } = {}): string {
  const format = opts.format ?? o.format;
  const oo = format === o.format ? o : { ...o, format };
  if (format === 'html') return generateHtml(uuts, oo, opts.batch);
  if (format === 'txt') return generateText(uuts, oo, opts.batch);
  if (format === 'xml') return generateXml(uuts, oo, opts.styleSheetHref, opts.batch);
  if (isAtml(format)) return generateAtml(uuts, oo, opts.styleSheetHref);
  throw new Error(`Unknown report format: ${format}`);
}

/** Merges a new report into an existing file's text (Append if File Already Exists). */
export function appendReport(existing: string, addition: string, format: ReportFormat): string {
  if (!existing.trim()) return addition;
  if (format === 'txt') return `${existing.replace(/\n*$/, '\n')}\n${addition}`;
  if (format === 'html') {
    const body = /<body>\n?([\s\S]*)<\/body>/.exec(addition)?.[1] ?? addition;
    const i = existing.lastIndexOf('</body>');
    return i < 0 ? existing + body : `${existing.slice(0, i)}<hr class="sqr-sep">\n${body}${existing.slice(i)}`;
  }
  if (format === 'xml') {
    const inner = /<Reports>\n?([\s\S]*)<\/Reports>/.exec(addition)?.[1] ?? '';
    const i = existing.lastIndexOf('</Reports>');
    return i < 0 ? addition : `${existing.slice(0, i)}${inner}${existing.slice(i)}`;
  }
  // ATML: add the new TestResults elements to the collection.
  const inner = /<trc:TestResultsCollection[^>]*>\n?([\s\S]*)<\/trc:TestResultsCollection>/.exec(addition)?.[1] ?? '';
  const i = existing.lastIndexOf('</trc:TestResultsCollection>');
  return i < 0 ? addition : `${existing.slice(0, i)}${inner}${existing.slice(i)}`;
}
