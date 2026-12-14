// Station, user and workspace probes we wrote ourselves in the layouts station-ini.ts, users-ini.ts and
// workspace.ts read. All UNVERIFIED until Task 8 saves the same content from TestStand.

export const STATION_GLOBALS_INI = `[Def, StationGlobals]
TS = Obj
TS.LastUserName = Str
StationName = Str
PsuAddress = Str
Calibration = Obj
Calibration.Gain = Num
Calibration.Offset = Num
Calibration.Points = Nums
Enabled = Bool
Counter = I64
ScriptPath = PathValue

[StationGlobals]
TS.LastUserName = "administrator"
StationName = "Bench \\"A\\""
PsuAddress = "TCPIP0::192.168.1.20::INSTR"
Calibration.Gain = 1.0025
Calibration.Offset = -0.003
Calibration.Points[0] = 0
Calibration.Points[1] = 2.5
Calibration.Points[2] = 5
%CMT: Calibration = "Updated each morning"
Enabled = True
Counter = 9007199254740993
ScriptPath = "C:\\\\Tests\\\\run.py"
%FLG: StationName = 8
`;

export const TEST_EXEC_INI = `[StationOptions]
StationModel = "SequentialModel.seq"
TypePalettes[0] = "NI_Types.ini"
TypePalettes[1] = "MyTypes.ini"
TraceIntoSeqCalls = True
`;

export const SEARCH_DIRS_CFG = `[SearchDirectories]
Directories[0].Path = "<Current Sequence File Dir>"
Directories[0].SearchSubdirectories = False
Directories[0].Enabled = True
Directories[1].Path = "C:\\\\Tests\\\\Modules"
Directories[1].SearchSubdirectories = True
Directories[1].Enabled = True
Directories[1].Extensions = ".py;.dll"
Directories[2].Path = "<PATH>"
Directories[2].SearchSubdirectories = False
Directories[2].Enabled = False
`;

export const USERS_INI = `[Def, Users]
UserList = Objs
GroupList = Objs

[Users]
%TYPE: UserList[0] = "User"
UserList[0].LoginName = "administrator"
UserList[0].FullName = "Station Admin"
UserList[0].Password = "8A2F0C"
UserList[0].Privileges.GrantAll = True
%TYPE: UserList[1] = "User"
UserList[1].LoginName = "operator1"
UserList[1].FullName = "Line Operator"
UserList[1].Password = ""
UserList[1].Privileges.GrantAll = False
UserList[1].Privileges.Operate.GrantAll = False
UserList[1].Privileges.Operate.Execute = True
UserList[1].Privileges.Operate.Terminate = False
UserList[1].Privileges.Custom.GrantAll = False
UserList[1].Privileges.Custom.ApproveRework = True
%TYPE: GroupList[0] = "User"
GroupList[0].Name = "Operators"
GroupList[0].Privileges.GrantAll = False
GroupList[0].Privileges.Operate.GrantAll = True
GroupList[0].Privileges.Debug.GrantAll = False
GroupList[0].Members[0] = "operator1"
%TYPE: GroupList[1] = "User"
GroupList[1].Name = "Developers"
GroupList[1].Privileges.GrantAll = False
GroupList[1].Privileges.Develop.GrantAll = True
%HI: GroupList[1].Members = []
`;

export const WORKSPACE_TSW = `<?xml version="1.0" encoding="UTF-8"?>
<teststandfileheader type='Workspace' fileversion='1100' productname='TestStand' productversion='2026 Q3 (26.3.0.0)' compatibleversion='26.0.0.0' buildversion='26.3.0.0' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns="http://www.ni.com/TestStand/26.0.0/SequenceFile">
	<typelist/>
	<Data classname='WorkspaceData'>
		<subprops>
			<Projects classname='Objs'>
				<value lbound='[0]' ubound='[0]'>
					<value>
						<Project name=''>
							<subprops>
								<Path classname='PathValue'>
									<value>Bench\\Bench.tpj</value>
								</Path>
							</subprops>
						</Project>
					</value>
				</value>
			</Projects>
			<WindowState classname='Str'>
				<value>kept as is</value>
			</WindowState>
		</subprops>
	</Data>
</teststandfileheader>
`;

export const PROJECT_TPJ = `<?xml version="1.0" encoding="UTF-8"?>
<teststandfileheader type='Project' fileversion='1100' productname='TestStand' productversion='2026 Q3 (26.3.0.0)' compatibleversion='26.0.0.0' buildversion='26.3.0.0' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns="http://www.ni.com/TestStand/26.0.0/SequenceFile">
	<typelist/>
	<Data classname='ProjectData'>
		<subprops>
			<Items classname='Objs'>
				<value lbound='[0]' ubound='[1]'>
					<value>
						<File name=''>
							<subprops>
								<Path classname='PathValue'>
									<value>Main.seq</value>
								</Path>
							</subprops>
						</File>
					</value>
					<value>
						<Folder name=''>
							<subprops>
								<Name classname='Str'>
									<value>Modules</value>
								</Name>
								<Items classname='Objs'>
									<value lbound='[0]' ubound='[0]'>
										<value>
											<File name=''>
												<subprops>
													<Path classname='PathValue'>
														<value>Modules\\psu.py</value>
													</Path>
												</subprops>
											</File>
										</value>
									</value>
								</Items>
							</subprops>
						</Folder>
					</value>
				</value>
			</Items>
		</subprops>
	</Data>
</teststandfileheader>
`;
