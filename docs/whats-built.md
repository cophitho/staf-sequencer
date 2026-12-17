# What's built

STAF Sequencer follows TestStand's model closely, but it is not finished. This page lists, honestly, what is in the app today and what is not.

## Summary

| Area | State |
|---|---|
| Sequence file format (XML, INI) | Read and write without loss. Binary `.seq` needs TestStand's converter once. |
| Step types | Tests, actions, flow control, synchronization, database, data streams, Property Loader, SCPI instrument class steps, switching, custom step types. No DAQ class steps yet. |
| Engine | The 37-action step execution order, all 84 expression functions, Sequential, Parallel and Batch process models, callbacks, debugging. |
| Code modules | Python, .NET, C/C++ DLL, SCPI, executables: tested on macOS. COM, .NET Framework, 32-bit DLLs and the LabVIEW Runtime: written, not yet tested on Windows. LabVIEW VIs through LabFlow. |
| Reports and databases | HTML, XML, ATML, text, PDF. Database logging in the default schema on SQLite, PostgreSQL, SQL Server, MySQL. |
| Operator interfaces | Simple, Full-featured, Production Manufacturing UI (FPY, Pass/Fail, live progress bar, task recipes, barcode scan-to-test), Custom UI Profiles, and Visual Operator UI Builder (`STAF UI Studio`). |
| Dialog boxes | 90 of 160 built (6 more do not apply). Lists below. |

## Dialog boxes built (90)

Names follow TestStand's documentation so you can find the one you know.

- Add File To Workspace
- Add Tools Menu Item
- Advanced Result Processing Settings
- Array Bounds
- Attributes
- Batch Results
- Breakpoint Settings
- Browse Sequence Context and Variables
- Close All Windows Modified Files
- Configure Environment
- Configure External Viewers
- Configure Sequence Analyzer Available Rules
- Configure Type Palettes
- Customize Tools Menu
- Database Options
- Debug Options
- Edit Breakpoints/Watch Expressions
- Edit Data Type Flags
- Edit Enumeration Value
- Edit Enumerators
- Edit Flags
- Edit Paths
- Edit Paths in Files
- Edit Search Directories
- Error
- Export Items to File
- Export Tools Menu
- Expression Browser
- File Format Options
- Find/Replace
- Find/Replace in Files
- Get Latest Version
- Import/Export Properties
- Import Items from File
- Incomplete Executions
- IO Configuration
- Load Sequence Prototype
- Lock/Unlock File
- Logout Modified Files
- Loop on Selected Steps
- Manage Result Processing Configurations
- Model Options
- Modify Boolean Value
- Modify Numeric Value
- Modify Reference Value
- Modify String Value
- New User
- Numeric Format
- Offline Results File Generation Options
- Open File
- Open Multiple File
- Optional Parameters
- Password Protect Type Definitions
- Precondition Builder
- Preconditions
- Properties
- Quick Drop
- Replace Text in All Paths
- Report Options
- Result Processing
- Rule Settings
- Run-Time Error
- Save All Modified Files
- Select Directory
- Select Multiple Directory
- Select Sequence File
- Select Sequence File Callbacks
- Sequence Analyzer Options
- Sequence Editor Options
- Sequence File Documentation
- Sequence File Properties
- Sequence Properties
- Shutdown Modified Files
- Smart Rename
- Source Code Control Operations
- Specify Sequence Call Expressions
- Station Options
- Step Properties
- Type Properties
- UUT Information (Batch Model)
- UUT Information (Parallel Model)
- UUT Information (Sequential Model)
- Unlock Type Definitions
- Use Unique Ids
- User/Group Properties
- Watch Expression Settings
- Workspace Browser
- Workspace Documentation
- Workspace Folder Properties
- Workspace Object Properties

## Dialog boxes not built yet (70)

Most of these are advanced configuration dialogs. Where one is missing, the same setting is usually reachable through Step Settings, the Variables pane, or the station's files. Tell us which one blocks you: [open an issue](https://github.com/cophitho/test-sequencer/issues/new/choose).

- -17600: Failed to Load VI
- Backup Prompt
- Basic Step Time Report Configuration
- Block Structure
- Build SQL Select Statement
- Choose Code Template
- Code Template Parse Error
- Configuration Properties
- Configuration VI Passwords To Use
- Configure Default Additional Results
- Configure Parameter Filter
- Configure Preconfigured Additional Results
- Configure Property Node
- Create Code Templates
- Create Columns
- Create Custom Data Type from Cluster
- Create/Update Custom Data Type from .NET Enum
- Create/Update Custom Data Type from CVI Struct
- Create/Update Custom Data Type from CVI and C/C++ Enum
- Create/Update Custom Data Type from LabVIEW Enum
- Create/Update Custom Data Type from Python Enum
- Data Link Properties
- Edit Analysis Module
- Edit Code Template
- Edit Data Link
- Edit Property Value
- Edit Rule
- Edit Rule Settings Enumeration Items
- Edit Rule Settings Enumerations
- Edit Step List Configurations
- Errors/Warnings
- Expression Editing Options
- File Conflict
- File Not Found
- GLL Source Code Files Dialog
- IO Configurations Options
- IO Session
- Import/Update Automatic Properties Panel Types from .NET Assembly
- Installer Cache
- Legacy Import/Export Properties
- Legacy Model Switcher
- Modified Types Warning
- Preload Progress
- Problem Reading Function Parameter List
- Prototypes Conflict
- Replace Step Code
- Resolve Differences Between Function Call and Prototype
- Resolve File Saving Conflict
- Schema Validation
- Select Code Templates To Add To Step Type
- Select Data Link
- Select Module From GLL
- Select Module From Project
- Select Types
- Select a Class Member From LabVIEW Class
- Select a Class Member from LabVIEW Project
- Select a Class from LabVIEW LLB
- Select a Class from LabVIEW Packed Project Library
- Select a Class from LabVIEW Project
- Select a VI
- Select a VI from LabVIEW Packed Project Library
- Specify Parameter as Array or Pointer
- Step Type Menu Editor
- Step Type Properties
- Time Limit Exceeded
- Traversing Options
- Type Conflict In File
- Update VI Calls
- Values Conflict
- Warning Unsupported Engine Options Included

## Do not apply (6)

- Edit LabVIEW NXG VI Call: LabVIEW NXG was discontinued; NXG steps load, save and edit as unsupported-adapter steps.
- Import/Update from Specification Compliance Manager (SCM) Tool: Specification Compliance Manager is an NI product; spec import is the Specifications pane.
- ODBC Data Source Administrator: a Windows system tool; data sources are entered as connection strings in Database Options.
- Run LV NXG VI Asynchronously Step Configuration: LabVIEW NXG was discontinued; these steps load and save as unsupported-adapter steps.
- TestStand Remote EXE Server: configures Windows DCOM for NI remote calls; our remote sequence calls use the engine service.
- Update Large Address Aware Flag: sets a 32-bit Windows executable flag; STAF Sequencer ships 64-bit only.

TestStand is a trademark of National Instruments. STAF Sequencer is not affiliated with National Instruments or Emerson.
