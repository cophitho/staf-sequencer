# Step types

Every step type Test Sequencer knows, generated from the step catalog (`src/shared/steps/catalog.ts`,
`stepTypes()`) on 2026-12-14 and annotated by hand. For each type: the name it has in sequence files, the
palette category, the edit tabs of the Step Settings pane, the Step.* instance properties a new step gets
(Result.Error, Result.Status, Result.ReportText and Result.Common are on every step and are left out), and
where the catalog entry and the run-time behaviour live.

Paths are relative to `src/shared/steps/` (catalog entries, `builtins/`) and `src/engine/` (behaviours).
Flow control and the core types (Action, Sequence Call, Statement, Label) belong to the engine lane; the
executor runs them directly.

## How a step type runs

- A catalog entry (`StepTypeInfo`) says how to create the step and what the editor shows.
- A behaviour (`StepBehavior`, listed in `src/engine/steps/index.ts`) runs at action 16 (call module).
  Types without one call their code module and end Done.
- Block steps that loop (Sweep Loop, Stream Loop, Auto Schedule, Use Auto Scheduled Resource) implement
  `StepBehavior.loop` (begin, next, end) and set `StepTypeInfo.loops`.
- Custom step types (types in a sequence file or palette) run their Pre-Step and Post-Step substeps at
  actions 14 and 18. `src/engine/steps/custom.ts` has the same rules for hosts without the executor, plus
  the Edit substep, new steps from code templates and the version check.
- NI-only types (LabVIEW Utility, IO Configuration, IVI-C Native) load and save unchanged, are flagged in
  the editor, and fail with a clear message if run.

## Names that are ours

NI documents the dialogs of these types but not every property or file type name. Where NI gives a name we
use it (Step.LogicalName, Step.InstrOperation, Step.Configuration, Step.Readings, Step.Result.Reading on
the IVI types; Step.Result.NumPropertiesRead and NumPropertiesApplied on the Property Loader). These are
our choices:

- Data Streams and Sweep Loop file type names (`NI_NewCsvInputRecordStream`, `NI_NewCsvOutputRecordStream`,
  `NI_WriteRecord`, `NI_StreamLoop`, `NI_SweepLoop`) and their subproperty names.
- IVI file type names (`NI_IviDmm`, `NI_IviScope`, `NI_IviFgen`, `NI_IviDCPower`, `NI_IviTools`,
  `NI_IviSwitch`) and the subproperties of Configuration, Readings and the per-operation containers. The
  IVI steps drive standard SCPI over the station's instrument sessions instead of IVI-C class drivers. Soft
  front panels do not exist for SCPI sessions; those operations print a warning.
- The Property Loader row layout for containers and arrays (NI shows these only as screenshots). A
  container is `{Container}` in the value column followed by one row per field; an array is
  `{Array:<type>}` followed by `[i]` rows. Scalars, aliases (`<AliasName>` columns and `.pla` files) and
  `<PropertyGroup>` markers follow NI's text format; `.csv`, `.txt` (tab) and `.xlsx` files are read and
  written.

## Station configuration the types read

- `StationOptions.InstrumentSessions` (or `LogicalNames`): logical name to resource string (`TCPIP0::...`,
  `USB0::...`, `ASRL1::INSTR`, `SIM::DMM`, `SIM::PSU`, `SIM::SCOPE`, `SIM::FGEN`, `SIM::SWITCH`). A name
  that is already a resource string opens directly. Sessions are shared by every execution on the
  station, locked per step, and closed when the last execution that used them ends.
- `StationOptions.SwitchRoutes`: route name to `"<switch logical name>:<channel list>"`, or a container
  with Device, Channels and optional From and To (used by SwitchFindRoute and the IVI Switch
  Source/Destination).
- Values read from `SIM::` resources are marked simulated, and results and reports label them so.

## Catalog


### Tests

