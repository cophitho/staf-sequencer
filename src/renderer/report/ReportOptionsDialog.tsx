// Report Options dialog (Task 49): Contents and Report File Pathname tabs for one report plug-in instance.
import { useState } from 'react';
import { PREDEFINED_FILTERS } from '../../results/filter';
import { REPORT_FORMATS, normalizeReportOptions, reportFilePath, type ReportOptions } from '../../results/report/options';
import { Dialog, showModal } from '../shell/overlays';
import { Browse, Check, Field, Num, Select, Tabs, Text } from './ui';
import './report.css';

const STYLE_SHEETS = ['horizontal.xsl', 'expand.xsl', 'report.xsl'];

function Contents({ o, set }: { o: ReportOptions; set(p: Partial<ReportOptions>): void }) {
  const isXml = o.format !== 'html' && o.format !== 'txt';
  const filterId = (Object.keys(PREDEFINED_FILTERS) as string[]).includes(o.resultFilter) ? o.resultFilter : 'custom';
  return (
    <div className="sqr-form">
      <Field label="Report Format"><Select value={o.format} options={REPORT_FORMATS.map((f) => ({ id: f.id, label: f.label }))} onChange={(format) => set({ format })} testId="ro-format" /></Field>
      {isXml ? <Field label="Style Sheet"><div className="sqr-row">
        <Select value={STYLE_SHEETS.includes(o.styleSheet) ? o.styleSheet : 'custom'} options={[...STYLE_SHEETS.map((s) => ({ id: s, label: s })), { id: 'custom', label: 'Other file...' }]}
          onChange={(v) => set({ styleSheet: v === 'custom' ? '' : v })} />
        {!STYLE_SHEETS.includes(o.styleSheet) ? <Browse value={o.styleSheet} onChange={(styleSheet) => set({ styleSheet })} kind="file" extensions={['xsl', 'xslt']} /> : null}
      </div></Field> : null}
      {isXml ? <Check label="Store absolute path of style sheet" value={o.storeAbsolutePath} onChange={(storeAbsolutePath) => set({ storeAbsolutePath })} /> : null}
      <Check label="Generate PDF report" value={o.generatePdf} onChange={(generatePdf) => set({ generatePdf })} />
      <Field label="Default Numeric Format"><Text value={o.numericFormat} onChange={(numericFormat) => set({ numericFormat: numericFormat || 'auto' })} placeholder="auto (exact as recorded)" /></Field>
      <Check label="Include Step Results" value={o.includeStepResults} onChange={(includeStepResults) => set({ includeStepResults })} testId="ro-steps" />
      <Field label="Result Filtering Expression"><div className="sqr-row">
        <Select value={filterId as 'all'} options={[{ id: 'all', label: 'All' }, { id: 'failed', label: 'Failed or Error Only' }, { id: 'passed', label: 'Passed or Done Only' }, { id: 'custom' as 'all', label: 'Custom' }]}
          onChange={(v) => set({ resultFilter: v === ('custom' as string) ? 'Result.Status == "Failed"' : v })} />
        {filterId === 'custom' ? <Text value={o.resultFilter} onChange={(resultFilter) => set({ resultFilter })} /> : null}
      </div></Field>
      <Check label="Include Test Limits" value={o.includeLimits} onChange={(includeLimits) => set({ includeLimits })} />
      <Check label="Include Measurements" value={o.includeMeasurements} onChange={(includeMeasurements) => set({ includeMeasurements })} />
      <Check label="Include Attributes" value={o.includeAttributes} onChange={(includeAttributes) => set({ includeAttributes })} />
      <Check label="Include Execution Times" value={o.includeExecutionTimes} onChange={(includeExecutionTimes) => set({ includeExecutionTimes })} />
      <Field label="Include Arrays"><div className="sqr-row">
        <Select value={o.arrays.mode} options={[{ id: 'none', label: 'Do Not Include Arrays' }, { id: 'table', label: 'Insert Table' }, { id: 'graph', label: 'Insert Graph' }]} onChange={(mode) => set({ arrays: { ...o.arrays, mode } })} />
        <Select value={o.arrays.filter} options={[{ id: 'all', label: 'Include All' }, { id: 'upToMax', label: 'Include Up To Max' }, { id: 'excludeIfLarger', label: 'Exclude If Larger Than Max' }, { id: 'decimate', label: 'Decimate If Larger Than Max' }]} onChange={(filter) => set({ arrays: { ...o.arrays, filter } })} />
        <Num value={o.arrays.maxElements} min={1} onChange={(maxElements) => set({ arrays: { ...o.arrays, maxElements } })} />
      </div></Field>
      <Check label="Append if file already exists" value={o.appendIfExists} onChange={(appendIfExists) => set({ appendIfExists })} />
      <Check label="Enable On-The-Fly Reporting" value={o.onTheFly} onChange={(onTheFly) => set({ onTheFly })} testId="ro-otf" />
      <Check label="Only Display Latest Results" value={o.onlyLatestResults} onChange={(onlyLatestResults) => set({ onlyLatestResults })} />
      <div className="sqr-group">
        <span className="sqr-group-title">Report Status Colors</span>
        <div className="sqr-form">
          {(Object.keys(o.colors) as (keyof ReportOptions['colors'])[]).map((k) => (
            <Field key={k} label={k[0].toUpperCase() + k.slice(1)}>
              <div className="sqr-row">
                <span className="sqr-swatch" style={{ backgroundColor: o.colors[k] }} title={o.colors[k]} />
                <Text value={o.colors[k]} onChange={(v) => set({ colors: { ...o.colors, [k]: v } })} />
              </div>
            </Field>
          ))}
        </div>
      </div>
    </div>
  );
}

