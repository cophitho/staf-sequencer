// Edit-time checking: syntax errors, unknown functions, argument counts, output parameters that are not
// properties, assignments to non-properties, and (when a context shape is given) unknown variables.
// #NoValidation(expr) and a bare #NoValidation suppress everything except syntax errors (NI #NoValidation page).
import { field, type PropertyObject } from '../model/property';
import { isLValue, type Node } from './ast';
import { ExprError, type ExprDiagnostic } from './contracts';
import { arityMessage } from './evaluator';
import { FUNCTIONS } from './functions';
import { parse } from './parser';

export function check(source: string, ctx?: PropertyObject): ExprDiagnostic[] {
  let parsed;
  try {
    parsed = parse(source);
  } catch (e) {
    if (e instanceof ExprError) {
      const start = Math.min(e.start, source.length);
      return [{ message: e.message, start, end: Math.max(start, Math.min(e.end, source.length)), severity: 'error' }];
    }
    return [{ message: String(e), start: 0, end: source.length, severity: 'error' }];
  }
  const diags: ExprDiagnostic[] = [];
  const add = (message: string, start: number, end: number, severity: 'error' | 'warning' = 'error') =>
    diags.push({ message, start, end: Math.min(Math.max(end, start + 1), source.length), severity });

  /** Static resolution of a lookup against the context shape; undefined when it cannot be known. */
  const shape = (n: Node): PropertyObject | undefined => {
    if (!ctx) return undefined;
    if (n.type === 'ident') return field(ctx, n.name);
    if (n.type === 'member') {
      const base = shape(n.object);
      if (!base || base.kind !== 'Container') return undefined;
      return field(base, n.name) ?? (n.name.toLowerCase() === 'attributes' ? base.attributes : undefined);
    }
    if (n.type === 'index' && n.indices.length === 1 && n.indices[0].type === 'str') {
      const base = shape(n.object);
      if (!base || base.kind !== 'Container') return undefined;
      return field(base, n.indices[0].value);
    }
    return undefined;
  };

  const walk = (n: Node, quiet: boolean, inIndex = false): void => {
    const err = (msg: string, s = n.start, e = n.end, sev: 'error' | 'warning' = 'error') => { if (!quiet) add(msg, s, e, sev); };
    switch (n.type) {
      case 'call': {
        const def = FUNCTIONS.get(n.name.toLowerCase());
        if (!def) err(`Unknown function '${n.name}'.`, n.start, n.nameEnd);
        else {
          if (n.args.length < def.min || n.args.length > def.max) err(arityMessage(def.name, def.min, def.max, n.args.length));
          for (const k of def.out ?? []) {
            const a = n.args[k];
            if (a && !isLValue(a)) err(`${def.name}() parameter ${k + 1} is an output: pass a variable or property.`, a.start, a.end);
          }
        }
        // #NoValidation written as a function call still switches checking off for its argument.
        const off = quiet || n.name.toLowerCase() === 'novalidation';
        n.args.forEach((a) => walk(a, off));
        return;
      }
      case 'directive':
        if (n.name.toLowerCase() !== 'novalidation') err(`Unknown directive '#${n.name}'.`);
        n.args.forEach((a) => walk(a, true));
        return;
      case 'assign': case 'update': {
        const target = n.type === 'assign' ? n.target : n.target;
        if (!isLValue(target)) err('The left side of an assignment must be a variable or property.', target.start, target.end);
        walk(target, quiet);
        if (n.type === 'assign') walk(n.value, quiet);
        return;
      }
      case 'ident':
        if (ctx && !field(ctx, n.name) && n.name.toLowerCase() !== 'enums') err(`Unknown variable or property name '${n.name}'.`);
        return;
      case 'member': {
        walk(n.object, quiet);
        const base = shape(n.object);
        if (base && base.kind === 'Container' && base.typeName !== 'Dictionary' && !shape(n)) {
          err(`Unknown property '${n.name}'.`, n.nameStart, n.end, 'warning');
        }
        return;
      }
      case 'index':
        walk(n.object, quiet);
        n.indices.forEach((i) => walk(i, quiet, true));
        return;
      case 'range':
        if (!inIndex) err('The range operator (..) is valid only inside array brackets.');
        walk(n.lo, quiet);
        walk(n.hi, quiet);
        return;
      case 'method':
        walk(n.object, quiet);
        n.args.forEach((a) => walk(a, quiet));
        return;
      case 'unary': walk(n.operand, quiet); return;
      case 'binary': walk(n.left, quiet); walk(n.right, quiet); return;
      case 'cond': walk(n.test, quiet); walk(n.then, quiet); walk(n.else, quiet); return;
      case 'seq': n.exprs.forEach((e) => walk(e, quiet)); return;
      case 'array': n.elements.forEach((e) => walk(e, quiet)); return;
      default: return;
    }
  };
  walk(parsed.ast, false);
  const from = parsed.noValidationFrom;
  return from === undefined ? diags : diags.filter((d) => d.start < from);
}
