// Pure helpers translating reflected .NET member prototypes and native C/C++ DLL function
// declarations into readable dropdown labels and populated ModuleCall objects.
import type {
  ComMemberInfo,
  DllFunctionInfo,
  DotNetMemberInfo,
  LabViewTerminalInfo,
  PythonMemberInfo,
} from '../../shared/ipc/editor';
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
      const extra: Record<string, unknown> = {
        ...(p.doc ? { doc: p.doc } : {}),
        ...(p.isEnum ? { isEnum: true } : {}),
      };
      nextParams.push({
        name: p.name || 'arg',
        valueExpr: existingValue(prev, p.name || 'arg'),
        direction: p.direction,
        type: p.type,
        ...(Object.keys(extra).length > 0 ? { extra } : {}),
      });
    }
  } else if (m.kind === 'method') {
    callType = m.isStatic ? 'Call Static Method' : 'Call Method';
    for (const p of m.params ?? []) {
      const extra: Record<string, unknown> = {
        ...(p.doc ? { doc: p.doc } : {}),
        ...(p.isEnum ? { isEnum: true } : {}),
      };
      nextParams.push({
        name: p.name || 'arg',
        valueExpr: existingValue(prev, p.name || 'arg'),
        direction: p.direction,
        type: p.type,
        ...(Object.keys(extra).length > 0 ? { extra } : {}),
      });
    }
    if (m.returnType && m.returnType !== 'System.Void') {
      const rDoc = m.returnDoc ?? m.doc;
      const extra: Record<string, unknown> = {
        ...(rDoc ? { doc: rDoc } : {}),
        ...(m.returnIsEnum ? { isEnum: true } : {}),
      };
      nextParams.push({
        name: 'return',
        valueExpr: existingValue(prev, 'return'),
        direction: 'return',
        type: m.returnType,
        ...(Object.keys(extra).length > 0 ? { extra } : {}),
      });
    }
  } else {
    effectiveAccess = access ?? (m.canRead === false ? 'set' : 'get');
    callType = effectiveAccess === 'set' ? 'Set Property' : 'Get Property';
    const extra: Record<string, unknown> = {
      ...(m.doc ? { doc: m.doc } : {}),
      ...(m.isEnum ? { isEnum: true } : {}),
    };
    if (effectiveAccess === 'set') {
      nextParams.push({
        name: 'value',
        valueExpr: existingValue(prev, 'value'),
        direction: 'in',
        type: m.type ?? 'System.Object',
        ...(Object.keys(extra).length > 0 ? { extra } : {}),
      });
    } else {
      nextParams.push({
        name: 'return',
        valueExpr: existingValue(prev, 'return'),
        direction: 'return',
        type: m.type ?? 'System.Object',
        ...(Object.keys(extra).length > 0 ? { extra } : {}),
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
        extra: { segmentIndex: segIdx, ...(p.doc ? { doc: p.doc } : {}), ...(p.isEnum ? { isEnum: true } : {}) },
      });
    }
    if (nextMember.returnType && nextMember.returnType !== 'System.Void') {
      const rDoc = nextMember.returnDoc ?? nextMember.doc;
      nextParams.push({
        name: uniqueParamName(nextParams, 'return', nextMember.name),
        valueExpr: '',
        direction: 'return',
        type: nextMember.returnType,
        extra: { segmentIndex: segIdx, ...(rDoc ? { doc: rDoc } : {}), ...(nextMember.returnIsEnum ? { isEnum: true } : {}) },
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
        extra: { segmentIndex: segIdx, ...(nextMember.doc ? { doc: nextMember.doc } : {}), ...(nextMember.isEnum ? { isEnum: true } : {}) },
      });
    } else {
      nextParams.push({
        name: uniqueParamName(nextParams, 'return', nextMember.name),
        valueExpr: '',
        direction: 'return',
        type: nextMember.type ?? 'System.Object',
        extra: { segmentIndex: segIdx, ...(nextMember.doc ? { doc: nextMember.doc } : {}), ...(nextMember.isEnum ? { isEnum: true } : {}) },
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
    ? fn.params.map((p) => {
        const doc = p.direction === 'return' ? (p.doc ?? fn.doc) : p.doc;
        const extra: Record<string, unknown> = {
          ...(p.isStringBuffer ? { bufferSize: 64 } : {}),
          ...(doc ? { doc } : {}),
        };
        return {
          name: p.name,
          valueExpr: existingValue(prev, p.name),
          direction: p.direction,
          type: p.type,
          ...(Object.keys(extra).length ? { extra } : {}),
        };
      })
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

// ---- Python prototype helpers -------------------------------------------------------------------

export function formatPythonMemberLabel(m: PythonMemberInfo, className?: string, access?: 'get' | 'set'): string {
  const ps = m.params
    .map((p) => {
      const prefix = p.kind === 'vararg' ? '*' : p.kind === 'kwarg' ? '**' : '';
      const ty = p.type ? `: ${p.type}` : '';
      const def = p.hasDefault ? ` = ${p.defaultValue}` : '';
      return `${prefix}${p.name}${ty}${def}`;
    })
    .join(', ');
  if (m.kind === 'constructor') return `${className ?? 'Class'}(${ps})  [Create Instance]`;
  if (m.kind === 'property' || m.kind === 'attribute') {
    const verb = access === 'set' ? 'set' : 'get';
    const tag = m.kind === 'attribute' ? 'attr' : 'prop';
    return `${m.name}  [${verb} ${tag}${m.returnType ? `: ${m.returnType}` : ''}]`;
  }
  const suffix = m.kind === 'staticmethod' ? '  (staticmethod)' : m.kind === 'classmethod' ? '  (classmethod)' : '';
  return `${m.name}(${ps})${m.returnType ? ` -> ${m.returnType}` : ''}${suffix}`;
}

export function applyPythonMember(
  current: ModuleCall,
  className: string | undefined,
  m: PythonMemberInfo,
  access?: 'get' | 'set',
): ModuleCall {
  const prev = current.params ?? [];
  const nextParams: ModuleParam[] = [];
  let scope: 'module' | 'class' | 'instance' = 'module';
  let operation: 'call' | 'get' | 'set' | 'create' = 'call';

  if (m.kind === 'function') {
    scope = 'module';
    operation = 'call';
  } else if (m.kind === 'constructor') {
    scope = 'class';
    operation = 'create';
  } else if (m.kind === 'staticmethod' || m.kind === 'classmethod') {
    scope = 'class';
    operation = 'call';
  } else if (m.kind === 'property' || m.kind === 'attribute') {
    scope = 'instance';
    operation = access ?? 'get';
  } else {
    scope = 'instance';
    operation = 'call';
  }

  if (operation === 'set') {
    nextParams.push({
      name: 'value',
      valueExpr: existingValue(prev, 'value'),
      direction: 'in',
      type: m.returnType ?? 'Object',
      ...(m.doc ? { extra: { doc: m.doc } } : {}),
    });
  } else if (operation === 'get') {
    nextParams.push({
      name: 'return',
      valueExpr: existingValue(prev, 'return'),
      direction: 'return',
      type: m.returnType ?? 'Object',
      ...(m.doc ? { extra: { doc: m.doc } } : {}),
    });
  } else {
    for (const p of m.params) {
      const old = prev.find((x) => x.name.toLowerCase() === p.name.toLowerCase());
      nextParams.push({
        name: p.name,
        valueExpr: old?.valueExpr ?? '',
        direction: 'in',
        type: p.type ?? 'Object',
        ...(p.hasDefault ? { useDefault: old ? old.useDefault : true } : {}),
        ...(m.doc && p.hasDefault ? { extra: { doc: `Default: ${p.defaultValue}` } } : {}),
      });
    }
    if (m.kind !== 'constructor' && m.returnType !== 'None') {
      nextParams.push({
        name: 'return',
        valueExpr: existingValue(prev, 'return'),
        direction: 'return',
        type: m.returnType ?? 'Object',
        ...(m.doc ? { extra: { doc: m.doc } } : {}),
      });
    }
  }

  const prevExtra = current.extra ?? {};
  const instance = typeof prevExtra.instance === 'string'
    ? prevExtra.instance
    : typeof prevExtra.instanceExpr === 'string'
      ? prevExtra.instanceExpr
      : '';

  return {
    ...current,
    className: scope === 'module' ? undefined : className,
    entry: m.name,
    member: m.name,
    params: nextParams,
    extra: {
      ...prevExtra,
      scope,
      operation,
      ...(instance ? { instance } : {}),
      callType: operation === 'create'
        ? 'Create Class Instance'
        : operation === 'get'
          ? 'Get Attribute'
          : operation === 'set'
            ? 'Set Attribute'
            : scope === 'module'
              ? 'Call Function'
              : 'Call Method',
    },
  };
}

// ---- LabVIEW terminal helpers -------------------------------------------------------------------

export function applyLabViewTerminals(current: ModuleCall, terminals: LabViewTerminalInfo[]): ModuleCall {
  const prev = current.params ?? [];
  const nextParams: ModuleParam[] = terminals.map((t) => {
    const old = prev.find((p) => p.name.toLowerCase() === t.name.toLowerCase());
    return {
      name: t.name,
      valueExpr: old?.valueExpr ?? '',
      direction: t.direction,
      type: t.type,
      ...(t.required === 'optional' ? { useDefault: old ? old.useDefault : true } : {}),
      ...(t.doc ? { extra: { doc: t.doc } } : {}),
    };
  });
  return { ...current, params: nextParams };
}

// ---- ActiveX / COM helpers ----------------------------------------------------------------------

export function formatComMemberLabel(m: ComMemberInfo): string {
  if (m.kind === 'property') {
    const verb = m.access === 'set' ? 'Set' : 'Get';
    return `${m.name} - ${verb}${m.returnType ? `  [${m.returnType}]` : ''}`;
  }
  const ps = m.params.filter((p) => p.direction !== 'return').map((p) => `${p.type} ${p.name}`).join(', ');
  const ret = m.returnType && m.returnType !== 'Void' ? ` -> ${m.returnType}` : '';
  return `${m.name}(${ps})${ret}`;
}

export function applyComMember(current: ModuleCall, progId: string, m: ComMemberInfo): ModuleCall {
  const prev = current.params ?? [];
  const nextParams: ModuleParam[] = m.params.map((p) => {
    const doc = p.direction === 'return' ? m.doc : undefined;
    return {
      name: p.name,
      valueExpr: existingValue(prev, p.name),
      direction: p.direction,
      type: p.type,
      ...(doc ? { extra: { doc } } : {}),
    };
  });
  return {
    ...current,
    className: progId,
    member: m.name,
    params: nextParams,
    extra: {
      ...current.extra,
      progId,
      memberKind: m.kind,
      ...(m.access ? { access: m.access } : { access: undefined }),
      callType: m.kind === 'property' ? (m.access === 'set' ? 'Set Property' : 'Get Property') : 'Call Method',
    },
  };
}

// ---- SCPI presets -------------------------------------------------------------------------------

export interface ScpiPreset {
  command: string;
  op: 'write' | 'query';
  description: string;
  outName?: string;
  as?: 'number' | 'numbers' | 'string' | 'auto';
}

export const SCPI_PRESETS: ScpiPreset[] = [
  { command: '*IDN?', op: 'query', description: 'Query instrument identification string', outName: 'Idn', as: 'string' },
  { command: '*RST', op: 'write', description: 'Reset instrument to default state' },
  { command: '*CLS', op: 'write', description: 'Clear status registers and error queue' },
  { command: '*OPC?', op: 'query', description: 'Wait for operation complete (returns 1)', outName: 'Opc', as: 'number' },
  { command: 'SYST:ERR?', op: 'query', description: 'Read next instrument error', outName: 'Error', as: 'string' },
  { command: 'MEAS:VOLT:DC?', op: 'query', description: 'Measure DC voltage (V)', outName: 'Voltage', as: 'number' },
  { command: 'MEAS:CURR:DC?', op: 'query', description: 'Measure DC current (A)', outName: 'Current', as: 'number' },
  { command: 'MEAS:RES?', op: 'query', description: 'Measure 2-wire resistance (Ohms)', outName: 'Resistance', as: 'number' },
  { command: 'MEAS:FREQ?', op: 'query', description: 'Measure frequency (Hz)', outName: 'Frequency', as: 'number' },
  { command: 'CONF:VOLT:DC', op: 'write', description: 'Configure DMM for DC voltage' },
  { command: 'OUTP ON', op: 'write', description: 'Enable power supply output' },
  { command: 'OUTP OFF', op: 'write', description: 'Disable power supply output' },
  { command: 'VOLT {Locals.Volts}', op: 'write', description: 'Set power supply voltage from Locals.Volts' },
  { command: 'CURR {Locals.Current}', op: 'write', description: 'Set power supply current limit from Locals.Current' },
  { command: 'APPL {Locals.Volts},{Locals.Current}', op: 'write', description: 'Set voltage and current in one command' },
  { command: 'ROUT:CLOS (@101)', op: 'write', description: 'Close switch relay channel 101' },
];

export function applyScpiPreset(current: ModuleCall, preset: ScpiPreset): ModuleCall {
  const prev = current.params ?? [];
  const nextParams = preset.op === 'query' && preset.outName
    ? [
        ...prev.filter((p) => p.name.toLowerCase() !== preset.outName!.toLowerCase()),
        {
          name: preset.outName,
          valueExpr: existingValue(prev, preset.outName),
          direction: 'out' as const,
          type: preset.as === 'number' ? 'Double' : 'String',
          extra: { doc: preset.description },
        },
      ]
    : prev;
  return {
    ...current,
    entry: preset.command,
    params: nextParams,
    extra: {
      ...current.extra,
      commands: [
        preset.op === 'query'
          ? { op: 'query', command: preset.command, out: preset.outName, as: preset.as ?? 'auto' }
          : { op: 'write', command: preset.command },
      ],
    },
  };
}

// ---- Executable outputs helper ------------------------------------------------------------------

export function applyExecutableOutputs(current: ModuleCall): ModuleCall {
  const prev = current.params ?? [];
  const defs: { name: string; type: string; direction: ModuleParam['direction']; doc: string }[] = [
    { name: 'ExitCode', type: 'Int32', direction: 'return', doc: 'Process exit code (0 typically means success).' },
    { name: 'StdOut', type: 'String', direction: 'out', doc: 'Captured standard output text.' },
    { name: 'StdErr', type: 'String', direction: 'out', doc: 'Captured standard error text.' },
  ];
  const nextParams: ModuleParam[] = defs.map((d) => ({
    name: d.name,
    valueExpr: existingValue(prev, d.name),
    direction: d.direction,
    type: d.type,
    extra: { doc: d.doc },
  }));
  return { ...current, params: nextParams };
}

// ---- Clean TestStand-style .NET display & grouping helpers --------------------------------------

const DOTNET_NUMERIC_SHORTS = new Set([
  'Int16', 'Int32', 'Int64', 'UInt16', 'UInt32', 'UInt64',
  'Byte', 'SByte', 'Single', 'Double', 'Decimal',
]);

function splitClrGenericArgs(raw: string): string[] {
  const args: string[] = [];
  let depth = 0;
  let start = -1;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '[') {
      if (depth === 0) start = i + 1;
      depth++;
    } else if (ch === ']') {
      depth--;
      if (depth === 0 && start >= 0) {
        const inner = raw.slice(start, i).trim();
        const comma = inner.indexOf(',');
        args.push((comma >= 0 ? inner.slice(0, comma) : inner).trim());
        start = -1;
      }
    }
  }
  return args;
}

function shortFriendlyArg(clrType: string): string {
  const t = clrType.trim();
  if (t === 'System.String') return 'String';
  if (t === 'System.Boolean') return 'Boolean';
  if (t === 'System.Object') return 'Object';
  const stripped = t.startsWith('System.') ? t.slice('System.'.length) : t;
  if (DOTNET_NUMERIC_SHORTS.has(stripped)) return stripped;
  const idx = t.lastIndexOf('.');
  return idx >= 0 ? t.slice(idx + 1) : t;
}

function isDictionaryClrType(clrType: string): boolean {
  const t = clrType.trim();
  return /^(?:System\.Collections\.(?:Generic\.)?)?(?:I?ReadOnly)?I?Dictionary(?:`\d+)?(?:\[|<|$)/.test(t)
    || t === 'System.Collections.Hashtable'
    || t.startsWith('Dictionary (');
}

/** Translates a raw CLR type name into a clean, readable label matching the Step Settings parameter grid. */
export function formatFriendlyDotNetType(clrType?: string, isEnum?: boolean): string {
  const t = (clrType ?? '').trim();
  if (!t || t === 'System.Void' || t.toLowerCase() === 'void') return 'Void';
  if (isEnum && !t.startsWith('Enum (')) return `Enum (${t})`;
  if (t === 'System.String' || t.toLowerCase() === 'string') return 'String (System.String)';
  if (t === 'System.Boolean' || t.toLowerCase() === 'bool' || t.toLowerCase() === 'boolean') return 'Boolean (System.Boolean)';
  if (t === 'System.Char' || t.toLowerCase() === 'char') return 'String (System.Char)';
  const stripped = t.startsWith('System.') ? t.slice('System.'.length) : t;
  if (DOTNET_NUMERIC_SHORTS.has(stripped)) return `Number (${stripped})`;
  if (t.toLowerCase() === 'int') return 'Number (Int32)';
  if (t.toLowerCase() === 'uint') return 'Number (UInt32)';
  if (t.toLowerCase() === 'long') return 'Number (Int64)';
  if (t.toLowerCase() === 'double') return 'Number (Double)';
  if (t.toLowerCase() === 'float') return 'Number (Single)';
  if (t.toLowerCase() === 'number') return 'Number';
  if (t.startsWith('Object Reference (') || t.startsWith('Enum (') || t.startsWith('Dictionary (')) return t;
  if (t.endsWith('[]')) {
    const elem = t.slice(0, -2);
    const elemLabel = formatFriendlyDotNetType(elem);
    return elemLabel.startsWith('Object Reference (') ? `Array of ${elemLabel}` : `Array of ${elemLabel.replace(/ \(System\.[^)]+\)$/, '')}`;
  }
  if (isDictionaryClrType(t)) {
    const bracketIdx = t.indexOf('[');
    if (bracketIdx >= 0) {
      const inner = t.slice(bracketIdx + 1, t.endsWith(']') ? t.length - 1 : t.length);
      const args = splitClrGenericArgs(inner);
      if (args.length === 2) {
        return `Dictionary (${shortFriendlyArg(args[0])}, ${shortFriendlyArg(args[1])})`;
      }
    }
    const angleIdx = t.indexOf('<');
    if (angleIdx >= 0 && t.endsWith('>')) {
      const args = t.slice(angleIdx + 1, -1).split(',').map((s) => shortFriendlyArg(s.trim()));
      if (args.length === 2) return `Dictionary (${args[0]}, ${args[1]})`;
    }
    return 'Dictionary';
  }
  return `Object Reference (${t})`;
}

const NON_EXPANDABLE_CLR = new Set([
  'System.Void', 'System.String', 'System.Boolean', 'System.Char', 'System.Object',
  'System.DateTime', 'System.Guid', 'System.IntPtr', 'System.UIntPtr', 'System.TimeSpan',
  'Void', 'String', 'Boolean', 'Number', 'Object',
]);

/** True when a CLR parameter type is a complex struct/class whose fields can be expanded inline. */
export function isExpandableDotNetType(clrType?: string, isEnum?: boolean): boolean {
  if (isEnum) return false;
  const t = (clrType ?? '').trim();
  if (!t) return false;
  if (NON_EXPANDABLE_CLR.has(t)) return false;
  const low = t.toLowerCase();
  if (low === 'void' || low === 'string' || low === 'bool' || low === 'boolean' || low === 'char' || low === 'int' || low === 'uint' || low === 'long' || low === 'double' || low === 'float' || low === 'object') return false;
  const stripped = t.startsWith('System.') ? t.slice('System.'.length) : t;
  if (DOTNET_NUMERIC_SHORTS.has(stripped)) return false;
  if (t.startsWith('Enum (')) return false;
  if (t.endsWith('[]')) return false;
  if (isDictionaryClrType(t)) return false;
  if (/^System\.Collections\.Generic\.(?:I?List|I?Collection|I?ReadOnlyList|I?ReadOnlyCollection|I?Enumerable)`1/.test(t)) return false;
  return true;
}

/** True when a CLR type represents a heap object reference that may be disposed from Step Settings. */
export function isObjectRefType(clrType?: string, isEnum?: boolean): boolean {
  if (isEnum) return false;
  const t = (clrType ?? '').trim();
  if (!t) return false;
  if (
    t === 'System.Void'
    || t === 'System.String'
    || t === 'System.Boolean'
    || t === 'System.Char'
    || t === 'System.IntPtr'
    || t === 'System.UIntPtr'
    || t === 'Void'
    || t === 'String'
    || t === 'Boolean'
    || t === 'Number'
  ) return false;
  const low = t.toLowerCase();
  if (low === 'void' || low === 'string' || low === 'bool' || low === 'boolean' || low === 'char' || low === 'int' || low === 'uint' || low === 'long' || low === 'double' || low === 'float') return false;
  const stripped = t.startsWith('System.') ? t.slice('System.'.length) : t;
  if (DOTNET_NUMERIC_SHORTS.has(stripped)) return false;
  if (t.startsWith('Enum (')) return false;
  return true;
}

export interface DotNetSignatureSegment {
  label: string;
  paramsText?: string;
  isCtor?: boolean;
}

function formatParamSigList(params: { type?: string; direction: string }[]): string {
  return params
    .filter((p) => p.direction !== 'return')
    .map((p) => {
      const base = (p.type ?? 'Object').replace(/^System\.(Int|UInt|Byte|SByte|Single|Double|Decimal|Boolean|Char)/, '$1');
      const byRef = p.direction === 'out' || p.direction === 'inout' ? ' ByRef' : '';
      return `${base}${byRef}`;
    })
    .join(', ');
}

/** Formats the active .NET invocation (including chained calls) for the compact inline signature bar. */
export function formatDotNetSignatureParts(
  m: ModuleCall,
  selectedMember?: DotNetMemberInfo,
): { segments: DotNetSignatureSegment[] } {
  const chain = Array.isArray(m.extra?.chain) ? (m.extra.chain as DotNetChainStep[]) : [];
  if (chain.length > 0) {
    const segments: DotNetSignatureSegment[] = chain.map((seg, idx) => {
      const segParams = m.params.filter((p) => Number(p.extra?.segmentIndex ?? 0) === idx);
      if (seg.kind === 'ctor') {
        return {
          label: shortClassName(m.className ?? 'Object'),
          paramsText: `(${formatParamSigList(segParams)})`,
          isCtor: true,
        };
      }
      if (seg.kind === 'method') {
        return {
          label: seg.member ?? 'Method',
          paramsText: `(${formatParamSigList(segParams)})`,
        };
      }
      return {
        label: seg.kind === 'set' ? `${seg.member ?? 'Property'} - Set` : (seg.member ?? 'Property'),
      };
    });
    return { segments };
  }

  const kind = typeof m.extra?.memberKind === 'string' ? m.extra.memberKind : '';
  const access = typeof m.extra?.access === 'string' ? m.extra.access : 'get';

  if (kind === 'constructor' || (!m.member && kind !== 'property' && kind !== 'field' && m.className)) {
    const rawParams = selectedMember?.kind === 'constructor'
      ? (selectedMember.params ?? [])
      : m.params.filter((p) => p.direction !== 'return');
    return {
      segments: [{
        label: shortClassName(m.className ?? 'Object'),
        paramsText: `(${formatParamSigList(rawParams)})`,
        isCtor: true,
      }],
    };
  }

  if (!m.member) return { segments: [] };

  if (kind === 'property' || kind === 'field') {
    return {
      segments: [{
        label: access === 'set' ? `${m.member} - Set` : m.member,
      }],
    };
  }

  const rawParams = selectedMember?.kind === 'method'
    ? (selectedMember.params ?? [])
    : m.params.filter((p) => p.direction !== 'return');
  return {
    segments: [{
      label: m.member,
      paramsText: `(${formatParamSigList(rawParams)})`,
    }],
  };
}

export interface DotNetParamGroup {
  title: string;
  segmentIndex: number;
  paramIndices: number[];
}

/** Groups module parameters by invocation segment index (e.g. ctor, chained methods/properties). */
export function groupDotNetParams(m: ModuleCall): DotNetParamGroup[] {
  const chain = Array.isArray(m.extra?.chain) ? (m.extra.chain as DotNetChainStep[]) : [];
  const kind = typeof m.extra?.memberKind === 'string' ? m.extra.memberKind : '';
  const primaryTitle = kind === 'constructor' || (!m.member && m.className)
    ? shortClassName(m.className ?? 'Object')
    : (m.member || shortClassName(m.className ?? 'Call'));

  const segTitle = (idx: number): string => {
    const seg = chain[idx];
    if (!seg) return primaryTitle;
    if (seg.kind === 'ctor') return shortClassName(m.className ?? 'Object');
    if (seg.kind === 'set') return `${seg.member ?? 'Property'} - Set`;
    return seg.member ?? primaryTitle;
  };

  const buckets = new Map<number, number[]>();
  const totalSegs = Math.max(1, chain.length);
  for (let i = 0; i < totalSegs; i++) buckets.set(i, []);

  m.params.forEach((p, idx) => {
    const segIdx = Math.max(0, Number(p.extra?.segmentIndex ?? 0) || 0);
    if (!buckets.has(segIdx)) buckets.set(segIdx, []);
    buckets.get(segIdx)!.push(idx);
  });

  // Put Return Value first within each segment group (matching TestStand).
  return [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([segmentIndex, indices]) => {
      const sorted = [...indices].sort((a, b) => {
        const ra = m.params[a]?.direction === 'return' ? 0 : 1;
        const rb = m.params[b]?.direction === 'return' ? 0 : 1;
        return ra - rb;
      });
      return {
        title: segTitle(segmentIndex),
        segmentIndex,
        paramIndices: sorted,
      };
    });
}
