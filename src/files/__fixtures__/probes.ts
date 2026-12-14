// Probe fixtures we wrote ourselves (clean room): the same small sequence file in each grammar we read.
// PROBE_TS (TestStand XML grammar) and PROBE_PROP (older Prop grammar) must read to the same tree.
// PROBE_RICH adds what a real file carries that we do not model: extra attributes, unknown child elements,
// a header element we do not know, flags, comments, typedefs, raw number spellings.

export const PROBE_TS = `<?xml version="1.0" encoding="UTF-8"?>
<teststandfileheader type='SequenceFile' fileversion='1100' productname='TestStand' productversion='2026 Q3 (26.3.0.0)' compatibleversion='26.0.0.0' buildversion='26.3.0.0' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns="http://www.ni.com/TestStand/26.0.0/SequenceFile">
	<typelist/>
	<Data classname='SequenceFileData'>
		<subprops>
			<Seq classname='Objs'>
				<value lbound='[0]' ubound='[0]'>
					<value>
						<Sequence name='MainSequence'>
							<subprops>
								<Parameters classname='Obj'>
									<subprops>
										<Count classname='Num'>
											<value>3</value>
										</Count>
									</subprops>
								</Parameters>
								<Locals classname='Obj'>
									<subprops>
										<Vout classname='Num'>
											<value>0</value>
										</Vout>
									</subprops>
								</Locals>
								<Setup classname='Objs'>
									<value lbound='[0]' ubound='[0]'>
										<value>
											<Step typename='Action' xsi:type='Action' name='Power On'>
												<subprops>
													<TS classname='Obj'>
														<subprops>
															<Id classname='Str'>
																<value>ID#:probeSetup000000000001</value>
															</Id>
															<SData typename='PythonStepAdditions' xsi:type='PythonStepAdditions' classname='CPythonModule'>
																<subprops>
																	<PythonCall classname='CPythonCall'>
																		<subprops>
																			<ModulePath classname='PathValue'>
																				<value>bench.py</value>
																			</ModulePath>
																			<FunctionOrAttributeName classname='Str'>
																				<value>power_on</value>
																			</FunctionOrAttributeName>
																			<ClassName classname='Str'>
																				<value/>
																			</ClassName>
																		</subprops>
																	</PythonCall>
																</subprops>
															</SData>
															<PreCond classname='ExprValue'>
																<value>Parameters.Count &gt; 0</value>
															</PreCond>
														</subprops>
													</TS>
												</subprops>
											</Step>
										</value>
									</value>
								</Setup>
								<Main classname='Objs'>
									<value lbound='[0]' ubound='[4]'>
										<value>
											<Step typename='NI_Flow_For' xsi:type='NI_Flow_For' name='Sweep'>
												<subprops>
													<TS classname='Obj'>
														<subprops>
															<Id classname='Str'>
																<value>ID#:probeMain0000000000001</value>
															</Id>
														</subprops>
													</TS>
													<UseCustomLoop classname='Bool'>
														<value>false</value>
													</UseCustomLoop>
													<NumLoops classname='ExprValue'>
														<value>5</value>
													</NumLoops>
													<LoopVariable classname='ExprValue'>
														<value>Locals.Loop</value>
													</LoopVariable>
													<InitializationExpr classname='ExprValue'>
														<value/>
													</InitializationExpr>
													<ConditionExpr classname='ExprValue'>
														<value/>
													</ConditionExpr>
													<IncrementExpr classname='ExprValue'>
														<value/>
													</IncrementExpr>
												</subprops>
											</Step>
										</value>
										<value>
											<Step typename='NumericLimitTest' xsi:type='NumericLimitTest' name='Measure Vout'>
												<subprops>
													<TS classname='Obj'>
														<subprops>
															<Id classname='Str'>
																<value>ID#:probeMain0000000000002</value>
															</Id>
															<Mode classname='Str'>
																<value>Skip</value>
															</Mode>
															<PostExpr classname='ExprValue'>
																<value>Locals.Vout += 0</value>
															</PostExpr>
															<LoopType classname='Str'>
																<value>Custom</value>
															</LoopType>
															<LoopWhile classname='ExprValue'>
																<value>RunState.LoopIndex &lt; 3</value>
															</LoopWhile>
														</subprops>
													</TS>
													<Limits classname='Obj'>
														<subprops>
															<Low classname='Num'>
																<value>3.2</value>
															</Low>
															<High classname='Num'>
																<value>3.4</value>
															</High>
														</subprops>
													</Limits>
													<Comp classname='Str'>
														<value>GELE</value>
													</Comp>
													<DataSource classname='ExprValue'>
														<value>Locals.Vout</value>
													</DataSource>
												</subprops>
											</Step>
										</value>
										<value>
											<Step typename='NI_Flow_If' xsi:type='NI_Flow_If' name='In Range?'>
												<subprops>
													<TS classname='Obj'>
														<subprops>
															<Id classname='Str'>
																<value>ID#:probeMain0000000000003</value>
															</Id>
														</subprops>
													</TS>
													<ConditionExpr classname='ExprValue'>
														<value>Locals.Vout &gt; 3.2 &amp;&amp; Locals.Vout &lt; 3.4</value>
													</ConditionExpr>
												</subprops>
											</Step>
										</value>
										<value>
											<Step typename='NI_Flow_End' xsi:type='NI_Flow_End' name='End If'>
												<subprops>
													<TS classname='Obj'>
														<subprops>
															<Id classname='Str'>
																<value>ID#:probeMain0000000000004</value>
															</Id>
														</subprops>
													</TS>
												</subprops>
											</Step>
										</value>
										<value>
											<Step typename='NI_Flow_End' xsi:type='NI_Flow_End' name='End Sweep'>
												<subprops>
													<TS classname='Obj'>
														<subprops>
															<Id classname='Str'>
																<value>ID#:probeMain0000000000005</value>
															</Id>
														</subprops>
													</TS>
												</subprops>
											</Step>
										</value>
									</value>
								</Main>
								<Cleanup classname='Objs'>
									<value lbound='[0]' ubound='[0]'>
										<value>
											<Step typename='NI_Wait' xsi:type='NI_Wait' name='Settle'>
												<subprops>
													<TS classname='Obj'>
														<subprops>
															<Id classname='Str'>
																<value>ID#:probeClean000000000001</value>
															</Id>
														</subprops>
													</TS>
													<TimeExpr classname='ExprValue'>
														<value>0.25</value>
													</TimeExpr>
												</subprops>
											</Step>
										</value>
									</value>
								</Cleanup>
							</subprops>
						</Sequence>
					</value>
				</value>
			</Seq>
			<FileGlobalDefaults classname='Obj'>
				<subprops>
					<Gain classname='Num'>
						<value>2.5</value>
					</Gain>
					<Station classname='Str'>
						<value>Bench 1</value>
					</Station>
				</subprops>
			</FileGlobalDefaults>
		</subprops>
	</Data>
</teststandfileheader>
`;

