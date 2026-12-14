// Flow control behaviours (Task 18): If, Else If, Else, For, For Each, While, Do While, Break, Continue,
// Select, Case, Goto, End. They steer the group runner through StepExec.flow (jump, re-entry marks and
// per-invocation state keyed by step index). Loop heads are re-entered from their End: a fresh arrival
// (re)initialises the loop, a re-entry increments and re-tests it. Block steps of other lanes that loop
// (Sweep Loop, Stream Loop...) implement StepBehavior.loop; End drives their next/end here.
import { field, parseLookup, resolve, type PropertyObject } from '../../shared/model/property';
import { FLOW_PROPS } from '../../shared/steps/contracts';
import type { ExprValue } from '../../shared/expr/contracts';
import type { StepBehavior, StepExec } from '../contracts';
import type { BlockInfo } from '../flow-blocks';
import { isLoopType } from '../flow-blocks';
import { storeValue } from '../context';
import { exprApi } from '../expr/index';
import { RuntimeError } from '../step-actions';

interface Flow {
  steps: StepExec['step'][]; index: number; blocks: BlockInfo; state: Map<number, unknown>; reentry: boolean;
  jump(n: number): void; markReentry(i: number): void;
}
const fl = (sx: StepExec): Flow => {
  const f = sx.flow as Partial<Flow> | undefined;
  if (!f?.blocks || !f.state || !f.jump || !f.markReentry) throw new RuntimeError('Flow control needs the engine flow context.');
  return f as Flow;
};
const prop = (sx: StepExec, name: string): string => {
  const v = field(sx.stepProps, name)?.value;
  return v === undefined || v === null ? '' : String(v);
};
const cond = (sx: StepExec, name: string = FLOW_PROPS.condition): boolean => {
  const e = prop(sx, name);
  return exprApi().evaluateBool(e, sx.ctx, sx.env);
};
/** Index after the block an opener starts (past its End; the group's end when unterminated). */
const after = (f: Flow, opener: number) => (f.blocks.endOf[opener] >= 0 ? f.blocks.endOf[opener] + 1 : f.steps.length);
const endIdx = (f: Flow, opener: number) => (f.blocks.endOf[opener] >= 0 ? f.blocks.endOf[opener] : f.steps.length);

interface LoopBehState { loopBehavior?: StepBehavior; sx?: StepExec }
const isBehaviorLoop = (f: Flow, i: number) => !!(f.state.get(i) as LoopBehState | undefined)?.loopBehavior?.loop;

function setLookup(sx: StepExec, lookup: string, v: ExprValue): void {
  if (!lookup.trim()) return;
  let p: PropertyObject | undefined;
  try { p = resolve(sx.ctx, parseLookup(lookup)); } catch { p = undefined; }
  if (!p) throw new RuntimeError(`Unknown variable or property "${lookup}".`);
  storeValue(p, v);
}

function exitLoop(f: Flow, opener: number): void {
  f.state.delete(opener);
  f.jump(after(f, opener));
}

const done = (sx: StepExec) => sx.setStatus('Done');

const IF: StepBehavior = {
  type: 'If',
  run(sx) {
    const f = fl(sx);
    const taken = cond(sx);
    f.state.set(f.index, { taken });
    if (!taken) f.jump(f.blocks.nextBranch[f.index] >= 0 ? f.blocks.nextBranch[f.index] : f.steps.length);
    done(sx);
  },
};

const ELSE_IF: StepBehavior = {
  type: 'ElseIf',
  run(sx) {
    const f = fl(sx);
    const head = f.blocks.chainHead[f.index];
    const st = (f.state.get(head) as { taken?: boolean } | undefined) ?? {};
    if (st.taken) { f.jump(endIdx(f, head)); done(sx); return; }
    if (cond(sx)) f.state.set(head, { taken: true });
    else f.jump(f.blocks.nextBranch[f.index] >= 0 ? f.blocks.nextBranch[f.index] : f.steps.length);
    done(sx);
  },
};