**Pass/Fail Test** (`PassFailTest`)
- Catalog: `builtins/tests.ts`; behaviour: `steps/tests.ts`
- Edit tabs: Data Source
- Properties: `Result.PassFail`, `InBuf`, `DataSource`

**Numeric Limit Test** (`NumericLimitTest`)
- Catalog: `builtins/tests.ts`; behaviour: `steps/tests.ts`
- Edit tabs: Limits, Data Source
- Properties: `Result.Numeric`, `Result.Units`, `Limits.Low`, `Limits.High`, `Limits.LowExpr`, `Limits.HighExpr`, `Limits.UseLowExpr`, `Limits.UseHighExpr`, `Limits.Nominal`, `Limits.LowThreshold`, `Limits.HighThreshold`, `RawLimits.Low`, `RawLimits.High`, `RawLimits.Nominal`, `Comp`, `CompExpr`, `UseCompExpr`, `ThresholdType`, `NumericFormat`, `InBuf`, `DataSource`

**Multiple Numeric Limit Test** (`NI_MultipleNumericLimitTest`)
- Catalog: `builtins/tests.ts`; behaviour: `steps/tests.ts`
- Edit tabs: Limits, Data Source
- Properties: `Result.Measurement[]`, `DataSource`, `NumericArray[]`, `UseIndividualDataSources`, `DataSourceArray[]`, `ExpectedNumMeasure`, `ExtraDataAction`, `MeasToRepeat`, `ExtraMeasAction`, `InBuf`

**String Value Test** (`StringValueTest`)
- Catalog: `builtins/tests.ts`; behaviour: `steps/tests.ts`
- Edit tabs: Limits, Data Source
- Properties: `Result.String`, `Limits.String`, `Limits.StringExpr`, `Limits.UseStringExpr`, `Comp`, `CompExpr`, `UseCompExpr`, `InBuf`, `DataSource`


### Actions

**Action** (`Action`)
- Catalog: `builtins/core.ts`; behaviour: `executor (callModule)`
- Edit tabs: Module


### Message Popup

**Message Popup** (`MessagePopup`)
- Catalog: `builtins/actions.ts`; behaviour: `steps/actions.ts`
- Edit tabs: Text and Buttons, Options, Layout
- Properties: `Result.ButtonHit`, `Result.Response`, `TitleExpr`, `MessageExpr`, `MessageFontData`, `Button1Label`, `Button2Label`, `Button3Label`, `Button4Label`, `Button5Label`, `Button6Label`, `ButtonFontData`, `ShowResponse`, `NumberLines`, `MaxResponseLength`, `RespFontData`, `DefaultResponseExpr`, `FileData.Enabled`, `FileData.Path`, `FileData.IsUrl`, `ActiveCtrl`, `DefaultButton`, `CancelButton`, `TimerButton`, `TimeToWait`, `Position.Top`, `Position.Left`, `CenterDialog`, `Modal`, `Floating`, `CtrlArrangement`, `ButtonLocation`, `ButtonAlignment`, `ResizeDialog`


### Call Executable

**Call Executable** (`CallExecutable`)
- Catalog: `builtins/actions.ts`; behaviour: `steps/actions.ts`
- Edit tabs: Call Settings, Wait Options, Standard Input, Standard Output/Error
- Properties: `Result.ExitCode`, `Executable`, `ExecutableExpr`, `SpecifyExeByExpr`, `ExecutableCalled`, `Arguments`, `WaitCondition`, `TimeToWait`, `InitialWindowState`, `TerminateOnAbort`, `StoreProcessHandle`, `ProcessHandleExpr`, `ProcessHandle`, `ProcessHandlePtr`, `ExitCodeStatusAction`, `ExitCodeErrorAction`, `SetErrorCodeToExitCode`, `RemoteSettings.Enabled`, `RemoteSettings.Host`, `RemoteSettings.HostByExpr`, `RemoteSettings.Port`, `RemoteSettings.Password`, `RemoteSettings.PasswordByExpr`, `StdInput.Type`, `StdInput.Source`, `StdInput.IsExpr`, `StdOutput.Dest`, `StdOutput.Expr`, `StdOutput.IsExpr`, `StdOutput.Text`, `WorkingDir.Source`, `WorkingDir.Expr`, `WorkingDir.IsExpr`, `StdError.Dest`, `StdError.Expr`, `StdError.IsExpr`, `StdError.Text`, `Action`