const p = (name: string, type: string, value: string, extra = '') =>
  `<Prop Name="${name}" Type="${type}"${extra}><Value>${value}</Value></Prop>`;
const ts = (id: string, more = '') => `<Prop Name="TS" Type="Obj"><Value>${p('Id', 'String', id)}${more}</Value></Prop>`;
const step = (name: string, type: string, body: string) =>
  `<Prop Name="Step" Type="Obj" TypeName="Step"><Value>${p('Name', 'String', name)}${body.replace('<Prop Name="TS" Type="Obj"><Value>', `<Prop Name="TS" Type="Obj"><Value>${p('StepType', 'String', type)}`)}</Value></Prop>`;

export const PROBE_PROP = `<?xml version="1.0" encoding="UTF-8"?>
<TS:File xmlns:TS="http://www.ni.com/TestStand/v1/SequenceFile">
  <Prop Name="Data" Type="Obj">
    <Value>
      <Prop Name="Seq" Type="Array" ElementType="Obj" TypeName="Sequence">
        <Value>
          ${p('Name', 'String', 'MainSequence')}
          <Prop Name="Parameters" Type="Obj"><Value>${p('Count', 'Number', '3')}</Value></Prop>
          <Prop Name="Locals" Type="Obj"><Value>${p('Vout', 'Number', '0')}</Value></Prop>
          <Prop Name="Setup" Type="Array" ElementType="Obj">
            <Value>
              ${step('Power On', 'Action', `${ts('ID#:probeSetup000000000001', p('PreCond', 'Expression', 'Parameters.Count &gt; 0'))}
              <Prop Name="Module" Type="Obj"><Value>${p('Adapter', 'String', 'Python')}${p('Path', 'String', 'bench.py')}${p('Entry', 'String', 'power_on')}</Value></Prop>`)}
            </Value>
          </Prop>
          <Prop Name="Main" Type="Array" ElementType="Obj">
            <Value>
              ${step('Sweep', 'NI_Flow_For', `${ts('ID#:probeMain0000000000001')}${p('UseCustomLoop', 'Boolean', 'false')}${p('NumLoops', 'Expression', '5')}${p('LoopVariable', 'Expression', 'Locals.Loop')}${p('InitializationExpr', 'Expression', '')}${p('ConditionExpr', 'Expression', '')}${p('IncrementExpr', 'Expression', '')}`)}
              ${step('Measure Vout', 'NumericLimitTest', `${ts('ID#:probeMain0000000000002', p('Mode', 'String', 'Skip') + p('PostExpr', 'Expression', 'Locals.Vout += 0') + p('LoopType', 'String', 'Custom') + p('LoopWhile', 'Expression', 'RunState.LoopIndex &lt; 3'))}
                <Prop Name="Limits" Type="Obj"><Value>${p('Low', 'Number', '3.2')}${p('High', 'Number', '3.4')}</Value></Prop>
                ${p('Comp', 'String', 'GELE')}${p('DataSource', 'Expression', 'Locals.Vout')}`)}
              ${step('In Range?', 'NI_Flow_If', `${ts('ID#:probeMain0000000000003')}${p('ConditionExpr', 'Expression', 'Locals.Vout &gt; 3.2 &amp;&amp; Locals.Vout &lt; 3.4')}`)}
              ${step('End If', 'NI_Flow_End', ts('ID#:probeMain0000000000004'))}
              ${step('End Sweep', 'NI_Flow_End', ts('ID#:probeMain0000000000005'))}
            </Value>
          </Prop>
          <Prop Name="Cleanup" Type="Array" ElementType="Obj">
            <Value>
              ${step('Settle', 'NI_Wait', `${ts('ID#:probeClean000000000001')}${p('TimeExpr', 'Expression', '0.25')}`)}
            </Value>
          </Prop>
        </Value>
      </Prop>
      <Prop Name="FileGlobals" Type="Obj"><Value>${p('Gain', 'Number', '2.5')}${p('Station', 'String', 'Bench 1')}</Value></Prop>
    </Value>
  </Prop>
</TS:File>
`;

