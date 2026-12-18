import { describe, expect, it } from 'vitest';
import { PROBE_PROP, PROBE_RICH, PROBE_TS } from '../__fixtures__/probes';
import { TESTSTAND_FAITHFUL } from '../__fixtures__/ours-teststand-faithful';
import { TESTSTAND_FILE_FORMAT } from '../__fixtures__/ours-teststand-file-format';
import { readXmlSeq } from './read';
import { stripMeta } from './props';
import { flowData } from './flow';
import type { SequenceFileDoc } from '../../shared/model/doc';
import { resolve } from '../../shared/model/property';

/** What a reader of the document sees: no files-lane bookkeeping. */
const semantic = (d: SequenceFileDoc) => stripMeta({
  sequences: d.sequences.map((s) => ({ ...s, setup: s.setup.map(noExtra), main: s.main.map(noExtra), cleanup: s.cleanup.map(noExtra) })),
  fileGlobals: d.fileGlobals, modelOption: d.modelOption, types: d.types,
});
const noExtra = <T extends { settings: { extra?: unknown } }>(s: T) => ({ ...s, settings: { ...s.settings, extra: undefined } });

describe('XML seq reader', () => {
  it('reads both grammars to the same tree', () => {
    const a = readXmlSeq(PROBE_TS, '/p/probe.seq');
    const b = readXmlSeq(PROBE_PROP, '/p/probe-prop.seq');
    expect(semantic(b.doc)).toEqual(semantic(a.doc));
    expect(b.warnings.join(' ')).toMatch(/older Prop XML layout/);

    const seq = a.doc.sequences[0];
    expect(seq.name).toBe('MainSequence');
    expect(seq.setup.map((s) => s.name)).toEqual(['Power On']);
    expect(seq.main.map((s) => s.type)).toEqual(['NI_Flow_For', 'NumericLimitTest', 'NI_Flow_If', 'NI_Flow_End', 'NI_Flow_End']);
    expect(seq.cleanup[0].name).toBe('Settle');
    expect(resolve(seq.parameters, 'Count')?.value).toBe(3);
    expect(resolve(seq.locals, 'Vout')?.kind).toBe('Number');
    expect(resolve(a.doc.fileGlobals, 'Gain')?.value).toBe(2.5);
    expect(a.doc.fileGlobals.name).toBe('FileGlobals');

    const power = seq.setup[0];
    expect(power.id).toBe('ID#:probeSetup000000000001');
    expect(power.adapter).toBe('Python');
    expect(power.module).toMatchObject({ adapter: 'Python', path: 'bench.py', entry: 'power_on' });
    expect(power.settings.precondition).toBe('Parameters.Count > 0');

    const nlt = seq.main[1];
    expect(nlt.settings.runMode).toBe('Skip');
    expect(nlt.settings.postExpression).toBe('Locals.Vout += 0');
    expect(nlt.settings.looping).toMatchObject({ type: 'Custom', whileExpr: 'RunState.LoopIndex < 3' });
    expect(resolve(nlt.props, 'Limits.Low')?.value).toBe(3.2);
    expect(resolve(nlt.props, 'Comp')?.value).toBe('GELE');
    expect(resolve(nlt.props, 'DataSource')?.kind).toBe('Expression');
    expect(resolve(nlt.props, 'TS')).toBeUndefined();
  });

  it('If uses ConditionExpr and For uses the documented loop fields', () => {
    const { doc } = readXmlSeq(PROBE_TS);
    const [forStep, , ifStep] = doc.sequences[0].main;
    expect(flowData(ifStep)).toEqual({ kind: 'If', condition: 'Locals.Vout > 3.2 && Locals.Vout < 3.4' });
    expect(flowData(forStep)).toEqual({
      kind: 'For', useCustomLoop: false, numLoops: '5', loopVariable: 'Locals.Loop', init: '', condition: '', increment: '',
    });
    // The importer bug of 2026-12-14: `Expr` and `Iterations` are not TestStand's names. They are kept verbatim
    // (lossless) but never read as the condition or the loop count, and the reader says so.
    const old = readXmlSeq(TESTSTAND_FAITHFUL);
    const main = old.doc.sequences[0].main;
    const oldIf = main.find((s) => s.type === 'If')!;
    const oldFor = main.find((s) => s.type === 'For')!;
    expect(flowData(oldIf)?.condition).toBeUndefined();
    expect(flowData(oldFor)?.numLoops).toBeUndefined();
    expect(resolve(oldIf.props, 'Expr')?.value).toBe('Locals.Vout > 3.2 && Locals.Vout < 3.4');
    expect(resolve(oldFor.props, 'Iterations')?.value).toBe(5);
    expect(old.warnings.join(' ')).toMatch(/In Regulation\?.*Expr.*ConditionExpr/);
  });

  it('keeps unknown elements', () => {
    const { doc } = readXmlSeq(PROBE_RICH);
    const step = doc.sequences[0].main[0];
    expect(step.comment).toBe("A step comment with <brackets> & 'quotes'");
    expect(step.props.unknown?.map((u) => u.xml)).toEqual(["<futurechild flavour='mint'>kept as is</futurechild>"]);
    expect(step.props.xml?.attrs).toContainEqual(['futureattr', 'kept']);
    expect(resolve(step.props, 'FutureMember')?.value).toBe('before TS');
    expect(step.props.xml?.fieldOrder).toEqual(['FutureMember', 'TS']);
    const ratio = resolve(doc.sequences[0].locals, 'Ratio')!;
    expect(ratio.value).toBe(1.5);
    expect(ratio.xml?.rawText).toBe('1.50');
    expect(ratio.unknown?.[0]).toEqual({ xml: '<numericfmt>%.2f</numericfmt>', after: 'value' });
    expect(resolve(doc.sequences[0].locals, 'Points')?.elements?.map((e) => e.value)).toEqual([1, 2.5, -3]);
    expect(resolve(doc.sequences[0].locals, 'constructor')?.value).toMatch(/JavaScript/);
    expect(resolve(doc.sequences[0].locals, 'Rig')?.typeName).toBe('ProbeStruct');
    expect(doc.unknown?.[0].xml).toMatch(/^<futureheaderblock version='2'>/);
    expect(doc.unknown?.[0].after).toBe('Data');
    expect(doc.types.map((t) => [t.name, t.version, t.kind])).toEqual([['ProbeStruct', '1.0.0.0', 'DataType']]);
    expect(doc.fileVersion).toBe('19.0.0.170');
    expect(doc.sequences[0].locals.flags).toBe(4194304);
    // A post action we do not model reads as "next" but stays in the kept TS container.
    expect(step.settings.onPass).toEqual({ kind: 'next' });
  });

  it('reads the TestFlow file-format fixture', () => {
    const { doc } = readXmlSeq(TESTSTAND_FILE_FORMAT);
    const s = doc.sequences[0];
    expect(s.main.map((x) => x.name)).toEqual(['Sweep Load', 'Measure Vout', 'Log Iout', 'End']);
    expect(s.setup[0].type).toBe('Action');
    expect(resolve(s.main[1].props, 'Result.Units')?.value).toBe('V');
    expect(doc.fileVersion).toBe('24.0.0.0');
  });

  it('decodes NI TestStand 2021/2026 XML RTS.Type (0/1/3/5/7) and ModelOption (0/1/2)', () => {
    const niXml = `<?xml version="1.0" encoding="UTF-8"?>
<teststandfileheader type='SequenceFile' productname='TestStand' productversion='2026 Q3 (26.0.0.0)' xmlns="http://www.ni.com/TestStand/26.0.0/SequenceFile">
  <typelist/>
  <Data classname='SequenceFileData'>
    <subprops>
      <Seq classname='Objs'>
        <value lbound='[0]' ubound='[3]'>
          <value><Sequence name='MainSequence'><subprops><RTS classname='Obj'><subprops><Type classname='Num'><value>0</value></Type></subprops></RTS></subprops></Sequence></value>
          <value><Sequence name='PreUUT'><subprops><RTS classname='Obj'><subprops><Type classname='Num'><value>1</value></Type></subprops></RTS></subprops></Sequence></value>
          <value><Sequence name='Test UUTs'><subprops><RTS classname='Obj'><subprops><Type classname='Num'><value>3</value></Type><EPNameExpr classname='Str'><value>ResStr("MODEL", "TEST_UUTS")</value></EPNameExpr></subprops></RTS></subprops></Sequence></value>
          <value><Sequence name='Configure Model Options'><subprops><RTS classname='Obj'><subprops><Type classname='Num'><value>5</value></Type></subprops></RTS></subprops></Sequence></value>
          <value><Sequence name='SequenceFileLoad'><subprops><RTS classname='Obj'><subprops><Type classname='Num'><value>7</value></Type></subprops></RTS></subprops></Sequence></value>
        </value>
      </Seq>
      <ModelFile classname='PathValue'><value>ParallelModel.seq</value></ModelFile>
      <ModelOption classname='Num'><value>2</value></ModelOption>
    </subprops>
  </Data>
</teststandfileheader>`;
    const { doc } = readXmlSeq(niXml);
    expect(doc.modelOption).toEqual({ kind: 'file', path: 'ParallelModel.seq' });
    expect(doc.sequences.map((q) => [q.name, q.kind])).toEqual([
      ['MainSequence', 'Normal'],
      ['PreUUT', 'Callback'],
      ['Test UUTs', 'ExecutionEntryPoint'],
      ['Configure Model Options', 'ConfigurationEntryPoint'],
      ['SequenceFileLoad', 'Callback'],
    ]);
  });
});