function Pathname({ o, set }: { o: ReportOptions; set(p: Partial<ReportOptions>): void }) {
  const p = o.path;
  const sp = (q: Partial<ReportOptions['path']>) => set({ path: { ...p, ...q } });
  let preview = '';
  try {
    preview = reportFilePath(o, { clientFile: 'C:\\Tests\\Board.seq', tempDir: 'C:\\Temp\\TestSequencer', serialNumber: '1234', socket: 0, uutStatus: 'Passed', now: Date.UTC(2026, 0, 2, 3, 4, 5), exists: () => false, sep: '\\', kind: 'uut' });
  } catch (e) { preview = (e as Error).message; }
  return (
    <div className="sqr-form">
      <Check label="Specify Fixed Report File Path" value={p.fixed} onChange={(fixed) => sp({ fixed })} />
      {p.fixed ? <Field label="Report File Path"><Browse value={p.fixedPath} onChange={(fixedPath) => sp({ fixedPath })} kind="saveFile" /></Field> : <>
        <Field label="Settings for Model"><Select value={p.modelType} options={[{ id: 'Sequential', label: 'Sequential' }, { id: 'Parallel', label: 'Parallel' }, { id: 'Batch', label: 'Batch' }]} onChange={(modelType) => sp({ modelType })} /></Field>
        <Check label="Use Temporary File" value={p.useTemporaryFile} onChange={(useTemporaryFile) => sp({ useTemporaryFile })} />
        <Field label="Directory"><Select value={p.directory} options={[{ id: 'clientFile', label: 'Client Sequence File Directory' }, { id: 'temp', label: 'Temporary Directory' }, { id: 'specific', label: 'Specify Report Directory' }]} onChange={(directory) => sp({ directory })} /></Field>
        {p.directory === 'specific' ? <Field label="Report Directory"><Browse value={p.specificDirectory} onChange={(specificDirectory) => sp({ specificDirectory })} /></Field> : null}
        <Field label="Report File Path Expression"><Text value={p.expression} onChange={(expression) => sp({ expression })} placeholder="$(ClientFileDir)\$(BaseName)$(FileExtension)" /></Field>
        <Field label="Base Name"><Text value={p.baseName} onChange={(baseName) => sp({ baseName })} /></Field>
        {p.modelType === 'Batch' ? <Field label="Batch Base Name"><Text value={p.batchBaseName} onChange={(batchBaseName) => sp({ batchBaseName })} /></Field> : null}
        <Check label="Prefix Sequence File Name to Report File Name" value={p.prefixSequenceFileName} onChange={(prefixSequenceFileName) => sp({ prefixSequenceFileName })} />
        <Field label="Add Time and Date"><Select value={p.addTimeDate} options={[{ id: 'none', label: 'None' }, { id: 'timeFirst', label: 'Time then Date' }, { id: 'dateFirst', label: 'Date then Time' }, { id: 'timeOnly', label: 'Time Only' }, { id: 'dateOnly', label: 'Date Only' }]} onChange={(addTimeDate) => sp({ addTimeDate })} /></Field>
        <Check label="Force File Name to Be Unique" value={p.forceUnique} onChange={(forceUnique) => sp({ forceUnique })} />
        <Check label="Use Standard Extension for Report Format" value={p.useStandardExtension} onChange={(useStandardExtension) => sp({ useStandardExtension })} />
        {!p.useStandardExtension ? <Field label="Extension"><Text value={p.extension} onChange={(extension) => sp({ extension })} /></Field> : null}
        <Check label="New Report File for Each UUT" value={p.newFilePerUut} onChange={(newFilePerUut) => sp({ newFilePerUut })} />
        {p.modelType !== 'Sequential' ? <Check label="Separate Report File for Each Test Socket" value={p.newFilePerSocket} onChange={(newFilePerSocket) => sp({ newFilePerSocket })} /> : null}
        {p.modelType === 'Batch' ? <>
          <Check label="New Report File for Each Batch" value={p.newFilePerBatch} onChange={(newFilePerBatch) => sp({ newFilePerBatch })} />
          <Check label="New Batch Report File for Each Batch" value={p.newBatchFilePerBatch} onChange={(newBatchFilePerBatch) => sp({ newBatchFilePerBatch })} />
          <Check label="Store UUT Report in Batch Report File" value={p.storeUutInBatchFile} onChange={(storeUutInBatchFile) => sp({ storeUutInBatchFile })} />
        </> : null}
      </>}
      <Field label="Preview"><div className="sqr-preview-box" data-testid="ro-preview">{preview}</div></Field>
    </div>
  );
}

export function ReportOptionsBody({ initial, close }: { initial: Partial<ReportOptions>; close(v?: ReportOptions): void }) {
  const [o, setO] = useState(normalizeReportOptions(initial));
  const [tab, setTab] = useState<'contents' | 'path'>('contents');
  const set = (p: Partial<ReportOptions>) => setO({ ...o, ...p });
  return (
    <Dialog title="Report Options" subtitle="Configure report format, filtering, and output pathname" icon="paneReport" wide onCancel={() => close()} testId="report-options"
      buttons={<><button type="button" className="sq-btn is-primary" onClick={() => close(o)} data-testid="ro-ok">OK</button><button type="button" className="sq-btn" onClick={() => close()}>Cancel</button></>}>
      <Tabs tabs={[{ id: 'contents', label: 'Contents' }, { id: 'path', label: 'Report File Pathname' }]} value={tab} onChange={setTab} />
      {tab === 'contents' ? <Contents o={o} set={set} /> : <Pathname o={o} set={set} />}
    </Dialog>
  );
}

export function editReportOptions(initial: Partial<ReportOptions>): Promise<ReportOptions | undefined> {
  return showModal<ReportOptions>((close) => <ReportOptionsBody initial={initial} close={close} />);
}
