// Expression syntax tree. Every node carries its source span so run-time and check-time errors can point
// at the exact characters.

interface Span { start: number; end: number }

export type Node =
  | (Span & { type: 'num'; value: number | bigint; suffix?: 'i64' | 'ui64' })
  | (Span & { type: 'str'; value: string })
  | (Span & { type: 'bool'; value: boolean })
  | (Span & { type: 'nothing' })
  /** Named numeric constants: PI, NAN, IND, INF and the ts* colour constants. */
  | (Span & { type: 'const'; name: string; value: number })
  | (Span & { type: 'array'; elements: Node[] })
  /** A root name: Locals, Parameters, FileGlobals, StationGlobals, Step, RunState, ThisContext, Enums ... */
  | (Span & { type: 'ident'; name: string })
  /** `obj.name` or `obj->name`. */
  | (Span & { type: 'member'; object: Node; name: string; nameStart: number; arrow: boolean })
  /** `obj[i]`, `obj[i][j]`, `obj[i, j]`, `obj["name"]`, `obj[1..3]`. Consecutive brackets merge into one node. */
  | (Span & { type: 'index'; object: Node; indices: Node[] })
  | (Span & { type: 'call'; name: string; nameEnd: number; args: Node[] })
  | (Span & { type: 'method'; object: Node; name: string; nameStart: number; args: Node[] })
  | (Span & { type: 'directive'; name: string; args: Node[] })
  | (Span & { type: 'unary'; op: string; operand: Node })
  /** `++x`, `--x`, `x++`, `x--`. */
  | (Span & { type: 'update'; op: '++' | '--'; prefix: boolean; target: Node })
  | (Span & { type: 'binary'; op: string; left: Node; right: Node })
  | (Span & { type: 'range'; lo: Node; hi: Node })
  | (Span & { type: 'cond'; test: Node; then: Node; else: Node })
  | (Span & { type: 'assign'; op: string; target: Node; value: Node })
  | (Span & { type: 'seq'; exprs: Node[] })
  | (Span & { type: 'empty' });

export type NodeOf<T extends Node['type']> = Extract<Node, { type: T }>;

/** Nodes that name a property and so can be written. */
export const isLValue = (n: Node): boolean =>
  n.type === 'ident' || n.type === 'member' || n.type === 'index' || (n.type === 'unary' && n.op === '*');
