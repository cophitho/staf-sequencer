// Precondition Builder dialog box: insert step status conditions (pass, fail, error, executed) and
// arbitrary expressions into AllOf / AnyOf groups, then write the expression back to the step.
import { useMemo, useState } from 'react';
import type { SequenceDoc, StepGroupName } from '../../shared/model/doc';
import { STEP_GROUPS } from '../../shared/model/doc';
import {
  describeNode, insertNode, nodeAt, parsePrecondition, removeNode, replaceNode, stepConditionExpr, toExpression, toggleGroup, ungroup,
  type PreNode, type StepCondition,
} from '../settings/precondition';
import type { ExprScope } from '../settings/exprContext';
import { openExpressionBrowser } from './ExpressionBrowser';
import { DialogFrame, openDialog, type DialogApi } from './host';
import { Button, cx, openContextMenu } from './ui';

const groupKey = (g: StepGroupName) => (g === 'Setup' ? 'setup' : g === 'Main' ? 'main' : 'cleanup') as 'setup' | 'main' | 'cleanup';

function flatten(n: PreNode, path: number[] = [], depth = 0): { node: PreNode; path: number[]; depth: number }[] {
  const out = [{ node: n, path, depth }];
  if (n.kind !== 'expr') n.children.forEach((c, i) => out.push(...flatten(c, [...path, i], depth + 1)));
  return out;
}

function Body(props: { initial: string; seq: SequenceDoc; scope: ExprScope; api: DialogApi<string> }) {
  const [tree, setTree] = useState<PreNode>(() => parsePrecondition(props.initial));
  const [sel, setSel] = useState<number[]>([]);
  const [stepSel, setStepSel] = useState<{ group: StepGroupName; id: string } | null>(null);
  const [clip, setClip] = useState<PreNode | null>(null);
  const rows = useMemo(() => flatten(tree), [tree]);
  const names = useMemo(() => {
    const m = new Map<string, string>();
    for (const g of STEP_GROUPS) for (const s of props.seq[groupKey(g)]) { m.set(s.id, s.name); m.set(s.name, s.name); }
    return m;
  }, [props.seq]);
  const selected = nodeAt(tree, sel);
  const add = (node: PreNode) => { const [t, p] = insertNode(tree, sel, node); setTree(t); setSel(p); };
  const addStep = (cond: StepCondition) => {
    if (!stepSel) return;
    const step = props.seq[groupKey(stepSel.group)].find((s) => s.id === stepSel.id);
    if (step) add({ kind: 'expr', text: stepConditionExpr(stepSel.group, step, cond) });
  };
  const editExpr = async () => {
    if (!selected || selected.kind !== 'expr') return;
    const r = await openExpressionBrowser(selected.text, props.scope);
    if (r !== undefined) setTree(replaceNode(tree, sel, { kind: 'expr', text: r }));
  };
  const noStep = stepSel ? false : 'Select a step first.';
  const menu = (e: React.MouseEvent) => openContextMenu(e, [
    { label: 'Copy', onClick: () => setClip(selected ?? null), disabled: selected ? false : 'Select a condition.' },
    { label: 'Paste', onClick: () => clip && add(structuredClone(clip)), disabled: clip ? false : 'Nothing copied.' },
    { label: 'Delete', onClick: () => { setTree(removeNode(tree, sel)); setSel([]); }, disabled: sel.length ? false : 'Select a condition.' },
    { separator: true },
    { label: 'Insert New Expression', onClick: () => add({ kind: 'expr', text: 'True' }) },
    { label: 'Insert AllOf', onClick: () => add({ kind: 'allOf', children: [] }) },
    { label: 'Insert AnyOf', onClick: () => add({ kind: 'anyOf', children: [] }) },
    { label: 'Change Group', onClick: () => setTree(toggleGroup(tree, sel)), disabled: selected && selected.kind !== 'expr' ? false : 'Select a group.' },
    { label: 'Ungroup', onClick: () => { setTree(ungroup(tree, sel)); setSel(sel.slice(0, -1)); }, disabled: selected && selected.kind !== 'expr' && sel.length ? false : 'Select a nested group.' },
    { label: 'Edit/View Expression', onClick: () => void editExpr(), disabled: selected?.kind === 'expr' ? false : 'Select an expression.' },
  ]);

  return (
    <DialogFrame title="Precondition Builder" wide tall onOk={() => props.api.close(toExpression(tree))} onCancel={() => props.api.close()} testId="precondition-builder">
      <div className="sqe-pb">
        <div className="sqe-pb-steps">
          <div className="sqe-eb-colhead">Insert Step Status</div>
          <div className="sqe-pb-steplist" role="listbox" aria-label="Steps">
            {STEP_GROUPS.map((g) => (
              <div key={g}>
                <div className="sqe-pb-group">{g}</div>
                {props.seq[groupKey(g)].map((s) => (
                  <button key={s.id} type="button" className={cx('sqe-list-item', stepSel?.id === s.id && 'is-active')} onClick={() => setStepSel({ group: g, id: s.id })}>{s.name}</button>
                ))}
              </div>
            ))}
          </div>
          <div className="sqe-pb-buttons">
            <Button small onClick={() => addStep('Passed')} disabled={noStep}>Insert Step Pass</Button>
            <Button small onClick={() => addStep('Failed')} disabled={noStep}>Insert Step Fail</Button>
            <Button small onClick={() => addStep('Error')} disabled={noStep}>Insert Step Error</Button>
            <Button small onClick={() => addStep('Executed')} disabled={noStep}>Insert Step Executed</Button>
          </div>
        </div>
        <div className="sqe-pb-tree">
          <div className="sqe-eb-colhead">Conditions</div>
          <div className="sqe-pb-nodes" role="tree" onContextMenu={menu}>
            {rows.map((r) => (
              <div
                key={r.path.join('.') || 'root'}
                role="treeitem"
                className={cx('sqe-pb-node', r.path.join('.') === sel.join('.') && 'is-selected', r.node.kind !== 'expr' && 'is-group')}
                style={{ paddingLeft: 6 + r.depth * 16 }}
                onClick={() => setSel(r.path)}
                onDoubleClick={() => void editExpr()}
                onContextMenu={() => setSel(r.path)}
              >
                {describeNode(r.node, (id) => names.get(id))}
              </div>
            ))}
          </div>
          <div className="sqe-pb-buttons">
            <Button small onClick={() => add({ kind: 'expr', text: 'True' })}>Insert New Expression</Button>
            <Button small onClick={() => add({ kind: 'allOf', children: [] })}>Insert AllOf</Button>
            <Button small onClick={() => add({ kind: 'anyOf', children: [] })}>Insert AnyOf</Button>
            <Button small onClick={() => { setTree(removeNode(tree, sel)); setSel([]); }} disabled={sel.length ? false : 'Select a condition.'}>Delete</Button>
          </div>
        </div>
      </div>
      <label className="sqe-field-label">Precondition Expression</label>
      <pre className="sqe-pb-expr">{toExpression(tree) || '(always run)'}</pre>
    </DialogFrame>
  );
}

export function openPreconditionBuilder(initial: string, seq: SequenceDoc, scope: ExprScope): Promise<string | undefined> {
  return openDialog<string>((api) => <Body initial={initial} seq={seq} scope={scope} api={api} />);
}
