// Analysis Results pane (bottom dock): messages from the last analysis, grouped, with ignore and go to.
import { useEffect, useMemo, useState } from 'react';
import type { Message } from '../../tools/analyzer/types';
import { openPanel, showContextMenu } from '../shell';
import { analyzeCurrent, goTo, restart, setIgnored, startAnalyzerMirror, useAnalyzer, type GroupBy } from './store';
import './analyzer.css';

const sevLabel = { error: 'Error', warning: 'Warning', info: 'Info' } as const;

function locationText(m: Message): string {
  const l = m.location;
  if (!l) return '';
  return [l.sequence, l.group && l.group !== 'Main' ? l.group : undefined, l.stepName ? `"${l.stepName}"` : undefined, l.property].filter(Boolean).join(' > ');
}
const fileName = (p: string) => p.split(/[\\/]/).pop() ?? p;

export function AnalysisResults() {
  useEffect(() => startAnalyzerMirror(), []);
  const { result, running, progress, showIgnored, groupBy, error, scope } = useAnalyzer();
  const [sel, setSel] = useState<string | null>(null);
  const ruleNames = useMemo(() => new Map(result?.rules.map((r) => [r.id, r.name]) ?? []), [result]);
  const msgs = result ? (showIgnored ? result.ignored : result.messages) : [];
  const groups = useMemo(() => {
    if (groupBy === 'none') return [{ key: '', items: msgs }];
    const by = new Map<string, Message[]>();
    for (const m of msgs) {
      const k = groupBy === 'file' ? fileName(m.file) : groupBy === 'rule' ? ruleNames.get(m.ruleId) ?? m.ruleId : sevLabel[m.severity];
      by.set(k, [...(by.get(k) ?? []), m]);
    }
    return [...by].map(([key, items]) => ({ key, items }));
  }, [msgs, groupBy, ruleNames]);
  const counts = result ? { e: result.messages.filter((m) => m.severity === 'error').length, w: result.messages.filter((m) => m.severity === 'warning').length } : null;

  const menu = (e: React.MouseEvent, m: Message) => {
    setSel(m.key);
    showContextMenu(e, [
      { label: 'Go To Location', onClick: () => { goTo(m); }, disabled: m.location ? false : 'This message has no location.' },
      showIgnored ? { label: 'Mark as Active', onClick: () => void setIgnored([m], false) } : { label: 'Ignore Message', onClick: () => void setIgnored([m], true) },
      'separator',
      { label: 'Copy Message', onClick: () => void navigator.clipboard?.writeText(`${sevLabel[m.severity]}\t${m.text}\t${m.file}\t${locationText(m)}`) },
    ]);
  };

  return (
    <div className="an" data-testid="analysis-results">
      <div className="an-bar">
        <button type="button" className="sq-btn" disabled={running} onClick={() => void restart()}>Restart</button>
        <button type="button" className="sq-btn" disabled={!running} onClick={() => void window.sq.tools.analyzer.stop()}>Stop</button>
        <button type="button" className="sq-btn" onClick={() => void openPanel('tools.analyzerProject')}>Project</button>
        <button type="button" className="sq-btn" disabled={!result} onClick={() => void window.sq.tools.analyzer.report('xml')}>Generate Report</button>
        <label>Show
          <select className="sq-input" value={showIgnored ? 'ignored' : 'active'} onChange={(e) => useAnalyzer.setState({ showIgnored: e.target.value === 'ignored' })}>
            <option value="active">Active messages</option>
            <option value="ignored">Ignored messages</option>
          </select>
        </label>
        <label>Group by
          <select className="sq-input" value={groupBy} onChange={(e) => useAnalyzer.setState({ groupBy: e.target.value as GroupBy })}>
            <option value="none">None</option><option value="file">File</option><option value="rule">Rule</option><option value="severity">Severity</option>
          </select>
        </label>
        <span className="grow" />
        <span className="an-status" data-testid="analysis-status">
          {running ? `Analyzing ${progress ? `${fileName(progress.file)} (${progress.done + 1} of ${progress.total})` : ''}`
            : counts ? `${scope ? `${scope}: ` : ''}${counts.e} errors, ${counts.w} warnings${result?.stopped ? ', stopped' : ''}` : 'No analysis yet'}
        </span>
      </div>
      {error ? <div className="an-error">{error}</div> : null}
      <div className="an-table">
        {!result ? (
          <div className="an-empty">Use Analyze File to check the current sequence file. <button type="button" className="sq-btn" onClick={() => void analyzeCurrent()}>Analyze File</button></div>
        ) : !msgs.length ? (
          <div className="an-empty">{showIgnored ? 'No ignored messages.' : 'No problems found.'}</div>
        ) : (
          <table>
            <thead><tr><th>Severity</th><th>Message</th><th>Rule</th><th>File</th><th>Location</th></tr></thead>
            <tbody>
              {groups.map((g) => [
                g.key ? <tr key={`g:${g.key}`} className="group"><td colSpan={5}>{g.key} ({g.items.length})</td></tr> : null,
                ...g.items.map((m) => (
                  <tr key={m.key} className={sel === m.key ? 'sel' : ''} onClick={() => setSel(m.key)} onDoubleClick={() => goTo(m)} onContextMenu={(e) => menu(e, m)} data-testid="analysis-row">
                    <td className={`an-sev-${m.severity}`}>{sevLabel[m.severity]}</td>
                    <td title={m.text}>{m.text}</td>
                    <td>{ruleNames.get(m.ruleId) ?? m.ruleId}</td>
                    <td title={m.file}>{fileName(m.file)}</td>
                    <td title={locationText(m)}>{locationText(m)}</td>
                  </tr>
                )),
              ])}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