### Additional Results

**Additional Results** (`NI_AdditionalResults`)
- Catalog: `builtins/actions.ts`; behaviour: `steps/actions.ts`
- Edit tabs: Additional Results


### FTP Files

**FTP Files** (`NI_FTPFiles`)
- Catalog: `builtins/actions.ts`; behaviour: `steps/actions.ts, steps/ftp.ts`
- Edit tabs: FTP Files
- Properties: `RemoteHost`, `RemoteHostByExpr`, `FTPUsername`, `FTPPassword`, `FilesToFTP[]`


### Sequence Call

**Sequence Call** (`SequenceCall`)
- Catalog: `builtins/core.ts`; behaviour: `executor`
- Edit tabs: Module


### Statement

**Statement** (`Statement`)
- Catalog: `builtins/core.ts`; behaviour: `executor`
- Edit tabs: Expression


### Label

**Label** (`Label`)
- Catalog: `builtins/core.ts`; behaviour: `executor`
- Edit tabs: none


### Flow Control

**If** (`If`)
- Catalog: `builtins/flow.ts`; behaviour: `executor (flow-blocks.ts)`
- Edit tabs: Conditions
- Properties: `ConditionExpr`

**Else If** (`ElseIf`)
- Catalog: `builtins/flow.ts`; behaviour: `executor (flow-blocks.ts)`
- Edit tabs: Conditions
- Properties: `ConditionExpr`

**Else** (`Else`)
- Catalog: `builtins/flow.ts`; behaviour: `executor (flow-blocks.ts)`
- Edit tabs: none

**For** (`For`)
- Catalog: `builtins/flow.ts`; behaviour: `executor (flow-blocks.ts)`
- Edit tabs: For Loop
- Properties: `UseCustomLoop`, `NumLoops`, `LoopVariable`, `InitializationExpr`, `ConditionExpr`, `IncrementExpr`

**For Each** (`ForEach`)
- Catalog: `builtins/flow.ts`; behaviour: `executor (flow-blocks.ts)`
- Edit tabs: For Each Loop
- Properties: `ArrayExpr`, `IterationVariable`, `OffsetVariable`

**While** (`While`)
- Catalog: `builtins/flow.ts`; behaviour: `executor (flow-blocks.ts)`
- Edit tabs: Conditions
- Properties: `ConditionExpr`

**Do While** (`DoWhile`)
- Catalog: `builtins/flow.ts`; behaviour: `executor (flow-blocks.ts)`
- Edit tabs: Conditions
- Properties: `ConditionExpr`

**Break** (`Break`)
- Catalog: `builtins/flow.ts`; behaviour: `executor (flow-blocks.ts)`
- Edit tabs: none

**Continue** (`Continue`)
- Catalog: `builtins/flow.ts`; behaviour: `executor (flow-blocks.ts)`
- Edit tabs: none

**Select** (`Select`)
- Catalog: `builtins/flow.ts`; behaviour: `executor (flow-blocks.ts)`
- Edit tabs: Select
- Properties: `ItemExpr`

**Case** (`Case`)
- Catalog: `builtins/flow.ts`; behaviour: `executor (flow-blocks.ts)`
- Edit tabs: Case
- Properties: `ItemExpr`, `IsDefault`

**Goto** (`Goto`)
- Catalog: `builtins/flow.ts`; behaviour: `executor (flow-blocks.ts)`
- Edit tabs: Destination
- Properties: `Target`