const ELSE: StepBehavior = {
  type: 'Else',
  run(sx) {
    const f = fl(sx);
    const head = f.blocks.chainHead[f.index];
    const st = (f.state.get(head) as { taken?: boolean } | undefined) ?? {};
    if (st.taken) f.jump(endIdx(f, head));
    else f.state.set(head, { taken: true });
    done(sx);
  },
};

interface ForState { count: number }
const FOR: StepBehavior = {
  type: 'For',
  run(sx) {
    const f = fl(sx);
    const custom = Boolean(field(sx.stepProps, FLOW_PROPS.useCustomLoop)?.value);
    let st = f.state.get(f.index) as ForState | undefined;
    const loopVar = prop(sx, FLOW_PROPS.loopVariable);
    if (!f.reentry || !st) {
      st = { count: 0 };
      if (custom) { const init = prop(sx, FLOW_PROPS.init); if (init.trim()) sx.evaluate(init); }
      else if (loopVar.trim()) trySet(sx, loopVar, 0);
    } else {
      st.count++;
      if (custom) { const inc = prop(sx, FLOW_PROPS.increment); if (inc.trim()) sx.evaluate(inc); }
      else if (loopVar.trim()) trySet(sx, loopVar, st.count);
    }
    const go = custom ? cond(sx) : st.count < Number(field(sx.stepProps, FLOW_PROPS.numLoops)?.value ?? 0);
    if (go) f.state.set(f.index, st); else exitLoop(f, f.index);
    done(sx);
  },
};

/** The fixed-count For loop's variable is optional: missing variables just count internally. */
function trySet(sx: StepExec, lookup: string, v: number): void {
  try { setLookup(sx, lookup, v); } catch { /* no loop variable */ }
}

interface ForEachState { items: ExprValue[]; offset: number }
function itemsOf(v: ExprValue): ExprValue[] {
  if (Array.isArray(v)) return v;
  if (v && typeof v === 'object' && (v as PropertyObject).kind === 'Array') {
    return ((v as PropertyObject).elements ?? []).map((e) => (e.kind === 'Container' || e.kind === 'Array' ? e : (e.value ?? null)));
  }
  throw new RuntimeError('For Each needs an array.');
}
const FOR_EACH: StepBehavior = {
  type: 'ForEach',
  run(sx) {
    const f = fl(sx);
    let st = f.state.get(f.index) as ForEachState | undefined;
    if (!f.reentry || !st) st = { items: itemsOf(sx.evaluate(prop(sx, FLOW_PROPS.arrayExpr))), offset: 0 };
    else st.offset++;
    if (st.offset < st.items.length) {
      setLookup(sx, prop(sx, FLOW_PROPS.iterationVariable), st.items[st.offset]);
      const off = prop(sx, FLOW_PROPS.offsetVariable);
      if (off.trim()) setLookup(sx, off, st.offset);
      f.state.set(f.index, st);
    } else exitLoop(f, f.index);
    done(sx);
  },
};

const WHILE: StepBehavior = {
  type: 'While',
  run(sx) {
    const f = fl(sx);
    if (cond(sx)) f.state.set(f.index, { active: true }); else exitLoop(f, f.index);
    done(sx);
  },
};

const DO_WHILE: StepBehavior = {
  type: 'DoWhile',
  run(sx) {
    const f = fl(sx);
    // The first pass runs the block; the condition is tested on each return from End.
    if (!f.reentry || cond(sx)) f.state.set(f.index, { active: true }); else exitLoop(f, f.index);
    done(sx);
  },
};

/** Innermost enclosing loop (built-in or a block step that loops) or Case of a step. */
function enclosing(f: Flow, i: number, withCase: boolean): number {
  let p = f.blocks.parent[i];
  while (p >= 0) {
    const t = f.steps[p].type;
    if (isLoopType(t) || isBehaviorLoop(f, p) || (withCase && t === 'Case')) return p;
    p = f.blocks.parent[p];
  }
  return -1;
}

