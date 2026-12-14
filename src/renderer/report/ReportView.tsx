// Report view (Task 49): the Execution window's Report tab. Renders the UUT results with the displayed
// report instance's options through src/results/report/html.ts, so the tab and the HTML file agree value
// for value. Lists the report files the plug-ins wrote.
import { useEffect, useMemo, useRef, type MouseEvent } from 'react';
import type { UutResult } from '../../engine/contracts';
import { renderReportBody } from '../../results/report/html';
import { notify } from '../shell/store';
import { displayReportOptions, loadResultsSettings, useResultsSettings } from './settings';
import './report.css';

export function ReportView({ uuts, reports, executionDone }: { uuts: UutResult[]; reports: { path: string; format: string }[]; executionDone: boolean }) {
  const view = useResultsSettings((s) => s.view);
  useEffect(() => { if (!view) void loadResultsSettings(); }, [view]);
  const opts = useMemo(() => displayReportOptions(view), [view]);
  const html = useMemo(() => (uuts.length ? renderReportBody(uuts, opts) : ''), [uuts, opts]);
  const body = useRef<HTMLDivElement>(null);

  // In-report links: anchors scroll inside the pane; file links open in the system viewer; nothing navigates.
  const onClick = (e: MouseEvent) => {
    const a = (e.target as HTMLElement).closest('a');
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute('href') ?? '';
    if (href.startsWith('#')) { body.current?.querySelector(`[id="${CSS.escape(href.slice(1))}"]`)?.scrollIntoView({ block: 'start' }); return; }
    if (/^file:/i.test(href) || /^[a-zA-Z]:\\|^\//.test(href)) { void window.sq.results.openPath(href.replace(/^file:\/\//i, '')); return; }
    notify('Web links open from the saved report file.');
  };

  const save = async () => {
    const r = await window.sq.results.saveReport(uuts, opts);
    if (r && 'error' in r) notify(r.error);
    else if (r) notify(`Saved ${r.path}`);
  };

  return (
    <div className="sqr-view" data-testid="report-view" data-parity="reportView">
      <div className="sqr-view-bar">
        <button type="button" className="sq-btn" disabled={!uuts.length} onClick={() => void save()}>Save As...</button>
        <div className="sqr-files">
          {reports.map((r) => (
            <button key={r.path} type="button" className="sqr-link" title={r.path} onClick={() => void window.sq.results.openPath(r.path)}>{r.path.replace(/^.*[\\/]/, '')}</button>
          ))}
        </div>
      </div>
      <div ref={body} className="sqr-view-body" onClick={onClick}>
        {html
          // Built only from escaped result values by html.ts (no scripts, no inline styles).
          ? <div data-testid="report-body" dangerouslySetInnerHTML={{ __html: html }} />
          : <div className="sq-pane-empty">{executionDone ? 'This execution produced no results.' : 'The report appears when a UUT finishes.'}</div>}
      </div>
    </div>
  );
}
