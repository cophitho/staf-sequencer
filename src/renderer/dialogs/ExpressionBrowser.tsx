// Expression Browser dialog box: Variables/Properties, Operators/Functions and API tabs over an
// expression editor with Check Syntax. Inserting a step from RunState.Sequence asks Use Unique IDs.
import { useMemo, useRef, useState } from 'react';
import type { StepGroupName } from '../../shared/model/doc';
import { checkExpression, functionNames, OPERATOR_GROUPS } from '../settings/expr';
import { contextContainer, contextRoots, type ExprScope } from '../settings/exprContext';
import { PropertyTree } from '../variables/PropertyTree';
import type { TreeRow } from '../variables/tree';
import { useStation, saveStationOptions } from '../variables/stationStore';
import { DialogFrame, openDialog, type DialogApi } from './host';
import { Button, Select, Tabs } from './ui';
import { askUseUniqueIds } from './UseUniqueIds';

const groupKey = (g: StepGroupName) => (g === 'Setup' ? 'setup' : g === 'Main' ? 'main' : 'cleanup') as 'setup' | 'main' | 'cleanup';

/** Rewrites `RunState.Sequence.Main[2]...` to name or unique-id form, as TestStand inserts step lookups. */
export async function resolveStepLookup(lookup: string, scope: ExprScope): Promise<string> {
  const m = /^RunState\.Sequence\.(Setup|Main|Cleanup)\[(\d+)\](.*)$/.exec(lookup);
  if (!m || !scope.seq) return lookup;
  const step = scope.seq[groupKey(m[1] as StepGroupName)][Number(m[2])];
  if (!step) return lookup;
  const pref = useStation.getState().options.preferences.specifyStepsInExpression;
  let byId = pref === 'id';
  if (pref === 'ask') {
    const r = await askUseUniqueIds();
    if (!r) return lookup;
    byId = r.useIds;
    if (r.remember !== 'ask') {
      const o = useStation.getState().options;
      void saveStationOptions({ ...o, preferences: { ...o.preferences, specifyStepsInExpression: r.remember } });
    }
  }
  return `RunState.Sequence.${m[1]}["${byId ? step.id : step.name}"]${m[3]}`;
}

const FUNCTION_DESCRIPTIONS: Record<string, string> = {
  Array: 'Functions that read, search and resize arrays.',
  Numeric: 'Math and numeric conversion functions.',
  Other: 'Limits checks, evaluation, privileges, enums and output.',
  Property: 'Functions that inspect property names, types and comments.',
  String: 'Text search, slicing, case and localization functions.',
  Switching: 'Route connections for switching steps.',
  Time: 'Date and time.',
};

function Body(props: { initial: string; scope: ExprScope; api: DialogApi<string> }) {
  const [text, setText] = useState(props.initial);
  const [tab, setTab] = useState('vars');
  const [sel, setSel] = useState<TreeRow | null>(null);
  const [item, setItem] = useState<string>('');
  const [checked, setChecked] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const area = useRef<HTMLTextAreaElement>(null);
  const roots = useMemo(() => contextRoots(props.scope), [props.scope]);
  const fns = functionNames();
  const [fnGroup, setFnGroup] = useState<string>(Object.keys(fns)[0] ?? 'Array');

  const insert = async (snippet: string) => {
    const el = area.current;
    const s = el?.selectionStart ?? text.length;
    const e = el?.selectionEnd ?? text.length;
    setText(text.slice(0, s) + snippet + text.slice(e));
    setChecked(null);
  };
  const insertSelected = async () => {
    if (tab === 'vars' && sel && !sel.hint) await insert(await resolveStepLookup(sel.lookup, props.scope));
    if (tab === 'ops' && item) {
      const isFn = Object.values(fns).some((list) => list.includes(item));
      await insert(isFn ? `${item}()` : ` ${item.replace(/ \(.*\)$/, '')} `);
    }
  };
  const check = () => {
    const d = checkExpression(text, contextContainer(props.scope));
    setChecked(d.length ? d.map((x) => `${x.severity === 'error' ? 'Error' : 'Warning'}: ${x.message} (at ${x.start + 1})`).join('\n') : 'No errors found.');
  };

  return (
    <DialogFrame title="Expression Browser" wide tall onOk={() => props.api.close(text)} onCancel={() => props.api.close()} testId="expression-browser"
      extraButtons={<Button onClick={check}>Check Syntax</Button>}>
      <Tabs tabs={[{ id: 'vars', label: 'Variables/Properties' }, { id: 'ops', label: 'Operators/Functions' }, { id: 'api', label: 'API' }]} active={tab} onChange={setTab} />
      <div className="sqe-eb-top">
        {tab === 'vars' ? (
          <div className="sqe-eb-tree">
            <input className="sqe-input" placeholder="Filter by name" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter variables" />
            <PropertyTree roots={roots} filter={filter} showType selectedKey={sel?.key ?? null} onSelect={setSel} onActivate={() => void insertSelected()} initiallyExpanded={['Locals', 'Parameters']} />
          </div>
        ) : null}
        {tab === 'ops' ? (
          <div className="sqe-eb-ops">
            <div className="sqe-eb-col">
              <div className="sqe-eb-colhead">Operators</div>
              {Object.entries(OPERATOR_GROUPS).map(([g, ops]) => (
                <div key={g} className="sqe-eb-group"><b>{g}</b>
                  <div className="sqe-eb-chips">{ops.map((o) => <button key={o} type="button" className={item === o ? 'sqe-chip is-active' : 'sqe-chip'} onClick={() => setItem(o)} onDoubleClick={() => void insert(` ${o.replace(/ \(.*\)$/, '').replace(/[xX]$/, '')} `)}>{o}</button>)}</div>
                </div>
              ))}
            </div>
            <div className="sqe-eb-col">
              <div className="sqe-eb-colhead">Functions <Select value={fnGroup} options={Object.keys(fns).map((g) => ({ value: g, label: g }))} onChange={setFnGroup} ariaLabel="Function group" /></div>
              <p className="sqe-muted">{FUNCTION_DESCRIPTIONS[fnGroup] ?? ''}</p>
              <div className="sqe-eb-list">
                {(fns[fnGroup] ?? []).map((f) => (
                  <button key={f} type="button" className={item === f ? 'sqe-list-item is-active' : 'sqe-list-item'} onClick={() => setItem(f)} onDoubleClick={() => void insert(`${f}()`)}>{f}()</button>
                ))}
              </div>
              <p className="sqe-muted">{Object.values(fns).flat().length} functions.</p>
            </div>
          </div>
        ) : null}
        {tab === 'api' ? (
          <div className="sqe-eb-api">
            <p>Expressions reach the engine through RunState, ThisContext and the GetEngine() function. The Test Sequencer engine API reference is in Help.</p>
          </div>
        ) : null}
      </div>
      <div className="sqe-eb-actions"><Button onClick={() => void insertSelected()} disabled={tab === 'api'}>Insert</Button></div>
      <label className="sqe-field-label" htmlFor="sqe-eb-expr">Expression</label>
      <textarea id="sqe-eb-expr" ref={area} className="sqe-input is-mono sqe-eb-expr" value={text} onChange={(e) => { setText(e.target.value); setChecked(null); }} />
      {checked ? <pre className="sqe-eb-check">{checked}</pre> : null}
    </DialogFrame>
  );
}

export function openExpressionBrowser(initial: string, scope: ExprScope): Promise<string | undefined> {
  return openDialog<string>((api) => <Body initial={initial} scope={scope} api={api} />);
}
