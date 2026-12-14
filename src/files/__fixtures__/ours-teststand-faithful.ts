// Copied from our TestFlow app (_ours/lib/import/__fixtures__/teststand-faithful.ts). Our own hand-written fixture, not a TestStand file.
/**
 * Everything the `faithful` tier's copy claims, in one file.
 *
 * Two named sequences, a call between them, all three step groups, a For loop
 * with a fixed iteration count, an If/Else whose conditions are expressible,
 * numeric limits, and recognised step types throughout. This is the fixture
 * D-T3's claim is measured against: reading it must produce ZERO `partial`
 * diagnostics, because there is nothing in it the importer loses.
 *
 * Anything added here must stay inside that promise. A feature that cannot be
 * carried across belongs in a fixture of its own (teststand-branches.ts holds
 * the unexpressible condition, teststand-calls.ts the missing file and the
 * recursion), so that this file failing means the importer regressed rather
 * than that the fixture grew a known gap.
 */
export const TESTSTAND_FAITHFUL = `<?xml version="1.0" encoding="UTF-8"?>
<TS:File xmlns:TS="http://www.ni.com/TestStand/v1/SequenceFile">
  <Prop Name="Data" Type="Obj">
    <Value>
      <Prop Name="Seq" Type="Array" ElementType="Obj" TypeName="Sequence">
        <Value>
          <Prop Name="Name" Type="String"><Value>MainSequence</Value></Prop>
          <Prop Name="Setup" Type="Array" ElementType="Obj">
            <Value>
              <Prop Name="Step" Type="Obj" TypeName="Step">
                <Value>
                  <Prop Name="Name" Type="String"><Value>Power On</Value></Prop>
                  <Prop Name="TS" Type="Obj">
                    <Value><Prop Name="StepType" Type="String"><Value>Action</Value></Prop></Value>
                  </Prop>
                  <Prop Name="Module" Type="Obj">
                    <Value>
                      <Prop Name="Adapter" Type="String"><Value>LabVIEW</Value></Prop>
                      <Prop Name="Path" Type="String"><Value>VIs/PowerOn.vi</Value></Prop>
                    </Value>
                  </Prop>
                </Value>
              </Prop>
            </Value>
          </Prop>
          <Prop Name="Main" Type="Array" ElementType="Obj">
            <Value>
              <Prop Name="Step" Type="Obj" TypeName="Step">
                <Value>
                  <Prop Name="Name" Type="String"><Value>Sweep Load</Value></Prop>
                  <Prop Name="TS" Type="Obj">
                    <Value><Prop Name="StepType" Type="String"><Value>For</Value></Prop></Value>
                  </Prop>
                  <Prop Name="Iterations" Type="Number"><Value>5</Value></Prop>
                </Value>
              </Prop>
              <Prop Name="Step" Type="Obj" TypeName="Step">
                <Value>
                  <Prop Name="Name" Type="String"><Value>Measure Rail</Value></Prop>
                  <Prop Name="TS" Type="Obj">
                    <Value><Prop Name="StepType" Type="String"><Value>SequenceCall</Value></Prop></Value>
                  </Prop>
                  <Prop Name="Module" Type="Obj">
                    <Value>
                      <Prop Name="Adapter" Type="String"><Value>SequenceCall</Value></Prop>
                      <Prop Name="Sequence" Type="String"><Value>MeasureRail</Value></Prop>
                    </Value>
                  </Prop>
                </Value>
              </Prop>
              <Prop Name="Step" Type="Obj" TypeName="Step">
                <Value>
                  <Prop Name="Name" Type="String"><Value>In Regulation?</Value></Prop>
                  <Prop Name="TS" Type="Obj">
                    <Value><Prop Name="StepType" Type="String"><Value>If</Value></Prop></Value>
                  </Prop>
                  <Prop Name="Expr" Type="String"><Value>Locals.Vout &gt; 3.2 &amp;&amp; Locals.Vout &lt; 3.4</Value></Prop>
                </Value>
              </Prop>
              <Prop Name="Step" Type="Obj" TypeName="Step">
                <Value>
                  <Prop Name="Name" Type="String"><Value>Settle</Value></Prop>
                  <Prop Name="TS" Type="Obj">
                    <Value><Prop Name="StepType" Type="String"><Value>Wait</Value></Prop></Value>
                  </Prop>
                  <Prop Name="Seconds" Type="Number"><Value>0.25</Value></Prop>
                </Value>
              </Prop>
              <Prop Name="Step" Type="Obj" TypeName="Step">
                <Value>
                  <Prop Name="Name" Type="String"><Value>Out Of Regulation</Value></Prop>
                  <Prop Name="TS" Type="Obj">
                    <Value><Prop Name="StepType" Type="String"><Value>Else</Value></Prop></Value>
                  </Prop>
                </Value>
              </Prop>
              <Prop Name="Step" Type="Obj" TypeName="Step">
                <Value>
                  <Prop Name="Name" Type="String"><Value>Record Droop</Value></Prop>
                  <Prop Name="TS" Type="Obj">
                    <Value><Prop Name="StepType" Type="String"><Value>Action</Value></Prop></Value>
                  </Prop>
                </Value>
              </Prop>
              <Prop Name="Step" Type="Obj" TypeName="Step">
                <Value>
                  <Prop Name="Name" Type="String"><Value>End If</Value></Prop>
                  <Prop Name="TS" Type="Obj">
                    <Value><Prop Name="StepType" Type="String"><Value>End</Value></Prop></Value>
                  </Prop>
                </Value>
              </Prop>
              <Prop Name="Step" Type="Obj" TypeName="Step">
                <Value>
                  <Prop Name="Name" Type="String"><Value>End Sweep</Value></Prop>
                  <Prop Name="TS" Type="Obj">
                    <Value><Prop Name="StepType" Type="String"><Value>End</Value></Prop></Value>
                  </Prop>
                </Value>
              </Prop>
            </Value>
          </Prop>
          <Prop Name="Cleanup" Type="Array" ElementType="Obj">
            <Value>
              <Prop Name="Step" Type="Obj" TypeName="Step">
                <Value>
                  <Prop Name="Name" Type="String"><Value>Power Off</Value></Prop>
                  <Prop Name="TS" Type="Obj">
                    <Value><Prop Name="StepType" Type="String"><Value>Action</Value></Prop></Value>
                  </Prop>
                </Value>
              </Prop>
            </Value>
          </Prop>
        </Value>
      </Prop>
      <Prop Name="Seq" Type="Array" ElementType="Obj" TypeName="Sequence">
        <Value>
          <Prop Name="Name" Type="String"><Value>MeasureRail</Value></Prop>
          <Prop Name="Main" Type="Array" ElementType="Obj">
            <Value>
              <Prop Name="Step" Type="Obj" TypeName="Step">
                <Value>
                  <Prop Name="Name" Type="String"><Value>Read Vout</Value></Prop>
                  <Prop Name="TS" Type="Obj">
                    <Value><Prop Name="StepType" Type="String"><Value>NumericLimitTest</Value></Prop></Value>
                  </Prop>
                  <Prop Name="Module" Type="Obj">
                    <Value>
                      <Prop Name="Adapter" Type="String"><Value>LabVIEW</Value></Prop>
                      <Prop Name="Path" Type="String"><Value>VIs/DMM_Measure.vi</Value></Prop>
                    </Value>
                  </Prop>
                  <Prop Name="Limits" Type="Obj">
                    <Value>
                      <Prop Name="Low" Type="Number"><Value>3.2</Value></Prop>
                      <Prop Name="High" Type="Number"><Value>3.4</Value></Prop>
                    </Value>
                  </Prop>
                  <Prop Name="Comp" Type="String"><Value>GELE</Value></Prop>
                  <Prop Name="Units" Type="String"><Value>V</Value></Prop>
                </Value>
              </Prop>
            </Value>
          </Prop>
        </Value>
      </Prop>
    </Value>
  </Prop>
</TS:File>`;
