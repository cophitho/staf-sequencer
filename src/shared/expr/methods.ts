// The PropertyObject API calls that expressions commonly make (`Locals.Exists("x", 0)`,
// `ThisContext.AsPropertyObject().GetValNumber("Locals.n", 0)`). Anything else goes to env.callMethod.
import { numElements, resolve, type PropertyObject } from '../model/property';
import type { ExprValue } from './contracts';
import type { Evaluator } from './evaluator';
import { assignInto } from './evaluator';
import type { Arg } from './functions/types';
import { fail, readProp, toFloat64, toInteger64, typeLabel, valueToString } from './values';

function target(obj: PropertyObject, args: Arg[], method: string): PropertyObject {
  const lookup = args[0]?.value();
  if (typeof lookup !== 'string') return fail(`${method}() needs a lookup string as its first argument.`);
  const p = lookup === '' ? obj : resolve(obj, lookup);
  if (!p) return fail(`Unknown property "${lookup}".`);
  return p;
}

export function callPropertyMethod(obj: PropertyObject, name: string, args: Arg[], ev: Evaluator): { handled: boolean; value: ExprValue } {
  const m = name.toLowerCase();
  const done = (value: ExprValue) => ({ handled: true, value });
  switch (m) {
    case 'aspropertyobject': return done(obj);
    case 'exists': {
      const lookup = args[0]?.value();
      if (typeof lookup !== 'string') return fail('Exists() needs a lookup string.');
      try { return done(lookup === '' || resolve(obj, lookup) !== undefined); } catch { return done(false); }
    }
    case 'getnumelements':
      if (obj.kind !== 'Array') return fail(`GetNumElements() needs an array, found ${typeLabel(obj)}.`);
      return done(numElements(obj));
    case 'getvalnumber': return done(toFloat64(readProp(target(obj, args, name))));
    case 'getvalinteger64': return done(toInteger64(readProp(target(obj, args, name)), 'Int64'));
    case 'getvalunsignedinteger64': return done(toInteger64(readProp(target(obj, args, name)), 'UInt64'));
    case 'getvalstring': return done(valueToString(readProp(target(obj, args, name))));
    case 'getvalboolean': {
      const v = readProp(target(obj, args, name));
      return done(typeof v === 'boolean' ? v : v !== 0 && v !== 0n && v !== '' && v !== null);
    }
    case 'getvalvariant': return done(readProp(target(obj, args, name)));
    case 'setvalnumber': case 'setvalstring': case 'setvalboolean': case 'setvalinteger64': case 'setvalunsignedinteger64': case 'setvalvariant': {
      const p = target(obj, args, name);
      if (!args[2]) return fail(`${name}() needs a value as its third argument.`);
      ev.checkWritable(p, p.name);
      assignInto(p, args[2].value(), p.name, ev.env);
      return done(null);
    }
  }
  return { handled: false, value: null };
}
