// Property functions (NI "Property Expression Functions", NI docs: expr/<Name>.txt). They work on the
// PropertyObject tree only.
import { resolve, type PropertyObject } from '../../model/property';
import type { ExprValue } from '../contracts';
import { fail, isProp } from '../values';
import { str, type FnDef } from './types';

const STEP_GROUPS = new Set(['setup', 'main', 'cleanup']);

function tsId(p: PropertyObject): string | undefined {
  const ts = p.fields?.find((f) => f.name.toLowerCase() === 'ts');
  const id = ts?.fields?.find((f) => f.name.toLowerCase() === 'id');
  return typeof id?.value === 'string' ? id.value : undefined;
}

/**
 * Walks a Sequence or SequenceFile tree for steps: containers inside the Setup, Main and Cleanup arrays, or
 * any array element carrying TS.Id (TestStand's unique step id). References are not followed.
 */
export function findStepIn(
  root: PropertyObject,
  pred: (step: PropertyObject, group: string) => boolean,
): { step: PropertyObject; group: string } | undefined {
  const seen = new Set<PropertyObject>();
  const walk = (p: PropertyObject): { step: PropertyObject; group: string } | undefined => {
    if (seen.has(p)) return undefined;
    seen.add(p);
    if (p.kind === 'Array') {
      const isGroup = STEP_GROUPS.has(p.name.toLowerCase());
      for (const el of p.elements ?? []) {
        if (el.kind === 'Container' && (isGroup || tsId(el) !== undefined) && pred(el, isGroup ? p.name : '')) {
          return { step: el, group: isGroup ? p.name : '' };
        }
        const deeper = walk(el);
        if (deeper) return deeper;
      }
      return undefined;
    }
    for (const f of p.fields ?? []) {
      const hit = walk(f);
      if (hit) return hit;
    }
    return undefined;
  };
  return walk(root);
}

/** Step group display name ("Main"), capitalised as TestStand shows it. */
export function groupOf(group: string): string {
  const g = group.toLowerCase();
  return g === 'setup' ? 'Setup' : g === 'main' ? 'Main' : g === 'cleanup' ? 'Cleanup' : group;
}

const VALUE_TYPE: Record<string, number> = {
  Container: 0, String: 1, Path: 1, Expression: 1, Boolean: 2, Number: 3, Reference: 5, Array: 6, Enum: 7,
};

function scalarTypeName(p: { kind: string; typeName?: string; enumType?: string }): string {
  if (p.kind === 'Enum') return p.enumType ?? 'Enum';
  if (p.typeName) return p.typeName;
  return p.kind === 'Reference' ? 'Object Reference' : p.kind;
}

function numberDisplay(numRep?: string): string {
  return numRep === 'Int64' ? 'Number (64-bit Integer)' : numRep === 'UInt64' ? 'Number (Unsigned 64-bit Integer)' : 'Number';
}

/** A temporary property describing a value that is not in the tree (TypeOf(5)). */
function describeValue(v: ExprValue): PropertyObject {
  if (isProp(v)) return v;
  if (Array.isArray(v)) return { name: '', kind: 'Array', flags: 0, elementType: { kind: 'Number' } };
  switch (typeof v) {
    case 'number': return { name: '', kind: 'Number', flags: 0 };
    case 'bigint': return { name: '', kind: 'Number', numRep: 'Int64', flags: 0 };
    case 'string': return { name: '', kind: 'String', flags: 0 };
    case 'boolean': return { name: '', kind: 'Boolean', flags: 0 };
  }
  return { name: '', kind: 'Reference', flags: 0 };
}

export const PROPERTY_FUNCTIONS: FnDef[] = [
  {
    name: 'CommentOf', group: 'Property', min: 1, max: 1, sig: 'String CommentOf(PropertyObject propertyObject)',
    notes: 'The property\'s comment, or "".',
    impl: (a) => (a[0].prop() ?? fail('CommentOf() needs a property.')).comment ?? '',
  },
  {
    name: 'FindStep', group: 'Property', min: 2, max: 2, sig: 'Step FindStep(PropertyObject propertyObject, String uniqueStepId)',
    notes: 'Searches a Sequence or SequenceFile for the step whose TS.Id matches; returns the step or Nothing.',
    impl: (a, fx) => {
      const root = a[0].prop() ?? fail('FindStep() parameter 1 must be a Sequence or SequenceFile.');
      const id = str(fx, a, 1);
      return findStepIn(root, (s) => tsId(s) === id)?.step ?? null;
    },
  },
  {
    name: 'NameOf', group: 'Property', min: 1, max: 1, sig: 'String NameOf(PropertyObject propertyObject)',
    notes: 'The property\'s name; for array elements such as steps and sequences, the element name.',
    impl: (a) => (a[0].prop() ?? fail('NameOf() needs a property.')).name,
  },
  {
    name: 'PropertyExists', group: 'Property', min: 1, max: 1, sig: 'Boolean PropertyExists(String propertyName)',
    notes: 'True when the lookup string (for example "Locals.x" or "Step.Result.Error.Code") resolves in the current context.',
    impl: (a, fx) => {
      const lookup = str(fx, a, 0).trim();
      if (!lookup) return false;
      try {
        return resolve(fx.ctx, lookup) !== undefined;
      } catch {
        return false;
      }
    },
  },
  {
    name: 'TypeOf', group: 'Property', min: 1, max: 5, out: [1, 2, 3, 4],
    sig: 'String TypeOf(PropertyObject propertyObject, [Out] [String typeDisplayName], [Out] [PropertyValueTypes propertyValueType], [Out] [Boolean isArray], [Out] [String namedType])',
    notes: 'Type name: the named type if any, else Number, String, Boolean, Object Reference or Container; arrays report their element type with isArray=True. propertyValueType uses PropValType codes (Container 0, String 1, Boolean 2, Number 3, Reference 5, Array 6, Enum 7).',
    impl: (a) => {
      const p = a[0].prop() ?? describeValue(a[0].value());
      const isArray = p.kind === 'Array';
      const el = isArray ? p.elementType ?? { kind: 'Number' as const } : p;
      const name = scalarTypeName(el as PropertyObject);
      const base = el.kind === 'Number' && !el.typeName ? numberDisplay(el.numRep) : name;
      const display = isArray ? `Array of ${base}` : base;
      a[1]?.set(display);
      a[2]?.set(VALUE_TYPE[p.kind] ?? 0);
      a[3]?.set(isArray);
      // Path and Expression are standard named data types (NI "Using Standard Named Data Types").
      a[4]?.set(p.typeName ?? (p.kind === 'Enum' ? p.enumType ?? '' : p.kind === 'Path' || p.kind === 'Expression' ? p.kind : ''));
      return name;
    },
  },
];