const BREAK: StepBehavior = {
  type: 'Break',
  async run(sx) {
    const f = fl(sx);
    const p = enclosing(f, f.index, true);
    if (p >= 0) {
      if (f.steps[p].type === 'Case') {
        const sel = f.blocks.parent[p];
        f.jump(sel >= 0 ? endIdx(f, sel) : after(f, p));
      } else {
        const st = f.state.get(p) as LoopBehState | undefined;
        if (st?.loopBehavior?.loop && st.sx) await st.loopBehavior.loop.end(st.sx, 'break');
        exitLoop(f, p);
      }
    }
    done(sx);
  },
};

const CONTINUE: StepBehavior = {
  type: 'Continue',
  run(sx) {
    const f = fl(sx);
    const p = enclosing(f, f.index, false);
    if (p >= 0) {
      if (isBehaviorLoop(f, p)) f.jump(endIdx(f, p));
      else { f.markReentry(p); f.jump(p); }
    }
    done(sx);
  },
};

const SELECT: StepBehavior = {
  type: 'Select',
  run(sx) {
    const f = fl(sx);
    const item = sx.evaluate(prop(sx, FLOW_PROPS.item));
    let chosen = -1;
    let dflt = -1;
    for (const c of f.blocks.cases.get(f.index) ?? []) {
      const cp = f.steps[c].props;
      if (field(cp, FLOW_PROPS.isDefault)?.value) { if (dflt < 0) dflt = c; continue; }
      const e = String(field(cp, FLOW_PROPS.item)?.value ?? '');
      if (!e.trim()) continue;
      // A Case may list several values separated by commas (an array literal also works).
      const v = exprApi().evaluate(`{${e}}`, sx.ctx, sx.env);
      const vals = Array.isArray(v) ? v : [v];
      if (vals.some((x) => same(x, item))) { chosen = c; break; }
    }
    const target = chosen >= 0 ? chosen : dflt;
    f.state.set(f.index, { chosen: target });
    f.jump(target >= 0 ? target : endIdx(f, f.index));
    done(sx);
  },
};

function same(a: ExprValue, b: ExprValue): boolean {
  const s = (v: ExprValue) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as PropertyObject).value ?? null : v);
  const x = s(a); const y = s(b);
  if (typeof x === 'string' || typeof y === 'string') return String(x) === String(y);
  return Number(x) === Number(y);
}

const CASE: StepBehavior = { type: 'Case', run: (sx) => done(sx) };

const GOTO: StepBehavior = {
  type: 'Goto',
  run(sx) {
    const f = fl(sx);
    const target = prop(sx, FLOW_PROPS.target);
    const i = f.steps.findIndex((s) => s.id === target || (!target.startsWith('ID#:') && s.name === target));
    if (i < 0) throw new RuntimeError(`Goto destination "${target}" is not in this step group.`);
    f.jump(i);
    done(sx);
  },
};

const END: StepBehavior = {
  type: 'End',
  async run(sx) {
    const f = fl(sx);
    const o = f.blocks.openerOf[f.index];
    done(sx);
    if (o < 0) return;
    const t = f.steps[o].type;
    const st = f.state.get(o) as LoopBehState | undefined;
    if (st?.loopBehavior?.loop && st.sx) {
      if (await st.loopBehavior.loop.next(st.sx)) f.jump(o + 1);
      else { f.state.delete(o); await st.loopBehavior.loop.end(st.sx, 'complete'); }
      return;
    }
    if (isLoopType(t)) { f.markReentry(o); f.jump(o); return; }
    if (t === 'Case') {
      const sel = f.blocks.parent[o];
      if (sel >= 0) f.jump(endIdx(f, sel));
    }
  },
};

export const flowBehaviors: StepBehavior[] = [IF, ELSE_IF, ELSE, FOR, FOR_EACH, WHILE, DO_WHILE, BREAK, CONTINUE, SELECT, CASE, GOTO, END];