/** A file shaped like a real save: flags, extra attributes, unknown elements, typedefs, odd spellings. */
export const PROBE_RICH = `<?xml version="1.0" encoding="UTF-8"?>
<teststandfileheader type='SequenceFile' fileversion='920' productname='TestStand' productversion='2019 (19.0.0.170)' compatibleversion='19.0.0.0' buildversion='19.0.0.170' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns="http://www.ni.com/TestStand/19.0.0/SequenceFile">
	<typelist>
		<typedef alwayssavetype='false' additionaltypeflags='0' typelistordernum='0'>
			<ProbeStruct classname='Obj' isroottypedef='true' typecategory='3' typeversion='1.0.0.0' typeflags='33554436' valueflags='24'>
				<subprops>
					<Gain classname='Num'>
						<value>1</value>
						<numericfmt>%#x</numericfmt>
					</Gain>
				</subprops>
			</ProbeStruct>
		</typedef>
	</typelist>
	<Data classname='SequenceFileData' valueflags='4194304'>
		<subprops>
			<Seq classname='Objs' valueflags='4194304'>
				<value lbound='[0]' ubound='[0]'>
					<elemproto>
						<_NAME_IN_ATTRIBUTE_ name='' classname='Sequence'/>
					</elemproto>
					<value>
						<Sequence name='MainSequence'>
							<subprops>
								<Parameters classname='Obj' valueflags='4456448'/>
								<Locals classname='Obj' valueflags='4194304'>
									<subprops>
										<ResultList classname='Objs' valueflags='4194304'>
											<value lbound='[0]' ubound='[]'>
												<elemproto>
													<_NAME_IN_ATTRIBUTE_ name='' classname='TEResult'/>
												</elemproto>
											</value>
										</ResultList>
										<Ratio classname='Num' instanceoverrideflags='5046296'>
											<value>1.50</value>
											<numericfmt>%.2f</numericfmt>
										</Ratio>
										<Points classname='Nums'>
											<value lbound='[0]' ubound='[2]'>
												<value arrayindex='[0]'>1</value>
												<value arrayindex='[1]'>2.5</value>
												<value arrayindex='[2]'>-3</value>
											</value>
										</Points>
										<constructor classname='Str'>
											<value>a name JavaScript parsers trip on</value>
										</constructor>
										<Rig typename='ProbeStruct' xsi:type='ProbeStruct' classname='Obj'>
											<subprops>
												<Gain classname='Num'>
													<value>2</value>
												</Gain>
											</subprops>
										</Rig>
									</subprops>
								</Locals>
								<Main classname='Objs' valueflags='4194304'>
									<value lbound='[0]' ubound='[0]'>
										<value>
											<Step typename='Action' xsi:type='Action' name='Run It' futureattr='kept'>
												<subprops>
													<FutureMember classname='Str'>
														<value>before TS</value>
													</FutureMember>
													<TS classname='Obj'>
														<subprops>
															<Id classname='Str'>
																<value>ID#:richMain00000000000001</value>
															</Id>
															<Icon classname='Str'>
																<value/>
															</Icon>
															<SData typename='NoneStepAdditions' xsi:type='NoneStepAdditions' classname='NoneModule'/>
															<PreCond classname='ExprValue'>
																<value/>
															</PreCond>
															<Mode classname='Str'>
																<value>Normal</value>
															</Mode>
															<PassAct classname='Str'>
																<value>SomeFutureAction</value>
															</PassAct>
														</subprops>
													</TS>
												</subprops>
												<comment>A step comment with &lt;brackets&gt; &amp; &apos;quotes&apos;</comment>
												<futurechild flavour='mint'>kept as is</futurechild>
											</Step>
										</value>
									</value>
								</Main>
								<RecordResults classname='Bool' valueflags='4194312'>
									<value>True</value>
								</RecordResults>
							</subprops>
						</Sequence>
					</value>
				</value>
			</Seq>
			<FileGlobalDefaults classname='Obj' valueflags='4194304'>
				<subprops>
					<Gain classname='Num'>
						<value>2.5</value>
						<comment>volts per volt</comment>
					</Gain>
				</subprops>
			</FileGlobalDefaults>
			<ModelFile typename='Path' xsi:type='Path' classname='PathValue' valueflags='4194312'>
				<value/>
			</ModelFile>
			<ModelOption classname='Num' valueflags='4194312'>
				<value>0</value>
			</ModelOption>
		</subprops>
	</Data>
	<futureheaderblock version='2'>
		<anything/>
	</futureheaderblock>
</teststandfileheader>
`;

