// Copied from our TestFlow app (_ours/lib/import/__fixtures__/teststand-branches.ts). Our own hand-written fixture, not a TestStand file.
/**
 * A three-armed conditional and all three step groups — the shape D-T2 exists
 * for.
 *
 * If / ElseIf / Else / End, with conditions written the way TestStand writes
 * them (`Locals.X`, `&&`), inside a sequence that also has a Setup and a
 * Cleanup group. Before D-T2 the ElseIf and the Else imported as cosmetic
 * Notes, so every arm ran unconditionally, and Cleanup imported as a caption.
 */
export const TESTSTAND_BRANCHES = `<?xml version="1.0" encoding="UTF-8"?>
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
                </Value>
              </Prop>
            </Value>
          </Prop>
          <Prop Name="Main" Type="Array" ElementType="Obj">
            <Value>
              <Prop Name="Step" Type="Obj" TypeName="Step">
                <Value>
                  <Prop Name="Name" Type="String"><Value>In Range?</Value></Prop>
                  <Prop Name="TS" Type="Obj">
                    <Value><Prop Name="StepType" Type="String"><Value>If</Value></Prop></Value>
                  </Prop>
                  <Prop Name="Expr" Type="String"><Value>Locals.Vout &gt; 3.0 &amp;&amp; Locals.Vout &lt; 3.6</Value></Prop>
                </Value>
              </Prop>
              <Prop Name="Step" Type="Obj" TypeName="Step">
                <Value>
                  <Prop Name="Name" Type="String"><Value>Measure Iout</Value></Prop>
                  <Prop Name="TS" Type="Obj">
                    <Value><Prop Name="StepType" Type="String"><Value>NumericLimitTest</Value></Prop></Value>
                  </Prop>
                  <Prop Name="Limits" Type="Obj">
                    <Value>
                      <Prop Name="Low" Type="Number"><Value>0.1</Value></Prop>
                      <Prop Name="High" Type="Number"><Value>0.9</Value></Prop>
                    </Value>
                  </Prop>
                </Value>
              </Prop>
              <Prop Name="Step" Type="Obj" TypeName="Step">
                <Value>
                  <Prop Name="Name" Type="String"><Value>Marginal?</Value></Prop>
                  <Prop Name="TS" Type="Obj">
                    <Value><Prop Name="StepType" Type="String"><Value>ElseIf</Value></Prop></Value>
                  </Prop>
                  <Prop Name="Expr" Type="String"><Value>Locals.Vout &gt; 2.7</Value></Prop>
                </Value>
              </Prop>
              <Prop Name="Step" Type="Obj" TypeName="Step">
                <Value>
                  <Prop Name="Name" Type="String"><Value>Log Margin</Value></Prop>
                  <Prop Name="TS" Type="Obj">
                    <Value><Prop Name="StepType" Type="String"><Value>Action</Value></Prop></Value>
                  </Prop>
                </Value>
              </Prop>
              <Prop Name="Step" Type="Obj" TypeName="Step">
                <Value>
                  <Prop Name="Name" Type="String"><Value>Otherwise</Value></Prop>
                  <Prop Name="TS" Type="Obj">
                    <Value><Prop Name="StepType" Type="String"><Value>Else</Value></Prop></Value>
                  </Prop>
                </Value>
              </Prop>
              <Prop Name="Step" Type="Obj" TypeName="Step">
                <Value>
                  <Prop Name="Name" Type="String"><Value>Flag Dead Rail</Value></Prop>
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
    </Value>
  </Prop>
</TS:File>`;

/**
 * A conditional whose expression TestFlow's grammar cannot express.
 *
 * `FileGlobals` is a document-wide TestStand scope with no TestFlow
 * equivalent. The branch must still import as a branch; only the condition is
 * lost, and it has to be reported rather than pushed into settings.condition,
 * which the validator refuses.
 */
