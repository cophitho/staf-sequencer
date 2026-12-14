# Coming from TestStand

Test Sequencer uses TestStand's concepts and file format, so most of what you know carries over. This page
lists what maps one to one, what is different, and how to move a station.

## Same as TestStand

- **Sequence files:** open your XML `.seq` files directly. Unknown elements are kept and written back.
- **Structure:** sequences with Setup, Main and Cleanup; locals, parameters, file globals and station globals.
- **Step types:** Pass/Fail, Numeric Limit, Multiple Numeric Limit, String Value, Action, Sequence Call,
  Statement, Label, Message Popup, Call Executable, Property Loader, flow control, synchronization, database
  and data stream steps. Custom step types with substeps.
- **Expressions:** the same language and all 84 functions, with `RunState` and `ThisContext`.
- **Execution:** the same step execution order, preconditions, pre and post expressions, status expressions,
  looping, post actions and run-time error handling.
- **Process models:** Sequential, Parallel and Batch, with Test UUTs and Single Pass, model callbacks and
  model plug-ins.
- **Reports and database logging:** HTML, XML, ATML and text reports; the default database schema.
- **Users and privileges:** the same privilege tree. `Users.ini` imports.

## Different

- **Binary `.seq` files** need converting to XML once. Test Sequencer calls TestStand's own converter if
  TestStand is installed on the machine; otherwise save them as XML from TestStand first. The original file is
  never changed.
- **Not every dialog box exists yet:** see [What's built](whats-built.md) for the list.
- **No DAQ class steps.** Instrument class steps cover SCPI instruments.
- **LabVIEW code modules** run through LabFlow, or through the LabVIEW Runtime on Windows.
- **Windows-only adapters** (COM, .NET Framework, 32-bit DLLs) are written but not yet tested on Windows.
- **Runs on macOS and Linux too**, not only Windows.
- **TestFlow Agent built in:** describe a change in plain words and it edits the sequence for you.

## Move a station

1. Install Test Sequencer on the station.
2. Save your sequence files as XML in TestStand (or let Test Sequencer convert them; see above).
3. Import station globals, station options and `Users.ini` with File > Import.
4. Open your sequence, check the code modules resolve (the Sequence Analyzer flags missing ones), and run
   Single Pass.
5. For operator stations, install the runtime-only build, which opens straight into the operator interface.

Found something that behaves differently from TestStand? [Open an issue](https://github.com/AKamaly/test-sequencer/issues/new/choose)
with the `.seq` file if you can share it.

TestStand and LabVIEW are trademarks of National Instruments. Test Sequencer is not affiliated with National
Instruments or Emerson.