/**
 * PROBE_TS as an INI sequence file, written by hand in the layout ini/grammar.ts reads (UNVERIFIED until
 * Task 8 saves the same probe as INI from TestStand). Each object gets a Def section listing its members'
 * classes in order, then a value section.
 */
export const PROBE_INI = `; Test Sequencer probe: PROBE_TS as INI
[TestStand]
Type = "SequenceFile"
Version = "26.3.0.0"

[Def, Data]
Seq = Objs
Seq[0] = Sequence

[Def, Data.Seq[0]]
Parameters = Obj
Parameters.Count = Num
Locals = Obj
Locals.Vout = Num
Setup = Objs
Main = Objs
Cleanup = Objs

[Data.Seq[0]]
%NAME: . = "MainSequence"
Parameters.Count = 3
Locals.Vout = 0

[Def, Data.Seq[0].Setup[0]]
. = Step
TS = Obj
TS.Id = Str
TS.SData = CPythonModule
TS.SData.PythonCall = CPythonCall
TS.SData.PythonCall.ModulePath = PathValue
TS.SData.PythonCall.FunctionOrAttributeName = Str
TS.SData.PythonCall.ClassName = Str
TS.PreCond = ExprValue

[Data.Seq[0].Setup[0]]
%NAME: . = "Power On"
%TYPE: . = "Action"
TS.Id = "ID#:probeSetup000000000001"
%TYPE: TS.SData = "PythonStepAdditions"
TS.SData.PythonCall.ModulePath = "bench.py"
TS.SData.PythonCall.FunctionOrAttributeName = "power_on"
TS.SData.PythonCall.ClassName = ""
TS.PreCond = "Parameters.Count > 0"

[Def, Data.Seq[0].Main[0]]
. = Step
TS = Obj
TS.Id = Str
UseCustomLoop = Bool
NumLoops = ExprValue
LoopVariable = ExprValue
InitializationExpr = ExprValue
ConditionExpr = ExprValue
IncrementExpr = ExprValue

[Data.Seq[0].Main[0]]
%NAME: . = "Sweep"
%TYPE: . = "NI_Flow_For"
TS.Id = "ID#:probeMain0000000000001"
UseCustomLoop = False
NumLoops = "5"
LoopVariable = "Locals.Loop"
InitializationExpr = ""
ConditionExpr = ""
IncrementExpr = ""

[Def, Data.Seq[0].Main[1]]
. = Step
TS = Obj
TS.Id = Str
TS.Mode = Str
TS.PostExpr = ExprValue
TS.LoopType = Str
TS.LoopWhile = ExprValue
Limits = Obj
Comp = Str
DataSource = ExprValue

[Data.Seq[0].Main[1]]
%NAME: . = "Measure Vout"
%TYPE: . = "NumericLimitTest"
TS.Id = "ID#:probeMain0000000000002"
TS.Mode = "Skip"
TS.PostExpr = "Locals.Vout += 0"
TS.LoopType = "Custom"
TS.LoopWhile = "RunState.LoopIndex < 3"
Limits.Low = 3.2
Limits.High = 3.4
Comp = "GELE"
DataSource = "Locals.Vout"

[Def, Data.Seq[0].Main[2]]
. = Step
TS.Id = Str
ConditionExpr = ExprValue

[Data.Seq[0].Main[2]]
%NAME: . = "In Range?"
%TYPE: . = "NI_Flow_If"
TS.Id = "ID#:probeMain0000000000003"
ConditionExpr = "Locals.Vout > 3.2 && Locals.Vout < 3.4"

[Data.Seq[0].Main[3]]
%NAME: . = "End If"
%TYPE: . = "NI_Flow_End"
TS.Id = "ID#:probeMain0000000000004"

[Data.Seq[0].Main[4]]
%NAME: . = "End Sweep"
%TYPE: . = "NI_Flow_End"
TS.Id = "ID#:probeMain0000000000005"

[Def, Data.Seq[0].Cleanup[0]]
TS.Id = Str
TimeExpr = ExprValue

[Data.Seq[0].Cleanup[0]]
%NAME: . = "Settle"
%TYPE: . = "NI_Wait"
TS.Id = "ID#:probeClean000000000001"
TimeExpr = "0.25"

[Data]
FileGlobalDefaults.Gain = 2.5
FileGlobalDefaults.Station = "Bench 1"
`;
