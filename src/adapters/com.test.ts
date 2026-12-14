import { afterAll, describe, expect, it } from 'vitest';
import type { ModuleCall } from '../shared/model/doc';
import { ComAdapter, CREATED, shapeComRequests } from './com';
import { DotNetAdapter } from './dotnet';
import { runModuleCall } from './framework';
import { fakeStep, numP, refP, strP } from './testing';

const host = new DotNetAdapter();
const com = new ComAdapter(host);
afterAll(() => host.disposeAll());

describe('ActiveX/COM request shaping', () => {
  const add: ModuleCall = {
    adapter: 'ActiveX', className: 'Scripting.Dictionary', member: 'Add',
    params: [{ name: 'Key', direction: 'in', valueExpr: '"a"' }, { name: 'Item', direction: 'in', valueExpr: '1' }],
    extra: { objectRef: 'Locals.Dict' },
  };

  it('creates the object, then calls the method on it', () => {
    expect(shapeComRequests(add, { Key: 'a', Item: 1 }, null)).toEqual([
      { method: 'com.create', params: { progId: 'Scripting.Dictionary', mode: 'create' } },
      { method: 'com.invoke', params: { instance: CREATED, member: 'Add', kind: 'method', args: ['a', 1] } },
    ]);
  });

  it('uses the object already in the reference', () => {
    expect(shapeComRequests(add, { Key: 'b', Item: 2 }, 'netobj:4')).toEqual([
      { method: 'com.invoke', params: { instance: 'netobj:4', member: 'Add', kind: 'method', args: ['b', 2] } },
    ]);
  });

  it('gets and sets properties, attaches by CLSID, and names an empty reference', () => {
    const count: ModuleCall = { adapter: 'ActiveX', member: 'Count', params: [{ name: 'r', direction: 'return', valueExpr: 'Locals.N' }], extra: { memberKind: 'property', access: 'get', create: 'none', objectRef: 'Locals.Dict' } };
    expect(shapeComRequests(count, {}, 'netobj:1')).toEqual([{ method: 'com.invoke', params: { instance: 'netobj:1', member: 'Count', kind: 'get', args: [] } }]);
    const set: ModuleCall = { ...count, member: 'CompareMode', params: [{ name: 'v', direction: 'in', valueExpr: '1' }], extra: { ...count.extra, access: 'set' } };
    expect(shapeComRequests(set, { v: 1 }, 'netobj:1')[0].params.kind).toBe('set');
    expect(() => shapeComRequests({ ...set, params: [] }, {}, 'netobj:1')).toThrow(/exactly one value/);
    const attach: ModuleCall = { adapter: 'ActiveX', params: [], extra: { clsid: '{EE09B103-97E0-11CF-978F-00A02463E06F}', create: 'attachOrCreate' } };
    expect(shapeComRequests(attach, {}, null)).toEqual([{ method: 'com.create', params: { clsid: '{EE09B103-97E0-11CF-978F-00A02463E06F}', mode: 'attachOrCreate' } }]);
    expect(() => shapeComRequests(count, {}, null)).toThrow(/Locals\.Dict is empty/);
    expect(() => shapeComRequests({ adapter: 'ActiveX', params: [] }, {}, null)).toThrow(/names no automation server/);
  });

  it('off Windows the step raises the plan A4 error', async () => {
    expect(com.unsupportedReason('darwin')).toBe('Module not supported on this platform: ActiveX');
    expect(com.unsupportedReason('linux')).toBe('Module not supported on this platform: ActiveX');
    expect(com.unsupportedReason('win32')).toBeNull();
    if (process.platform !== 'win32') {
      await expect(runModuleCall(fakeStep(add, { locals: [refP('Dict')] }), () => com)).rejects.toThrow('Module not supported on this platform: ActiveX');
    }
  });
});

describe.runIf(process.platform === 'win32')('ActiveX/COM on Windows', () => {
  it('calls Scripting.Dictionary', async () => {
    const locals = [refP('Dict'), numP('N'), strP('S')];
    const add = (k: string, v: string) => fakeStep({
      adapter: 'ActiveX', className: 'Scripting.Dictionary', member: 'Add',
      params: [{ name: 'Key', direction: 'in', valueExpr: `"${k}"` }, { name: 'Item', direction: 'in', valueExpr: `"${v}"` }],
      extra: { objectRef: 'Locals.Dict' },
    }, { locals });
    await runModuleCall(add('a', 'x'), () => com);
    await runModuleCall(add('b', 'y'), () => com);
    const count = fakeStep({ adapter: 'ActiveX', member: 'Count', params: [{ name: 'r', direction: 'return', valueExpr: 'Locals.N' }], extra: { objectRef: 'Locals.Dict', create: 'none', memberKind: 'property', access: 'get' } }, { locals });
    await runModuleCall(count, () => com);
    expect(locals[1].value).toBe(2);
    const item = fakeStep({ adapter: 'ActiveX', member: 'Item', params: [{ name: 'Key', direction: 'in', valueExpr: '"b"' }, { name: 'r', direction: 'return', valueExpr: 'Locals.S' }], extra: { objectRef: 'Locals.Dict', create: 'none', memberKind: 'property', access: 'get' } }, { locals });
    await runModuleCall(item, () => com);
    expect(locals[2].value).toBe('y');
  }, 60_000);
});