export const TESTSTAND_ALIEN_CONDITION = `<?xml version="1.0" encoding="UTF-8"?>
<TS:File xmlns:TS="http://www.ni.com/TestStand/v1/SequenceFile">
  <Prop Name="Data" Type="Obj">
    <Value>
      <Prop Name="Seq" Type="Array" ElementType="Obj" TypeName="Sequence">
        <Value>
          <Prop Name="Name" Type="String"><Value>MainSequence</Value></Prop>
          <Prop Name="Main" Type="Array" ElementType="Obj">
            <Value>
              <Prop Name="Step" Type="Obj" TypeName="Step">
                <Value>
                  <Prop Name="Name" Type="String"><Value>Retry Budget?</Value></Prop>
                  <Prop Name="TS" Type="Obj">
                    <Value><Prop Name="StepType" Type="String"><Value>If</Value></Prop></Value>
                  </Prop>
                  <Prop Name="Expr" Type="String"><Value>FileGlobals.Retries &gt; 2</Value></Prop>
                </Value>
              </Prop>
              <Prop Name="Step" Type="Obj" TypeName="Step">
                <Value>
                  <Prop Name="Name" Type="String"><Value>Give Up</Value></Prop>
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
            </Value>
          </Prop>
        </Value>
      </Prop>
    </Value>
  </Prop>
</TS:File>`;

/**
 * A CALLED sequence with a Cleanup group.
 *
 * TestStand runs a called sequence's Cleanup at the end of that sequence.
 * TestFlow's phases are document-level — one `try`, one `finally` — so
 * emitting a Phase marker from inside a callee would move its cleanup to the
 * end of the whole test. This fixture pins that the importer does not do that,
 * and says so instead.
 */
export const TESTSTAND_CLEANUP_CALLEE = `<?xml version="1.0" encoding="UTF-8"?>
<TS:File xmlns:TS="http://www.ni.com/TestStand/v1/SequenceFile">
  <Prop Name="Data" Type="Obj">
    <Value>
      <Prop Name="Seq" Type="Array" ElementType="Obj" TypeName="Sequence">
        <Value>
          <Prop Name="Name" Type="String"><Value>MainSequence</Value></Prop>
          <Prop Name="Main" Type="Array" ElementType="Obj">
            <Value>
              <Prop Name="Step" Type="Obj" TypeName="Step">
                <Value>
                  <Prop Name="Name" Type="String"><Value>Call PowerDown</Value></Prop>
                  <Prop Name="TS" Type="Obj">
                    <Value><Prop Name="StepType" Type="String"><Value>SequenceCall</Value></Prop></Value>
                  </Prop>
                  <Prop Name="Module" Type="Obj">
                    <Value>
                      <Prop Name="Adapter" Type="String"><Value>SequenceCall</Value></Prop>
                      <Prop Name="Sequence" Type="String"><Value>PowerDown</Value></Prop>
                    </Value>
                  </Prop>
                </Value>
              </Prop>
            </Value>
          </Prop>
        </Value>
      </Prop>
      <Prop Name="Seq" Type="Array" ElementType="Obj" TypeName="Sequence">
        <Value>
          <Prop Name="Name" Type="String"><Value>PowerDown</Value></Prop>
          <Prop Name="Main" Type="Array" ElementType="Obj">
            <Value>
              <Prop Name="Step" Type="Obj" TypeName="Step">
                <Value>
                  <Prop Name="Name" Type="String"><Value>Ramp Down</Value></Prop>
                  <Prop Name="TS" Type="Obj">
                    <Value><Prop Name="StepType" Type="String"><Value>Action</Value></Prop></Value>
                  </Prop>
                </Value>
              </Prop>
            </Value>
          </Prop>
          <Prop Name="Cleanup" Type="Array" ElementType="Obj">
            <Value>
              <Prop Name="Step" Type="Obj" TypeName="Step">
                <Value>
                  <Prop Name="Name" Type="String"><Value>Open Relays</Value></Prop>
                  <Prop Name="TS" Type="Obj">
                    <Value><Prop Name="StepType" Type="String"><Value>Action</Value></Prop></Value>
                  </Prop>
                </Value>
              </Prop>
            </Value>
          </Prop>
        </Value>
      </Prop>
    </Value>
  </Prop>
</TS:File>`;