**End** (`End`)
- Catalog: `builtins/flow.ts`; behaviour: `executor (flow-blocks.ts)`
- Edit tabs: none

**Sweep Loop** (`NI_SweepLoop`)
- Catalog: `builtins/datastreams.ts`; behaviour: `steps/datastreams.ts, steps/sweep.ts`
- Edit tabs: Sweep Parameters, Input, Output, Loop Information; looping block step
- Properties: `Mode`, `Parameters[]`, `Input.Enabled`, `Input.Source`, `Input.FilePath`, `Input.FilePathByExpr`, `Input.DataTag`, `Input.IgnoreCase`, `Input.SkipLines`, `Input.Separator`, `Input.Stream`, `Input.AutoClose`, `Output.Enabled`, `Output.Dest`, `Output.PathByExpr`, `Output.Directory`, `Output.FileName`, `Output.DataTag`, `Output.FileOpenMode`, `Output.Separator`, `Output.Stream`, `Output.AutoClose`, `LoopInfo.Offset`, `LoopInfo.Iteration`


### Synchronization

**Lock** (`Lock`)
- Catalog: `builtins/sync.ts`; behaviour: `steps/sync.ts`
- Edit tabs: Lock Settings
- Properties: `Result.TimeoutOccurred`, `NameOrRefExpr`, `LifetimeRefExpr`, `Lifetime`, `AlreadyExistsExpr`, `TimeoutEnabled`, `TimeoutExpr`, `ErrorOnTimeout`, `NumThreadsWaitingExpr`, `Operation`, `LockLifetime`, `CreateIfDoesNotExist`

**Rendezvous** (`Rendezvous`)
- Catalog: `builtins/sync.ts`; behaviour: `steps/sync.ts`
- Edit tabs: Rendezvous Settings
- Properties: `Result.TimeoutOccurred`, `NameOrRefExpr`, `LifetimeRefExpr`, `Lifetime`, `AlreadyExistsExpr`, `TimeoutEnabled`, `TimeoutExpr`, `ErrorOnTimeout`, `RendezvousCountExpr`, `NumThreadsWaitingExpr`, `Operation`, `RendezvousCountOutExpr`

**Queue** (`Queue`)
- Catalog: `builtins/sync.ts`; behaviour: `steps/sync.ts`
- Edit tabs: Queue Settings
- Properties: `Result.TimeoutOccurred`, `NameOrRefExpr`, `LifetimeRefExpr`, `Lifetime`, `AlreadyExistsExpr`, `TimeoutEnabled`, `TimeoutExpr`, `ErrorOnTimeout`, `MaxNumElementsExpr`, `MaxNumElementsOutExpr`, `NumThreadsWaitingEnqueueExpr`, `NumThreadsWaitingDequeueExpr`, `Operation`, `NumElementsExpr`, `DataExpr`, `ByRef`, `EnqueueLocation`, `DequeueLocation`, `FullQueueOption`, `RemoveElement`, `WhichQueueExpr`

**Notification** (`Notification`)
- Catalog: `builtins/sync.ts`; behaviour: `steps/sync.ts`
- Edit tabs: Notification Settings
- Properties: `Result.TimeoutOccurred`, `NameOrRefExpr`, `LifetimeRefExpr`, `Lifetime`, `AlreadyExistsExpr`, `TimeoutEnabled`, `TimeoutExpr`, `ErrorOnTimeout`, `NumThreadsWaitingExpr`, `Operation`, `DataExpr`, `ByRef`, `WhichNotificationExpr`, `IsSetExpr`, `IsAutoClearExpr`, `AutoClear`, `PulseNotifyOpt`

**Wait** (`Wait`)
- Catalog: `builtins/sync.ts`; behaviour: `steps/sync.ts`
- Edit tabs: Wait Settings
- Properties: `Result.TimeoutOccurred`, `TimeoutEnabled`, `TimeoutExpr`, `ErrorOnTimeout`, `ThreadRefExpr`, `SeqCallName`, `SeqCallStepGroupIdx`, `WaitForTarget`, `TimeExpr`, `ExecutionRefExpr`, `SpecifyBySeqCall`

