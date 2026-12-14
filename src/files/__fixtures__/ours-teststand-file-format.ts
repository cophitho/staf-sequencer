// Copied from our TestFlow app (_ours/lib/import/__fixtures__/teststand-file-format.ts). Our own hand-written fixture, not a TestStand file.
/**
 * A sequence file in TestStand's OWN XML file format (the Sequence Editor's "XML" format), written
 * by hand from TestStand's schema (Components\Schemas\Files\SequenceFile.xsd and Types.xsd in a
 * TestStand install) and the conventions of the XML TestStand writes: a property is an element
 * named after it with a `classname`, an object's properties sit in `<subprops>`, an array's items
 * are the `<value>` children of `<value lbound ubound>`, a step is `<Step typename name>`, and the
 * flow-control step types are NI_Flow_*.
 *
 * Setup: a Python Action step. Main: a For loop around a Numeric Limit step (GELE, units on the
 * step's result) and a logged one (LOG). Cleanup: a Wait.
 */
export const TESTSTAND_FILE_FORMAT = `<?xml version="1.0" encoding="UTF-8"?>
<teststandfileheader type='SequenceFile' fileversion='1022' productname='TestStand' productversion='2024 Q4 (24.0.0.0)' compatibleversion='23.0.0.0' buildversion='23.0.0.49152' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns="http://www.ni.com/TestStand/23.0.0/SequenceFile">
	<typelist/>
	<Data classname='SequenceFileData'>
		<subprops>
			<Seq classname='Objs'>
				<value lbound='[0]' ubound='[0]'>
					<value>
						<Sequence name='MainSequence'>
							<subprops>
								<Parameters classname='Obj'/>
								<Locals classname='Obj'>
									<subprops>
										<Vout classname='Num'>
											<value>0</value>
										</Vout>
									</subprops>
								</Locals>
								<Main classname='Objs' valueflags='4194304'>
									<value lbound='[0]' ubound='[3]'>
										<value>
											<Step xsi:type='NI_Flow_For' typename='NI_Flow_For' name='Sweep Load'>
												<subprops/>
											</Step>
										</value>
										<value>
											<Step xsi:type='NumericLimitTest' typename='NumericLimitTest' name='Measure Vout'>
												<subprops>
													<Result classname='Obj'>
														<subprops>
															<Numeric classname='Num'>
																<value>0</value>
															</Numeric>
															<Units classname='Str'>
																<value>V</value>
															</Units>
														</subprops>
													</Result>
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
											<Step xsi:type='NumericLimitTest' typename='NumericLimitTest' name='Log Iout'>
												<subprops>
													<Limits classname='Obj'>
														<subprops>
															<Low classname='Num'>
																<value>0</value>
															</Low>
															<High classname='Num'>
																<value>0</value>
															</High>
														</subprops>
													</Limits>
													<Comp classname='Str'>
														<value>LOG</value>
													</Comp>
												</subprops>
											</Step>
										</value>
										<value>
											<Step xsi:type='NI_Flow_End' typename='NI_Flow_End' name='End'>
												<subprops/>
											</Step>
										</value>
									</value>
								</Main>
								<Setup classname='Objs' valueflags='4194304'>
									<value lbound='[0]' ubound='[0]'>
										<value>
											<Step xsi:type='Action' typename='Action' name='Power On'>
												<subprops/>
											</Step>
										</value>
									</value>
								</Setup>
								<Cleanup classname='Objs' valueflags='4194304'>
									<value lbound='[0]' ubound='[0]'>
										<value>
											<Step xsi:type='NI_Wait' typename='NI_Wait' name='Settle'>
												<subprops/>
											</Step>
										</value>
									</value>
								</Cleanup>
							</subprops>
						</Sequence>
					</value>
				</value>
			</Seq>
		</subprops>
	</Data>
</teststandfileheader>
`;
