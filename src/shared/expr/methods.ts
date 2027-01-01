// The PropertyObject API calls that expressions commonly make (`Locals.Exists("x", 0)`,
// `ThisContext.AsPropertyObject().GetValNumber("Locals.n", 0)`). Anything else goes to env.callMethod.
import { field, numElements, resolve, type PropertyObject } from '../model/property';
import type { ExprValue } from './contracts';
import type { Evaluator } from './evaluator';
import { assignInto, propFromExprValue } from './evaluator';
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
    case 'containskey': {
      if (obj.kind !== 'Container') return fail(`ContainsKey() needs a container or dictionary, found ${typeLabel(obj)}.`);
      const key = valueToString(args[0]?.value() ?? '');
      return done(field(obj, key) !== undefined);
    }
    case 'getvalue': {
      if (obj.kind !== 'Container') return fail(`GetValue() needs a container or dictionary, found ${typeLabel(obj)}.`);
      if (args.length < 1) return fail('GetValue() needs a key argument.');
      const key = valueToString(args[0].value());
      const hit = field(obj, key);
      if (hit) return done(readProp(hit));
      if (args.length >= 2) return done(args[1].value());
      return fail(`Key "${key}" not found in '${obj.name}'.`);
    }
    case 'setvalue': {
      if (obj.kind !== 'Container') return fail(`SetValue() needs a container or dictionary, found ${typeLabel(obj)}.`);
      if (obj.typeName && obj.typeName !== 'Dictionary') return fail(`SetValue() cannot add keys to typed container '${obj.name}' (${obj.typeName}).`);
      if (args.length < 2) return fail('SetValue() needs a key and a value argument.');
      const key = valueToString(args[0].value());
      const val = args[1].value();
      ev.checkWritable(obj, obj.name);
      const fields = (obj.fields ??= []);
      const existing = field(obj, key);
      if (existing) {
        ev.checkWritable(existing, `${obj.name}["${existing.name}"]`);
        const inferred = propFromExprValue(existing.name, val);
        if (obj.typeName === 'Dictionary' && existing.kind !== inferred.kind) {
          const idx = fields.indexOf(existing);
          if (idx >= 0) fields[idx] = inferred;
        } else {
          assignInto(existing, val, `${obj.name}["${existing.name}"]`, ev.env);
        }
      } else {
        fields.push(propFromExprValue(key, val));
      }
      return done(val);
    }
    case 'remove': {
      if (obj.kind !== 'Container') return fail(`Remove() needs a container or dictionary, found ${typeLabel(obj)}.`);
      if (obj.typeName && obj.typeName !== 'Dictionary') return fail(`Remove() cannot remove keys from typed container '${obj.name}' (${obj.typeName}).`);
      if (args.length < 1) return fail('Remove() needs a key argument.');
      const key = valueToString(args[0].value());
      ev.checkWritable(obj, obj.name);
      const fields = obj.fields ?? [];
      const idx = fields.findIndex((f) => f.name.toLowerCase() === key.toLowerCase());
      if (idx < 0) return done(false);
      fields.splice(idx, 1);
      return done(true);
    }
    case 'keys':
      if (obj.kind !== 'Container') return fail(`Keys() needs a container or dictionary, found ${typeLabel(obj)}.`);
      return done((obj.fields ?? []).map((f) => f.name));
    case 'count':
      if (obj.kind === 'Container') return done(obj.fields?.length ?? 0);
      if (obj.kind === 'Array') return done(numElements(obj));
      return fail(`Count() needs a container, dictionary, or array, found ${typeLabel(obj)}.`);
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
