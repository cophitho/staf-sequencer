// Precondition Builder model: a precondition is an AllOf / AnyOf tree of conditions, written back as a
// TestStand expression. Step references use unique ids, as TestStand does for preconditions.
import type { StepDoc, StepGroupName } from '../../shared/model/doc';

export type PreNode =
  | { kind: 'allOf' | 'anyOf'; children: PreNode[] }
  | { kind: 'expr'; text: string };

export type StepCondition = 'Passed' | 'Failed' | 'Error' | 'Executed' | 'Status';

/** Splits a call's argument list on top-level commas, honouring quotes and brackets. */
export function splitArgs(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"') {
      let j = i + 1;
      while (j < s.length && s[j] !== '"') j += s[j] === '\\' ? 2 : 1;
      cur += s.slice(i, j + 1);
      i = j;
      continue;
    }
    if (c === '(' || c === '[' || c === '{') depth++;
    if (c === ')' || c === ']' || c === '}') depth--;
    if (c === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Returns the inner text when `s` is exactly one call of `fn` (case-insensitive), else null. */
function callBody(s: string, fn: string): string | null {
  const t = s.trim();
  if (!t.toLowerCase().startsWith(fn.toLowerCase() + '(') || !t.endsWith(')')) return null;
  let depth = 0;
  for (let i = fn.length; i < t.length; i++) {
    const c = t[i];
    if (c === '"') { i++; while (i < t.length && t[i] !== '"') i += t[i] === '\\' ? 2 : 1; continue; }
    if (c === '(') depth++;
    if (c === ')') { depth--; if (depth === 0 && i !== t.length - 1) return null; }
  }
  return t.slice(fn.length + 1, -1);
}

function parseNode(s: string): PreNode {
  const all = callBody(s, 'AllOf');
  if (all !== null) return { kind: 'allOf', children: splitArgs(all).map(parseNode) };
  const any = callBody(s, 'AnyOf');
  if (any !== null) return { kind: 'anyOf', children: splitArgs(any).map(parseNode) };
  return { kind: 'expr', text: s.trim() };
}

/** Parses a precondition into a tree whose root is always a group. '' is an empty AllOf. */
export function parsePrecondition(text: string): PreNode {
  if (!text.trim()) return { kind: 'allOf', children: [] };
  const n = parseNode(text);
  return n.kind === 'expr' ? { kind: 'allOf', children: [n] } : n;
}

export function toExpression(node: PreNode, root = true): string {
  if (node.kind === 'expr') return node.text;
  const parts = node.children.map((c) => toExpression(c, false)).filter(Boolean);
  if (root && node.kind === 'allOf' && parts.length <= 1) return parts[0] ?? '';
  return `${node.kind === 'allOf' ? 'AllOf' : 'AnyOf'}(${parts.join(', ')})`;
}

/** `RunState.Sequence.Main["ID#:..."]`, the reference TestStand writes for a step. */
export function stepRef(group: StepGroupName, step: Pick<StepDoc, 'id' | 'name'>, byId = true): string {
  return `RunState.Sequence.${group}["${byId ? step.id : step.name}"]`;
}

export function stepConditionExpr(group: StepGroupName, step: Pick<StepDoc, 'id' | 'name'>, cond: StepCondition): string {
  const r = stepRef(group, step);
  switch (cond) {
    case 'Passed': return `${r}.Result.Status == "Passed"`;
    case 'Failed': return `${r}.Result.Status == "Failed"`;
    case 'Error': return `${r}.Result.Error.Occurred == True`;
    case 'Executed': return `${r}.Result.Status != ""`;
    case 'Status': return `${r}.Result.Status == ""`;
  }
}

/** Human label for a node in the builder tree; names steps when the id resolves. */
export function describeNode(node: PreNode, stepName: (id: string) => string | undefined): string {
  if (node.kind !== 'expr') return node.kind === 'allOf' ? 'AllOf (all conditions true)' : 'AnyOf (any condition true)';
  const m = /^RunState\.Sequence\.(Setup|Main|Cleanup)\["([^"]+)"\]\.Result\.(Status|Error\.Occurred)\s*(==|!=)\s*(.+)$/.exec(node.text);
  if (!m) return node.text;
  const name = stepName(m[2]) ?? m[2];
  if (m[3] === 'Error.Occurred') return `Step '${name}' has an error`;
  if (m[4] === '!=' && m[5] === '""') return `Step '${name}' executed`;
  const v = m[5].replace(/"/g, '');
  return `Step '${name}' ${v === 'Passed' ? 'passed' : v === 'Failed' ? 'failed' : `status is "${v}"`}`;
}

// ---- tree editing (paths are child-index arrays from the root) ------------------------------------

export function nodeAt(root: PreNode, path: number[]): PreNode | undefined {
  let cur: PreNode | undefined = root;
  for (const i of path) cur = cur && cur.kind !== 'expr' ? cur.children[i] : undefined;
  return cur;
}

function mapAt(root: PreNode, path: number[], fn: (n: PreNode) => PreNode | null): PreNode {
  if (path.length === 0) return fn(root) ?? root;
  if (root.kind === 'expr') return root;
  const [i, ...rest] = path;
  const children = [...root.children];
  if (rest.length === 0) {
    const r = fn(children[i]);
    if (r === null) children.splice(i, 1); else children[i] = r;
  } else children[i] = mapAt(children[i], rest, fn);
  return { ...root, children };
}

/** Inserts `node` into the group at `path` (or after the expression at `path`). Returns [tree, newPath]. */
export function insertNode(root: PreNode, path: number[], node: PreNode): [PreNode, number[]] {
  const target = nodeAt(root, path);
  if (target && target.kind !== 'expr') {
    const tree = mapAt(root, path, (g) => (g.kind === 'expr' ? g : { ...g, children: [...g.children, node] }));
    return [tree, [...path, target.children.length]];
  }
  const parent = path.slice(0, -1);
  const at = (path[path.length - 1] ?? -1) + 1;
  const tree = mapAt(root, parent, (g) => {
    if (g.kind === 'expr') return g;
    const children = [...g.children];
    children.splice(at, 0, node);
    return { ...g, children };
  });
  return [tree, [...parent, at]];
}

export function removeNode(root: PreNode, path: number[]): PreNode {
  if (path.length === 0) return { kind: 'allOf', children: [] };
  return mapAt(root, path, () => null);
}

export function replaceNode(root: PreNode, path: number[], node: PreNode): PreNode {
  return mapAt(root, path, () => node);
}

/** Change Group: flips AllOf and AnyOf. */
export function toggleGroup(root: PreNode, path: number[]): PreNode {
  return mapAt(root, path, (g) => (g.kind === 'allOf' ? { ...g, kind: 'anyOf' } : g.kind === 'anyOf' ? { ...g, kind: 'allOf' } : g));
}

/** Ungroup: replaces a group with its children in its parent. */
export function ungroup(root: PreNode, path: number[]): PreNode {
  const g = nodeAt(root, path);
  if (!g || g.kind === 'expr' || path.length === 0) return root;
  const parent = path.slice(0, -1);
  const i = path[path.length - 1];
  return mapAt(root, parent, (p) => {
    if (p.kind === 'expr') return p;
    const children = [...p.children];
    children.splice(i, 1, ...g.children);
    return { ...p, children };
  });
}