**Batch Synchronization** (`BatchSynchronization`)
- Catalog: `builtins/sync.ts`; behaviour: `steps/sync.ts`
- Edit tabs: Batch Synchronization Settings
- Properties: `Result.TimeoutOccurred`, `TimeoutEnabled`, `TimeoutExpr`, `ErrorOnTimeout`, `Operation`, `SectionNameExpr`, `SectionType`

**Auto Schedule** (`AutoSchedule`)
- Catalog: `builtins/sync.ts`; behaviour: `steps/sync.ts`
- Edit tabs: Auto Schedule Settings; looping block step
- Properties: `Result.TimeoutOccurred`, `TimeoutEnabled`, `TimeoutExpression`, `TimeoutIsRuntimeError`, `DisplayRuntimeDescription`

**Use Auto Scheduled Resource** (`UseAutoScheduledResource`)
- Catalog: `builtins/sync.ts`; behaviour: `steps/sync.ts`
- Edit tabs: Auto Scheduled Resource Settings; looping block step
- Properties: `ResourceExpressions[]`, `SelectedResourceExpression`

**Semaphore** (`Semaphore`)
- Catalog: `builtins/sync.ts`; behaviour: `steps/sync.ts`
- Edit tabs: Semaphore Settings
- Properties: `Result.TimeoutOccurred`, `NameOrRefExpr`, `LifetimeRefExpr`, `Lifetime`, `AlreadyExistsExpr`, `AutoRelease`, `TimeoutEnabled`, `TimeoutExpr`, `ErrorOnTimeout`, `InitialCountExpr`, `NumThreadsWaitingExpr`, `Operation`, `InitialCountOutExpr`, `AcquireLifetime`, `CurrentCountExpr`

**Batch Specification** (`BatchSpecification`)
- Catalog: `builtins/sync.ts`; behaviour: `steps/sync.ts`
- Edit tabs: Batch Settings
- Properties: `NameOrRefExpr`, `LifetimeRefExpr`, `Lifetime`, `AlreadyExistsExpr`, `Operation`, `ThreadRefExpr`, `OrderNumExpr`, `NumThreadsWaitingExpr`, `NumThreadsInBatchExpr`, `DefaultBatchSyncExpr`, `DefaultBatchSyncOutExpr`

**Thread Priority** (`ThreadPriority`)
- Catalog: `builtins/sync.ts`; behaviour: `steps/sync.ts`
- Edit tabs: Thread Priority Settings
- Properties: `Operation`, `SetPriorityExpr`, `GetPriorityExpr`

**CPU Affinity** (`CPUAffinity`)
- Catalog: `builtins/sync.ts`; behaviour: `steps/sync.ts`
- Edit tabs: CPU Affinity Settings
- Properties: `Operation`, `Expr`


### Database

**Open Database** (`OpenDatabase`)
- Catalog: `builtins/database.ts`; behaviour: `steps/database.ts, db/*`
- Edit tabs: Data Link
- Properties: `ConnectionString`, `DatabaseHandle`

**Open SQL Statement** (`OpenSQLStatement`)
- Catalog: `builtins/database.ts`; behaviour: `steps/database.ts, db/*`
- Edit tabs: SQL Statement, Advanced
- Properties: `PageSize`, `CommandTimeout`, `CacheSize`, `MaxRecordsToSelect`, `CursorType`, `CursorLocation`, `MarshalOptions`, `LockType`, `CommandType`, `DatabaseHandle`, `StatementHandle`, `SQLStatement`, `NumberOfRecordsSelected`, `RequiresParameters`

**Close SQL Statement** (`CloseSQLStatement`)
- Catalog: `builtins/database.ts`; behaviour: `steps/database.ts, db/*`
- Edit tabs: Close SQL Statement
- Properties: `StatementHandle`

