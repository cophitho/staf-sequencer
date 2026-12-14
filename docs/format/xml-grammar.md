# TestStand file grammar, as Test Sequencer reads and writes it

Status: This page states only what our importer code and fixtures
show. Every fact cites its source. Anything not seen in a file TestStand itself wrote is marked
`UNVERIFIED (Task 8)`; `docs/format/probes.md` lists the probes that will settle each one.

Sources:

- **golden** = `TestFlow-Claude-lovable-experiance/lib/export/teststand/__fixtures__/golden.seq`, a file saved by
  our licensed TestStand 2026 Q3 in 2019 format. Read only, not copied into this repo. Our reader and writer
  round-trip it byte for byte (opt-in test `src/files/xml/corpus.test.ts`, `SQ_CORPUS=<path>`).
- **ours-xml** = `_ours/lib/export/teststand/xml.ts` (TestFlow's exporter).
- **ours-fixtures** = `src/files/__fixtures__/ours-teststand-*.ts` (copied from `_ours`, hand-written by us).
- **probes** = `src/files/__fixtures__/probes.ts` (hand-written by us).
- Code: `src/files/xml/*.ts`, `src/files/ini/*.ts`, `src/files/tof1/*.ts`.

## 1. Encodings and layout

| Fact | Source |
|---|---|
| UTF-8 with BOM, CRLF line ends, tab indent | golden |
| Header attributes single-quoted, except `xmlns` and `xmlns:xsi` which are double-quoted | golden |
| Empty element written self-closing (`<value/>`) | golden |
| Text written inline (`<value>text</value>`) | golden |
| Only the five named entities are escaped; TestStand's reader does not decode numeric character references such as `&#8212;` | ours-xml (comment) |
| `&apos;` inside single-quoted attributes | golden; `src/files/xml/dom.ts` `escapeAttr` |
| Files TestStand saves in Binary format begin with the bytes `TOF1`; payload compressed (7.7-7.9 bits/byte) | plan A3; `_ours/lib/import/teststand/parse-binary.ts`; `src/files/tof1/detect.ts` |
| Binary header layout after `TOF1` | UNVERIFIED (Task 8) |

## 2. File header

```xml
<?xml version="1.0" encoding="UTF-8"?>
<teststandfileheader type='SequenceFile' fileversion='920' productname='TestStand'
  productversion='2019 (19.0.0.170)' compatibleversion='19.0.0.0' buildversion='19.0.0.170'
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xmlns="http://www.ni.com/TestStand/19.0.0/SequenceFile">
  <typelist> ... </typelist>
  <Data classname='SequenceFileData'> ... </Data>
</teststandfileheader>
```

| Fact | Source |
|---|---|
| Root `teststandfileheader`, attribute order as above | golden |
| Children: `typelist`, then `Data` | golden |
| 2019 values: `fileversion='920'`, `productversion='2019 (19.0.0.170)'`, ns `.../19.0.0/SequenceFile` | golden |
| 2026 values we write: `fileversion='1100'`, `productversion='2026 Q3 (26.3.0.0)'`, `compatibleversion='26.0.0.0'`, `buildversion='26.3.0.0'`, ns `.../26.0.0/SequenceFile` | UNVERIFIED (Task 8); `src/files/xml/grammar-teststand.ts` `HEADER_2026` |
| Same header grammar for `.tsw` (`type='Workspace'`), `.tpj` (`type='Project'`), `.tso` | UNVERIFIED (Task 8); `src/files/xml/propfile.ts` |
| Unknown header children are kept in place | `src/files/xml/read.ts` `headerUnknown`; probes `PROBE_RICH` |

## 3. Properties

Each property is an element named after the property, with a `classname`:

| classname | Kind | Source |
|---|---|---|
| `Str`, `Num`, `Bool`, `ExprValue`, `PathValue`, `Ref`, `Obj` | String, Number, Boolean, Expression, Path, Reference, Container | golden |
| `Objs`, `Nums`, `Strs`, `Bools`, `Refs` | arrays | golden (`Objs`, `Strs`); others UNVERIFIED (Task 8) |
| `ExprValues`, `PathValues`, `I64`, `U64`, `Enum`, `I64s`, `U64s`, `Enums` | as named | UNVERIFIED (Task 8) |
| Any other classname is a named type (container) | golden (`StepType`, `SequenceFileData`, `Sequence`, ...) |

| Fact | Source |
|---|---|
| Container members sit in `<subprops>` | golden |
| Scalar value in `<value>`; empty is `<value/>` | golden |
| Numbers keep their text (`1.50` stays `1.50`) | probes `PROBE_RICH`; `XmlMeta.rawText` |
| Optional `<numericfmt>%#x</numericfmt>`, `<comment>` after the value | golden |
| Attributes seen on properties: `typename`, `xsi:type`, `classname`, `valueflags`, `instanceoverrideflags` | golden |
| Array holder: `<value lbound='[0]' ubound='[n]'>` with one `<value>` per element | golden |
| Empty array: `ubound='[]'` | golden |
| Scalar array elements: `<value arrayindex='[i]'>text</value>` | golden |
| Object array elements: `<value><Step name='...' typename='...' xsi:type='...'>` (element tag = class) | golden |
| Array element prototype `<elemproto>` | golden (`ResultList` with `TEResult`) |
| Multi-dimensional bounds `[0][0]` | UNVERIFIED (Task 8); `parseBounds` handles them |
| Element names that are JS-special (`constructor`, `__proto__`) | probes; reason we wrote our own parser (`src/files/xml/dom.ts`) |

## 4. Type list

| Fact | Source |
|---|---|
| `<typelist>` holds `<typedef alwayssavetype additionaltypeflags typelistordernum>` | golden |
| Each typedef wraps a root element with `isroottypedef typecategory timestamp typeversion typelastmodversion typeminprodversion typeflags flagsforinstances instanceoverrideflags valueflags` | golden |
| Step types have classname `StepType` | golden |
| A file that uses a step type must carry its typedef for TestStand to open it | UNVERIFIED (Task 8) |

## 5. SequenceFileData

Members in file order (golden): `Seq` (Objs of Sequence), `FileGlobalDefaults`, `ModelFile` (Path,
typename `Path`), `LoadOpt` `'UseStepLoadOpt'`, `UnloadOpt` `'UseStepUnloadOpt'`, `Version` `'0.0.0.0'`,
`BatchSync`, `SFGlobalsScope`, `Type`, `ModelOption` `0`, `Requirements { Links Strs }`.

| Fact | Source |
|---|---|
| `ModelOption` 0 = station model, 1 = file-specified, 2 = none | UNVERIFIED (Task 8); `src/files/xml/map.ts` |
| File globals live in `FileGlobalDefaults` (our doc: `fileGlobals`) | golden |

## 6. Sequence

Members (golden): `Parameters`, `Locals` (with `ResultList` Objs, elemproto `TEResult`), `Main`, `Setup`,
`Cleanup`, `RecordResults` (Bool), `RTS { Type, OptimizeNonReentrantCalls, EPNameExpr ... Priority }`,
`Requirements`, `FailureAction`.

| Fact | Source |
|---|---|
| Sequence name is the `name` attribute of `<Sequence>` | golden |
| `RTS.Type` 0..3 = Normal, Callback, Entry point, Subsequence-style kinds | UNVERIFIED (Task 8); `seqFromProp` |
| `RecordResults` is Bool (our factory uses a Number) | golden; note for the model lane |

## 7. Step

A step is `<Step name='..' typename='<StepType>' xsi:type='..'>`. Members: step-type instance props
(`Result`, `Limits`, `Comp`, `DataSource`, ...) then `TS`.

`TS` members in order (golden; `src/files/xml/step-codec.ts` `TS_ORDER`): Id, Icon, SData, PreCond, LoadOpt,
UnloadOpt, Mode, WindowActivation, ResultOption, StepFCSeqF, IgnoreRTE, UseMutex, MutexNameOrRef,
BatchSyncOpt, SwitchEnabled, VirtualDeviceName, SwitchOperation, RouteGroupConnect, RouteGroupDisconnect,
MulticonnectMode, OperationOrder, ConnectionLifetime, WaitForDebounce, PassAct, FailAct, PassActTarget,
FailActTarget, CustExpr, CustTrueAct, CustFalseAct, CustTrueActTarget, CustFalseActTarget, LoopType,
LoopWhile, LoopStatus, LoopIncrement, LoopInitialize, LoopOpt, PreExpr, PostExpr, StatusExpr,
CanSpecifyModule, CanEditCode, CanEditModulePrototype, CanEditParameterAdditionalResults, PrecondIntExe,
CustomResults, AdditionalResultsHints.

| Fact | Source |
|---|---|
| `TS.Id` like `ID#:...` | golden |
| `LoopType` values `NoLooping`, `Custom` | golden |
| `LoopType` values `Fixed`, `PassFailCount`; fields `LoopNumIterations`, `LoopPassCount`, `LoopFailCount` | UNVERIFIED (Task 8) |
| `Mode` values `Normal`, `Skip`, `Pass`, `Fail` | `Normal` golden; rest UNVERIFIED (Task 8) |
| NumericLimitTest: `Result{Error{Code,Msg,Occurred},Status,Numeric,ReportText,Common,Units}`, `Limits{ThresholdType,Nominal,Low,High,*Expr,Use*Expr}`, `Comp`, `CompExpr`, `UseCompExpr`, `InBuf`, `DataSource` | golden |
| Flow steps `NI_Flow_If/ElseIf/Else/End/For/ForEach/While/DoWhile/Break/Continue/Select/Case`, `NI_Goto` | UNVERIFIED (Task 8); `src/files/xml/flow.ts` |
| Flow condition lives in `ConditionExpr`; For uses `UseCustomLoop`, `NumLoops`, `LoopVariable`, `InitializationExpr`, `IncrementExpr` | ours-fixtures (`ours-teststand-branches.ts`); names UNVERIFIED (Task 8) |

### Module (SData) per adapter

| Adapter | SData typename / class | Call container | Source |
|---|---|---|---|
| None | `NoneStepAdditions` / `NoneModule` | none | golden |
| Python | `PythonStepAdditions` / `CPythonModule` | `PythonCall` (`CPythonCall`): `ModulePath`, `FunctionOrAttributeName`, `ClassName`, `Parameters` (Objs of `CPythonParameter`, typename `NI_PythonParameter`: `Name`, `Type` (7), `ArgumentValue`, `ArgumentDisplayValue`, `AdditionalResults`) | golden |
| DLL (C/C++) | `FlexCStepAdditions` / `FCModule` | `Call` (`ExternalCall`): `LibPath`, `Func`, `Parms` (Objs of `FCParameter`: `Name`, `Type`, `NumType`, ..., `ArgVal`, `ArgDisplayVal`, `Flags`) | golden |
| Sequence call | `SequenceCallStepAdditions` / `SeqCallModule`: `SFPath`, `SeqName`, `UseCurFile`, `Prms` | | UNVERIFIED (Task 8) |
| LabVIEW, .NET, CVI, ActiveX | see `ADAPTER_SHAPES` | | UNVERIFIED (Task 8) |
| Our own adapters (SCPI, LabFlow, TestFlow, ...) | `SQ_ModuleAdditions` with `Adapter` and `Json` strings | | ours; TestStand shows them as unknown data |

## 8. The older "Prop" grammar

`<TS:File><Prop Name Type TypeName><Value>...` is read (`src/files/xml/grammar-prop.ts`) and always saved in
the current grammar, with a warning. Seen only in ours-fixtures. That TestStand ever wrote it: UNVERIFIED (Task 8).

## 9. INI property files

Read by `src/files/ini/grammar.ts`; every fact UNVERIFIED (Task 8):

- `[Def, Root]` sections declare classes (`Seq = Objs`, `Seq[0] = Sequence`, `X = PathValue`).
- `[Root]` and `[Root.path]` sections hold values `Key.Path[i] = value`; strings quoted with `\"` escapes.
- Metadata keys: `%FLG:`, `%TYPE:`, `%NAME:`, `%CMT:`, `%LO:`, `%HI:`.
- Root sections may carry an index (`[UserList[0].Privileges]`) and arrays may list elements as `%[i] = value`
  (the users lane's reading, `src/shared/users/users-ini.ts`).
- `[TestStand] Version = "..."` header section.
- Station files: `StationGlobals.ini` (root `StationGlobals`), station options in `TestExec.ini`
  (`StationModel`, `TypePalettes`), `SearchDirectories.cfg` (`Directories[i].Path`, `SearchSubdirectories`,
  `Enabled`, `Extensions`). File names and members UNVERIFIED (Task 8).
- `Users.ini`: `UserList` and `UserGroupList` (or `GroupList`) of `User` objects with `LoginName`, `FullName`,
  `Password` (kept verbatim, never decoded), `Members`, `Privileges { GrantAll, Operate, Debug, Develop,
  Configure, Custom }` per `NI docs: Privileges.txt`.

## 10. Workspaces and projects

`.tsw` Data: `Projects` (Objs of `Project { Path }`); `.tpj` Data: `Items` (Objs of `File { Path }` and
`Folder { Name, Items }`). Paths relative to the file, backslash separators. All UNVERIFIED (Task 8);
`src/files/workspace.ts`, fixture `src/files/__fixtures__/station.ts`.
