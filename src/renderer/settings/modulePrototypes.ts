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
        ...(p.doc ? { extra: { doc: p.doc } } : {}),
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
        ...(p.doc ? { extra: { doc: p.doc } } : {}),
      });
    }
    if (m.returnType && m.returnType !== 'System.Void') {
      const rDoc = m.returnDoc ?? m.doc;
      nextParams.push({
        name: 'return',
        valueExpr: existingValue(prev, 'return'),
        direction: 'return',
        type: m.returnType,
        ...(rDoc ? { extra: { doc: rDoc } } : {}),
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
        ...(m.doc ? { extra: { doc: m.doc } } : {}),
      });
    } else {
      nextParams.push({
        name: 'return',
        valueExpr: existingValue(prev, 'return'),
        direction: 'return',
        type: m.type ?? 'System.Object',
        ...(m.doc ? { extra: { doc: m.doc } } : {}),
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

export interface DotNetChainStep {
  kind: 'ctor' | 'method' | 'get' | 'set';
  member?: string;
  isStatic?: boolean;
  returnType?: string;
  displayLabel?: string;
}

const NON_CHAINABLE = new Set([
  'System.Void',
  'System.Boolean',
  'System.Byte',
  'System.SByte',
  'System.Int16',
  'System.UInt16',
  'System.Int32',
  'System.UInt32',
  'System.Int64',
  'System.UInt64',
  'System.Single',
  'System.Double',
  'System.Decimal',
  'System.Char',
  'System.IntPtr',
  'System.UIntPtr',
]);

export function canChainReturnType(typeName?: string): boolean {
  if (!typeName) return false;
  if (NON_CHAINABLE.has(typeName)) return false;
  if (typeName.endsWith('[]')) return true;
  return true;
}

export function formatChainMenuLabel(m: DotNetMemberInfo, className: string, access?: 'get' | 'set'): string {
  if (m.kind === 'constructor') {
    const ps = (m.params ?? []).map((p) => p.type).join(', ');
    return `${shortClassName(className)}(${ps})`;
  }
  if (m.kind === 'method') {
    const ps = (m.params ?? []).map((p) => p.type).join(', ');
    return `${m.name}(${ps})${m.isStatic ? ' (static)' : ''}`;
  }
  const verb = access === 'set' ? 'Set' : 'Get';
  return `${m.name} - ${verb}${m.isStatic ? ' (static)' : ''}`;
}

export function formatChainExpression(className: string, chain: DotNetChainStep[]): string {
  if (!chain.length) return '';
  return chain
    .map((s) => {
      if (s.displayLabel) return s.displayLabel;
      if (s.kind === 'ctor') return `${shortClassName(className)}()`;
      if (s.kind === 'method') return `${s.member ?? ''}()`;
      if (s.kind === 'set') return `${s.member ?? ''} - Set`;
      return s.member ?? '';
    })
    .join('.');
}

function uniqueParamName(existing: ModuleParam[], base: string, memberName?: string): string {
  if (!existing.some((p) => p.name.toLowerCase() === base.toLowerCase())) return base;
  const prefixed = memberName ? `${memberName}.${base}` : `${base}_${existing.length}`;
  if (!existing.some((p) => p.name.toLowerCase() === prefixed.toLowerCase())) return prefixed;
  return `${prefixed}_${existing.length}`;
}

function chainFromCurrent(current: ModuleCall, className: string): { chain: DotNetChainStep[]; params: ModuleParam[] } {
  const existingChain = current.extra?.chain;
  if (Array.isArray(existingChain) && existingChain.length > 0) {
    return {
      chain: existingChain as DotNetChainStep[],
      params: current.params.map((p) => ({
        ...p,
        extra: { ...p.extra, segmentIndex: Number(p.extra?.segmentIndex ?? 0) },
      })),
    };
  }
  const kindRaw = typeof current.extra?.memberKind === 'string' ? current.extra.memberKind : (current.member ? 'method' : 'ctor');
  const accessRaw = typeof current.extra?.access === 'string' ? current.extra.access : 'get';
  const kind: DotNetChainStep['kind'] = kindRaw === 'constructor' || kindRaw === 'ctor'
    ? 'ctor'
    : kindRaw === 'property' || kindRaw === 'field'
      ? (accessRaw === 'set' ? 'set' : 'get')
      : 'method';
  const retParam = current.params.find((p) => p.direction === 'return');
  const returnType = kind === 'ctor' ? className : retParam?.type;
  const displayLabel = kind === 'ctor'
    ? `${shortClassName(className)}()`
    : kind === 'method'
      ? `${current.member ?? ''}()`
      : kind === 'set'
        ? `${current.member ?? ''} - Set`
        : current.member ?? '';

  return {
    chain: [{ kind, member: kind === 'ctor' ? undefined : current.member, isStatic: Boolean(current.extra?.static), returnType, displayLabel }],
    params: current.params.map((p) => ({ ...p, extra: { ...p.extra, segmentIndex: 0 } })),
  };
}

export function appendDotNetChainSegment(
  current: ModuleCall,
  className: string,
  nextMember: DotNetMemberInfo,
  access?: 'get' | 'set',
): ModuleCall {
  const base = chainFromCurrent(current, className);
  const segIdx = base.chain.length;
  const nextParams = [...base.params];
  let step: DotNetChainStep;

  if (nextMember.kind === 'method') {
    const pTypes = (nextMember.params ?? []).map((p) => shortTypeName(p.type)).join(', ');
    step = {
      kind: 'method',
      member: nextMember.name,
      isStatic: nextMember.isStatic,
      returnType: nextMember.returnType,
      displayLabel: `${nextMember.name}(${pTypes})`,
    };
    for (const p of nextMember.params ?? []) {
      nextParams.push({
        name: uniqueParamName(nextParams, p.name || 'arg', nextMember.name),
        valueExpr: '',
        direction: p.direction,
        type: p.type,
        extra: { segmentIndex: segIdx, ...(p.doc ? { doc: p.doc } : {}) },
      });
    }
    if (nextMember.returnType && nextMember.returnType !== 'System.Void') {
      const rDoc = nextMember.returnDoc ?? nextMember.doc;
      nextParams.push({
        name: uniqueParamName(nextParams, 'return', nextMember.name),
        valueExpr: '',
        direction: 'return',
        type: nextMember.returnType,
        extra: { segmentIndex: segIdx, ...(rDoc ? { doc: rDoc } : {}) },
      });
    }
  } else {
    const effective = access ?? (nextMember.canRead === false ? 'set' : 'get');
    step = {
      kind: effective,
      member: nextMember.name,
      isStatic: nextMember.isStatic,
      returnType: effective === 'get' ? nextMember.type : 'System.Void',
      displayLabel: effective === 'set' ? `${nextMember.name} - Set` : nextMember.name,
    };
    if (effective === 'set') {
      nextParams.push({
        name: uniqueParamName(nextParams, 'value', nextMember.name),
        valueExpr: '',
        direction: 'in',
        type: nextMember.type ?? 'System.Object',
        extra: { segmentIndex: segIdx, ...(nextMember.doc ? { doc: nextMember.doc } : {}) },
      });
    } else {
      nextParams.push({
        name: uniqueParamName(nextParams, 'return', nextMember.name),
        valueExpr: '',
        direction: 'return',
        type: nextMember.type ?? 'System.Object',
        extra: { segmentIndex: segIdx, ...(nextMember.doc ? { doc: nextMember.doc } : {}) },
      });
    }
  }

  const nextChain = [...base.chain, step];
  return {
    ...current,
    className,
    member: nextMember.name,
    params: nextParams,
    extra: {
      ...current.extra,
      chain: nextChain,
      lastReturnType: step.returnType,
    },
  };
}

export function popDotNetChainSegment(current: ModuleCall): ModuleCall {
  const existing = current.extra?.chain as DotNetChainStep[] | undefined;
  if (!Array.isArray(existing) || existing.length <= 1) return current;
  const nextChain = existing.slice(0, -1);
  const removedIdx = existing.length - 1;
  const nextParams = current.params.filter((p) => Number(p.extra?.segmentIndex ?? 0) < removedIdx);
  const last = nextChain[nextChain.length - 1];
  const extra: Record<string, unknown> = { ...current.extra };
  if (nextChain.length === 1) {
    delete extra.chain;
    extra.memberKind = last.kind === 'ctor' ? 'constructor' : last.kind === 'method' ? 'method' : 'property';
    extra.static = Boolean(last.isStatic);
    if (last.kind === 'get' || last.kind === 'set') extra.access = last.kind;
    else delete extra.access;
    extra.lastReturnType = last.returnType;
    return {
      ...current,
      member: last.kind === 'ctor' ? undefined : last.member,
      params: nextParams.map((p) => {
        const pe = { ...p.extra };
        delete pe.segmentIndex;
        return { ...p, ...(Object.keys(pe).length ? { extra: pe } : { extra: undefined }) };
      }),
      extra,
    };
  }
  extra.chain = nextChain;
  extra.lastReturnType = last.returnType;
  return {
    ...current,
    member: last.member,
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