**Close Database** (`CloseDatabase`)
- Catalog: `builtins/database.ts`; behaviour: `steps/database.ts, db/*`
- Edit tabs: Close Database
- Properties: `DatabaseHandle`

**Data Operation** (`DataOperation`)
- Catalog: `builtins/database.ts`; behaviour: `steps/database.ts, db/*`
- Edit tabs: Record/Operation, Column/Parameter Values
- Properties: `StatementHandle`, `RecordToOperateOn`, `RecordIndex`, `Operation`, `ColumnListSource`, `ColumnList[]`, `SQLStatement`


### Data Streams

**New CSV Input Stream** (`NI_NewCsvInputRecordStream`)
- Catalog: `builtins/datastreams.ts`; behaviour: `steps/datastreams.ts, steps/csvstream.ts`
- Edit tabs: New CSV Input Record Stream
- Properties: `FilePath`, `FilePathByExpr`, `StreamRef`, `FieldMapping`, `Separator`, `ScanForTag`, `Tag`, `IgnoreCase`, `SkipLinesEnabled`, `SkipLines`, `ParsePrototype`, `Prototype`, `AllowExtraFields`

**New CSV Output Stream** (`NI_NewCsvOutputRecordStream`)
- Catalog: `builtins/datastreams.ts`; behaviour: `steps/datastreams.ts, steps/csvstream.ts`
- Edit tabs: New CSV Output Record Stream
- Properties: `FilePath`, `FilePathByExpr`, `FileOpenMode`, `AutoFlush`, `Separator`, `StreamRef`, `Tag`, `FieldHeaders`, `SpecifyPrototype`, `HeaderMapping`, `AttachToExecution`, `StreamName`, `ExecutionStreamRef`, `RecordsToDisplay`

**Write Record** (`NI_WriteRecord`)
- Catalog: `builtins/datastreams.ts`; behaviour: `steps/datastreams.ts, steps/csvstream.ts`
- Edit tabs: Write Record
- Properties: `Stream`, `Record`, `Mapping`

**Stream Loop** (`NI_StreamLoop`)
- Catalog: `builtins/datastreams.ts`; behaviour: `steps/datastreams.ts, steps/csvstream.ts`
- Edit tabs: Stream Loop; looping block step
- Properties: `Input.Stream`, `Input.AutoClose`, `Input.Record`, `Input.Mapping`, `Input.Iteration`, `Output.Enabled`, `Output.Stream`, `Output.AutoClose`, `Output.Record`, `Output.UseInputRecord`, `Output.Mapping`


### Property Loader

**Property Loader** (`NI_PropertyLoader`)
- Catalog: `builtins/propertyloader.ts`; behaviour: `steps/propertyloader.ts, steps/plformat.ts`
- Edit tabs: Step Settings, Target File and Source Settings
- Properties: `Result.NumPropertiesRead`, `Result.NumPropertiesApplied`, `Sources[]`, `TargetFile`, `TargetSequence`, `ImportValuesTo`, `RelatedExecutions`, `WhenNotInSource`, `WhenNotInDestination`, `StepIdentifier`, `DecimalPoint`, `LogData`

**Legacy Property Loader** (`PropertyLoader`)
- Catalog: `builtins/propertyloader.ts`; behaviour: `steps/propertyloader.ts, steps/plformat.ts`
- Edit tabs: Edit Property Loader
- Properties: `Result.NumPropertiesRead`, `Result.NumPropertiesApplied`, `ColumnListSource`, `ColumnList[]`, `PropertiesListSource`, `PropertiesList[]`, `DataSourceType`, `Database.SQLStatementHandle`, `Database.SQLStatement`, `Database.StepNameColumn`, `File.Path`, `File.DecimalPoint`, `File.UseExpr`, `File.FileExpr`, `File.Format`, `File.StartMarkerExpr`, `File.EndMarkerExpr`, `File.Skip`, `File.MapColumnsUsingFirstRow`, `File.ColumnMapping`, `SequenceFile`, `Sequence`, `ExpandToRelatedExecutions`, `UseCurrentSequence`, `UseCurrentFile`, `ImportAll`, `StartMarkerMissingAction`


