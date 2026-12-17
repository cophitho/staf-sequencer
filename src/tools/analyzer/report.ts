// Analysis output for people and CI: text, JSON, JUnit XML, and an XML analysis report (NI's "Generate
// Analysis Report" equivalent: files, rules and settings, and every message).
import { basename } from 'node:path';
import { locText } from '../common/walk';
import { counts } from './run';
import type { AnalysisResult, Message } from './types';

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

function where(m: Message): string {
  const l = m.location ? locText(m.location) : '';
  return [m.file ? basename(m.file) : '', l].filter(Boolean).join(': ');
}

export function toText(r: AnalysisResult): string {
  const lines = r.messages.map((m) => `${m.severity.toUpperCase().padEnd(7)} ${m.ruleId}  ${where(m)}${where(m) ? '  ' : ''}${m.text}`);
  const c = counts(r.messages);
  lines.push(`${r.files.filter((f) => f.ok).length} file(s) analyzed. ${c.error} error(s), ${c.warning} warning(s), ${c.info} info.${r.stopped ? ' Analysis stopped.' : ''}`);
  return `${lines.join('\n')}\n`;
}

export function toJsonReport(r: AnalysisResult): string {
  return `${JSON.stringify({ ...r, summary: counts(r.messages) }, null, 2)}\n`;
}

/**
 * JUnit: one test suite per analyzed file, one test case per enabled rule. Errors fail the case; warnings
 * and info go to system-out so CI shows them without failing.
 */
export function toJUnit(r: AnalysisResult): string {
  const enabled = r.rules.filter((x) => x.enabled);
  const files = [...new Set([...r.files.map((f) => f.path), ...r.messages.map((m) => m.file)])];
  const suites: string[] = [];
  let totalTests = 0;
  let totalFail = 0;
  for (const file of files) {
    const name = file || 'Analysis';
    const cases: string[] = [];
    let failures = 0;
    for (const rule of enabled) {
      const msgs = r.messages.filter((m) => m.file === file && m.ruleId === rule.id);
      const errs = msgs.filter((m) => m.severity === 'error');
      const other = msgs.filter((m) => m.severity !== 'error');
      if (!msgs.length && file === '' ) continue;
      let body = '';
      if (errs.length) {
        failures++;
        body += `<failure message="${xml(`${errs.length} error(s)`)}" type="${xml(rule.id)}">${xml(errs.map((m) => `${where(m)}: ${m.text}`).join('\n'))}</failure>`;
      }
      if (other.length) body += `<system-out>${xml(other.map((m) => `${m.severity}: ${where(m)}: ${m.text}`).join('\n'))}</system-out>`;
      cases.push(`    <testcase classname="${xml(basename(name))}" name="${xml(rule.name)}">${body}</testcase>`);
    }
    if (!cases.length) continue;
    totalTests += cases.length;
    totalFail += failures;
    suites.push(`  <testsuite name="${xml(name)}" tests="${cases.length}" failures="${failures}" errors="0">\n${cases.join('\n')}\n  </testsuite>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="STAF Sequencer Analyzer" tests="${totalTests}" failures="${totalFail}">\n${suites.join('\n')}\n</testsuites>\n`;
}

export function toXmlReport(r: AnalysisResult, projectName = ''): string {
  const files = r.files.map((f) => `    <File path="${xml(f.path)}" analyzed="${f.ok}"${f.error ? ` error="${xml(f.error)}"` : ''}/>`).join('\n');
  const rules = r.rules.map((x) => `    <Rule id="${xml(x.id)}" name="${xml(x.name)}" enabled="${x.enabled}" severity="${x.severity}">${Object.entries(x.settings ?? {}).map(([k, v]) => `<Setting name="${xml(k)}" value="${xml(String(v))}"/>`).join('')}</Rule>`).join('\n');
  const msgs = r.messages.map((m) => `    <Message rule="${xml(m.ruleId)}" severity="${m.severity}" file="${xml(m.file)}" location="${xml(m.location ? locText(m.location) : '')}" key="${m.key}">${xml(m.text)}</Message>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<AnalysisReport project="${xml(projectName)}" started="${r.startedAt}" finished="${r.finishedAt}">\n  <Files>\n${files}\n  </Files>\n  <Rules>\n${rules}\n  </Rules>\n  <Messages>\n${msgs}\n  </Messages>\n</AnalysisReport>\n`;
}

export function toMigrationMarkdown(r: AnalysisResult): string {
  const compatMsgs = r.messages.filter((m) => m.ruleId.startsWith('SQ_Compat'));
  const summary = counts(r.messages);
  const compatCounts = counts(compatMsgs);
  const lines: string[] = [
    '# TestStand Migration Readiness Report',
    '',
    `- **Files Scanned:** ${r.files.length} (${r.files.filter((f) => f.ok).length} parsed OK)`,
    `- **Migration Findings:** ${compatCounts.error} error(s), ${compatCounts.warning} warning(s), ${compatCounts.info} info`,
    `- **Total Analyzer Findings:** ${summary.error} error(s), ${summary.warning} warning(s), ${summary.info} info`,
    '',
  ];
  if (!compatMsgs.length) {
    lines.push('No TestStand migration blockers or compatibility warnings found.');
  } else {
    lines.push('## Migration Findings', '');
    for (const m of compatMsgs) {
      lines.push(`- **[${m.severity.toUpperCase()}] \`${m.ruleId}\`** (${where(m) || 'File'}): ${m.text}`);
    }
  }
  lines.push('');
  return lines.join('\n');
}
