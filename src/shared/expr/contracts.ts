// Contracts for the TestStand expression language (Task 7). The expression lane implements
// `src/shared/expr/index.ts` exporting these functions; every other lane imports only from there.
import type { PropertyObject } from '../model/property';

/** A value an expression produces. Containers, arrays and references are PropertyObjects. */
export type ExprValue = number | bigint | string | boolean | null | PropertyObject | ExprValue[];

export interface ExprDiagnostic { message: string; start: number; end: number; severity: 'error' | 'warning' }

/**
 * Hooks the evaluator calls for functions that reach outside the property tree.
 * Every hook is optional; a missing hook makes the function raise a run-time error naming it.
 */
export interface ExprEnv {
  /** OutputMessage(). `extra` (added by the expr lane) carries the optional text colour and icon. */
  outputMessage?(msg: string, category?: string, severity?: string, extra?: { textColor?: number; icon?: string }): void;
  currentUserHasPrivilege?(privilege: string): boolean;
  /** ResStr(). Return undefined when the string is not found (the default string is then used). */
  resStr?(category: string, tag: string, defaultString?: string): string;
  findFile?(name: string): string | undefined;
  /**
   * TargetName(). Optional: when absent the expression lane computes the name from the property tree.
   * The parameters were added by the expr lane (all optional, so existing implementers still fit).
   */
  targetName?(propertyObject?: PropertyObject, stepIdOrName?: string, options?: TargetNameOptions): string;
  getEngine?(): PropertyObject;
  /** Switching functions (Task 22). `opts` (added by the expr lane) carries NI's optional parameters. */
  switching?: {
    connect(route: string, op?: string, opts?: SwitchOptions): void;
    disconnect(route: string, opts?: SwitchOptions): void;
    disconnectAll(opts?: SwitchOptions): void;
    findRoute(from: string, to: string, opts?: SwitchOptions): string;
  };
  /** Deterministic clocks and random for tests. */
  now?(): Date;
  random?(): number;

  // ---- optional members added by the expr lane (Task 7) ----------------------------------------------
  /** When the engine started, for Seconds(True) and timestamps relative to it. Defaults to module load time. */
  engineStartTime?(): Date;
  /** Extra write protection (e.g. RunState API properties). Return false to make an assignment fail. */
  isWritable?(prop: PropertyObject, lookup: string): boolean;
  /** Enumerators of a named enumeration type, for Enum() and Enums.<Type>.<Enumerator>. */
  enumValues?(typeName: string): { name: string; value: number }[] | undefined;
  /** TestStand API method calls on objects (`RunState.Engine.Foo(1)`) that the evaluator does not model. */
  callMethod?(target: ExprValue, method: string, args: ExprValue[]): ExprValue;
  /** The localized decimal point for decimalPointOption 1 and 2 (Str, LocalizeExpression ...). Default '.'. */
  decimalPoint?(useOsSetting: boolean): string;
}

export interface SwitchOptions {
  device?: string;
  multiConnectMode?: number;
  lifetime?: number;
  waitForDebounce?: boolean;
  operationOrder?: number;
}

export interface TargetNameOptions {
  isExpression?: boolean;
  includeStepGroup?: boolean;
  stepGroup?: number | string;
  stepGroupToOmit?: number | string;
}

/** What `src/shared/expr/index.ts` must export. */
export interface ExprApi {
  /** Parses and type-checks against a context shape; never throws. */
  check(source: string, ctx?: PropertyObject): ExprDiagnostic[];
  /**
   * Evaluates an expression against a context container whose fields are the roots
   * (Locals, Parameters, FileGlobals, StationGlobals, Step, RunState, ThisContext, ...).
   * Assignments (`Locals.x = 3`) write into that tree. Comma-separated expressions return the last value.
   * Throws ExprError on a run-time error.
   */
  evaluate(source: string, ctx: PropertyObject, env?: ExprEnv): ExprValue;
  /** Convenience: evaluates and converts to a boolean (preconditions, loop conditions). '' is true. */
  evaluateBool(source: string, ctx: PropertyObject, env?: ExprEnv): boolean;
  /** Names of all supported functions, grouped as in NI's docs. */
  functionNames(): Record<string, string[]>;
}

export class ExprError extends Error {
  constructor(message: string, public start = 0, public end = 0) { super(message); }
}