### Instruments

**IVI-C Native** (`NI_IviCNative`)
- Catalog: `builtins/custom.ts`; behaviour: `none (NI-only, flagged)`
- Edit tabs: none

**Dmm** (`NI_IviDmm`)
- Catalog: `builtins/instruments.ts`; behaviour: `steps/instruments.ts, instruments/*, io/*`
- Edit tabs: Edit IVI Dmm
- Properties: `Result.Reading.Data`, `LogicalName`, `InstrOperation`, `SettingsSource`, `Configuration.Function`, `Configuration.Range`, `Configuration.Resolution`, `Configuration.SampleCount`, `Configuration.TriggerCount`, `Configuration.SampleTrigger`, `Configuration.SampleIntervalMs`, `Configuration.TriggerSource`, `SoftFrontPanel.WaitForClose`, `Readings.Destination`, `Readings.TimeoutMs`, `Readings.StatusOnTimeout`, `Readings.StatusIfOverRange`, `Readings.CopyDataToResults`, `GetInfo.Destination`

**Scope** (`NI_IviScope`)
- Catalog: `builtins/instruments.ts`; behaviour: `steps/instruments.ts, instruments/*, io/*`
- Edit tabs: Edit IVI Scope
- Properties: `Result.Reading[]`, `LogicalName`, `InstrOperation`, `SettingsSource`, `Configuration.Channels[]`, `Configuration.SecondsPerDiv`, `Configuration.TriggerSource`, `Configuration.TriggerLevel`, `SoftFrontPanel.WaitForClose`, `Readings.Destination`, `Readings.TimeoutMs`, `Readings.StatusOnTimeout`, `Readings.StatusIfOverRange`, `Readings.CopyDataToResults`, `Readings.Channels`, `GetInfo.Destination`

**Fgen** (`NI_IviFgen`)
- Catalog: `builtins/instruments.ts`; behaviour: `steps/instruments.ts, instruments/*, io/*`
- Edit tabs: Edit IVI Fgen
- Properties: `LogicalName`, `InstrOperation`, `SettingsSource`, `Configuration.Channel`, `Configuration.Waveform`, `Configuration.Frequency`, `Configuration.Amplitude`, `Configuration.Offset`, `Configuration.OutputEnabled`, `SoftFrontPanel.WaitForClose`, `GetInfo.Destination`

**Power Supply** (`NI_IviDCPower`)
- Catalog: `builtins/instruments.ts`; behaviour: `steps/instruments.ts, instruments/*, io/*`
- Edit tabs: Edit IVI Power Supply
- Properties: `Result.Reading[]`, `LogicalName`, `InstrOperation`, `SettingsSource`, `Configuration.Channel`, `Configuration.Voltage`, `Configuration.CurrentLimit`, `Configuration.OVPLimit`, `Configuration.OutputEnabled`, `SoftFrontPanel.WaitForClose`, `Readings.Channels`, `Readings.Measurement`, `Readings.Destination`, `ResetOutputProtection.Channel`, `GetInfo.Destination`

**Tools** (`NI_IviTools`)
- Catalog: `builtins/instruments.ts`; behaviour: `steps/instruments.ts, instruments/*, io/*`
- Edit tabs: Edit IVI Tools
- Properties: `LogicalName`, `InstrOperation`, `SettingsSource`, `SoftFrontPanel.WaitForClose`, `Init.Reset`, `Init.IdQuery`, `SelfTest.ResultCode`, `SelfTest.Message`, `SessionInfo.Resource`, `SessionInfo.Simulated`, `SessionInfo.Identification`, `RevisionQuery.Driver`, `RevisionQuery.Firmware`, `ErrorQuery.ErrorCode`, `ErrorQuery.Message`, `ErrorInfo.Code`, `ErrorInfo.Description`, `Attributes.List[]`


