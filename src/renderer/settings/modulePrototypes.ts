// Pure helpers translating reflected .NET member prototypes and native C/C++ DLL function
// declarations into readable dropdown labels and populated ModuleCall objects.
import type { DllFunctionInfo, DotNetMemberInfo } from '../../shared/ipc/editor';
import type { ModuleCall, ModuleParam } from '../../shared/model/doc';

export function shortTypeName(full: string | undefined): string {
  if (!full) return 'void';
  const map: Record<string, string> = {
    'System.Void': 'void',
    'System.Boolean': 'bool',
    'System.Byte': 'byte',
    'System.SByte': 'sbyte',
    'System.Int16': 'short',
    'System.UInt16': 'ushort',
    'System.Int32': 'int',
    'System.UInt32': 'uint',
    'System.Int64': 'long',
    'System.UInt64': 'ulong',
    'System.Single': 'float',
    'System.Double': 'double',
    'System.Decimal': 'decimal',
    'System.String': 'string',
    'System.Char': 'char',
    'System.Object': 'object',
  };
  if (map[full]) return map[full];
  const idx = full.lastIndexOf('.');
  return idx >= 0 ? full.slice(idx + 1) : full;
}

export function shortClassName(className: string): string {
  const parts = className.split(/[.+]/);
  return parts[parts.length - 1] || className;
}

export function formatDotNetMemberLabel(m: DotNetMemberInfo, className: string, access?: 'get' | 'set'): string {
  if (m.kind === 'constructor') {
    const ps = (m.params ?? []).map((p) => `${p.direction !== 'in' ? `${p.direction} ` : ''}${shortTypeName(p.type)} ${p.name}`).join(', ');
    return `${shortClassName(className)}(${ps})  [Create Object]`;
  }
  if (m.kind === 'method') {
    const ps = (m.params ?? []).map((p) => `${p.direction !== 'in' ? `${p.direction} ` : ''}${shortTypeName(p.type)} ${p.name}`).join(', ');
    const ret = shortTypeName(m.returnType);
    return `${m.name}(${ps}) -> ${ret}${m.isStatic ? '  (static)' : ''}`;
  }
  const tag = m.kind === 'field' ? 'field' : '';
  const verb = access ?? 'get';
  const stat = m.isStatic ? '  (static)' : '';
  const prefix = tag ? `${verb} ${tag}` : verb;
  return `${m.name}  [${prefix}: ${shortTypeName(m.type)}]${stat}`;
}

export function formatDllFunctionLabel(fn: DllFunctionInfo): string {
  if (!fn.fromHeader) return `${fn.name}  (PE export)`;
  const ps = fn.params
    .filter((p) => p.direction !== 'return')
    .map((p) => `${p.type} ${p.name}`)
    .join(', ');
  return `${fn.returnType} ${fn.name}(${ps})  [${fn.convention}]`;
}

function existingValue(params: ModuleParam[], name: string): string {
  const low = name.toLowerCase();
  const hit = params.find((p) => p.name.toLowerCase() === low);
  return hit?.valueExpr ?? '';
}

export function applyDotNetInvocation(
  current: ModuleCall,
  className: string,
  m: DotNetMemberInfo,
  access?: 'get' | 'set',
): ModuleCall {
  const prev = current.params ?? [];
  const nextParams: ModuleParam[] = [];
  let memberKind: string = m.kind;
  let effectiveAccess: 'get' | 'set' | undefined;
  let callType: string;

  if (m.kind === 'constructor') {
    callType = 'Create Object';
    for (const p of m.params ?? []) {
      nextParams.push({
        name: p.name || 'arg',
        valueExpr: existingValue(prev, p.name || 'arg'),
        direction: p.direction,
        type: p.type,
      });
    }
  } else if (m.kind === 'method') {
    callType = m.isStatic ? 'Call Static Method' : 'Call Method';
    for (const p of m.params ?? []) {
      nextParams.push({
        name: p.name || 'arg',
        valueExpr: existingValue(prev, p.name || 'arg'),
        direction: p.direction,
        type: p.type,
      });
    }
    if (m.returnType && m.returnType !== 'System.Void') {
      nextParams.push({
        name: 'return',
        valueExpr: existingValue(prev, 'return'),
        direction: 'return',
        type: m.returnType,
      });
    }
  } else {
    effectiveAccess = access ?? (m.canRead === false ? 'set' : 'get');
    callType = effectiveAccess === 'set' ? 'Set Property' : 'Get Property';
    if (effectiveAccess === 'set') {
      nextParams.push({
        name: 'value',
        valueExpr: existingValue(prev, 'value'),
        direction: 'in',
        type: m.type ?? 'System.Object',
      });
    } else {
      nextParams.push({
        name: 'return',
        valueExpr: existingValue(prev, 'return'),
        direction: 'return',
        type: m.type ?? 'System.Object',
      });
    }
  }

  const prevExtra = current.extra ?? {};
  const instance = typeof prevExtra.instance === 'string'
    ? prevExtra.instance
    : typeof prevExtra.objectRef === 'string'
      ? prevExtra.objectRef
      : '';

  const extra: Record<string, unknown> = {
    ...prevExtra,
    callType,
    memberKind,
    static: Boolean(m.isStatic),
    instance,
    ...(effectiveAccess ? { access: effectiveAccess } : { access: undefined }),
  };

  return {
    ...current,
    className,
    member: m.kind === 'constructor' ? undefined : m.name,
    params: nextParams,
    extra,
  };
}

export function applyDllFunction(
  current: ModuleCall,
  fn: DllFunctionInfo,
  headerPath?: string | null,
): ModuleCall {
  const prev = current.params ?? [];
  const nextParams: ModuleParam[] = fn.fromHeader
    ? fn.params.map((p) => ({
        name: p.name,
        valueExpr: existingValue(prev, p.name),
        direction: p.direction,
        type: p.type,
        ...(p.isStringBuffer ? { extra: { bufferSize: 64 } } : {}),
      }))
    : prev;

  return {
    ...current,
    entry: fn.name,
    member: undefined,
    params: nextParams,
    extra: {
      ...current.extra,
      callingConvention: fn.convention,
      ...(headerPath ? { header: headerPath } : {}),
    },
  };
}