### Switching

**Switch** (`NI_IviSwitch`)
- Catalog: `builtins/switching.ts`; behaviour: `steps/switching.ts, instruments/switching.ts`
- Edit tabs: Edit IVI Switch
- Properties: `LogicalName`, `InstrOperation`, `SettingsSource`, `IviOperation`, `ConnectDisconnect.Action`, `ConnectDisconnect.Source`, `ConnectDisconnect.Destination`, `ScanningConfig.ScanList`, `ScanningConfig.TriggerInput`, `ScanningConfig.Continuous`, `Wait.MaxTimeMs`, `Configure.ConfigurationChannels`, `Configure.SourceChannels`, `SwitchExecutive.Operation`, `SwitchExecutive.RoutesToConnect`, `SwitchExecutive.RoutesToDisconnect`, `SwitchExecutive.MulticonnectMode`, `SwitchExecutive.WaitForDebounce`, `GetInfo.Destination`


### LabVIEW Utility

**Check Remote System Status** (`NI_LabVIEWCheckRemoteSystemStatus`)
- Catalog: `builtins/custom.ts`; behaviour: `none (NI-only, flagged)`
- Edit tabs: none

**Run VI Asynchronously** (`NI_LabVIEWRunVIAsynchronously`)
- Catalog: `builtins/custom.ts`; behaviour: `none (NI-only, flagged)`
- Edit tabs: none

**Deploy Library** (`NI_LabVIEWDeployLibrary`)
- Catalog: `builtins/custom.ts`; behaviour: `none (NI-only, flagged)`
- Edit tabs: none

**Run LV NXG VI Asynchronously** (`NI_LabVIEWNXGRunVIAsynchronously`)
- Catalog: `builtins/custom.ts`; behaviour: `none (NI-only, flagged)`
- Edit tabs: none


### IO Configuration

**Create Sessions and Apply Configuration** (`NI_IOConfigCreateSessionsAndApply`)
- Catalog: `builtins/custom.ts`; behaviour: `none (NI-only, flagged)`
- Edit tabs: none

**Apply Configuration** (`NI_IOConfigApplyConfiguration`)
- Catalog: `builtins/custom.ts`; behaviour: `none (NI-only, flagged)`
- Edit tabs: none

**Close Sessions** (`NI_IOConfigCloseSessions`)
- Catalog: `builtins/custom.ts`; behaviour: `none (NI-only, flagged)`
- Edit tabs: none


## Custom step types

`src/shared/steps/builtins/custom.ts` (data model) and `src/engine/steps/custom.ts` (run and edit time):

- Step Type Properties dialog tabs, in NI's order: General, Menu, Substeps, Default Run Options, Default
  Post Actions, Default Expressions, Default Preconditions, Default Looping, Default Switching, Default
  Synchronization, Disable Properties, Code Templates, Version (`STEP_TYPE_PROPERTY_TABS`,
  `stepTypeProperties`, `applyStepTypeProperties`, which marks the type modified).
- Substeps: Pre-Step and Post-Step run around the module in the listed order, Post-Step even after a
  module error (a Post-Step substep can clear Step.Result.Error.Occurred). Edit substeps open their dialog
  module on a copy of the step; OK keeps the edits, Cancel discards them. Custom substeps run from the
  step's context menu.
- Code templates: a new step copies the template's module call for its adapter (`newStepFromTemplate`).
- Versions: `compareTypeVersions`, `stepTypeCompatibility` (same, fileNewer, loadedNewer, conflict; a
  conflict is never resolved silently), `upgradeStepInstance` (adds new instance properties, keeps values),
  `typeUsableBy` (Earliest Version against the engine version).
