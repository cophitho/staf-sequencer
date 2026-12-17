// Applies SeqEditOps to a SequenceFileDoc draft (immer). Throws OpError with a user-facing message.
import type { PropertyObject } from '../model/property';
import { assign, parseLookup, resolve } from '../model/property';
import type { SequenceDoc, SequenceFileDoc, StepDoc, StepGroupName } from '../model/doc';
import { STEP_GROUPS } from '../model/doc';
import { verifyTypePassword } from '../model/types';
import type { PropTarget, SeqEditOp } from './seq-edit-op';

export class OpError extends Error {}

const groupKey = (g: StepGroupName) => (g === 'Setup' ? 'setup' : g === 'Main' ? 'main' : 'cleanup') as 'setup' | 'main' | 'cleanup';

export function findSequence(doc: SequenceFileDoc, name: string): SequenceDoc {
  const s = doc.sequences.find((q) => q.name === name);
  if (!s) throw new OpError(`No sequence named "${name}".`);
  return s;
}

export interface StepLocation { seq: SequenceDoc; group: StepGroupName; index: number; step: StepDoc }

export function locateStep(doc: SequenceFileDoc, stepId: string): StepLocation | undefined {
  for (const seq of doc.sequences)
    for (const g of STEP_GROUPS) {
      const arr = seq[groupKey(g)];
      const index = arr.findIndex((s) => s.id === stepId);
      if (index >= 0) return { seq, group: g, index, step: arr[index] };
    }
  return undefined;
}

export function stepsOf(seq: SequenceDoc, g: StepGroupName): StepDoc[] {
  return seq[groupKey(g)];
}

function targetRoot(doc: SequenceFileDoc, t: PropTarget): PropertyObject {
  switch (t.tree) {
    case 'fileGlobals': return doc.fileGlobals;
    case 'fileProps': return doc.props;
    case 'locals': return findSequence(doc, t.seq).locals;
    case 'parameters': return findSequence(doc, t.seq).parameters;
    case 'seqProps': return findSequence(doc, t.seq).props;
    case 'step': {
      const loc = locateStep(doc, t.stepId);
      if (!loc) throw new OpError('That step no longer exists.');
      return loc.step.props;
    }
    case 'type': {
      const ty = doc.types.find((x) => x.name === t.typeName);
      if (!ty) throw new OpError(`No type named "${t.typeName}" in this file.`);
      return ty.root;
    }
  }
}

function at(root: PropertyObject, path: string): PropertyObject {
  if (path === '') return root;
  const p = resolve(root, path);
  if (!p) throw new OpError(`Unknown property "${path}".`);
  return p;
}

function parentAndName(root: PropertyObject, path: string): [PropertyObject, string] {
  const segs = parseLookup(path);
  const last = segs[segs.length - 1];
  if (!last || !('name' in last)) throw new OpError(`"${path}" does not name a property.`);
  const parent = segs.length === 1 ? root : resolve(root, segs.slice(0, -1));
  if (!parent || parent.kind !== 'Container') throw new OpError(`"${path}" has no container parent.`);
  return [parent, last.name];
}

const uniqueSeqName = (doc: SequenceFileDoc, name: string) => {
  if (!name.trim()) throw new OpError('A sequence needs a name.');
  if (doc.sequences.some((s) => s.name === name)) throw new OpError(`A sequence named "${name}" already exists.`);
};

/** Property names must be identifiers, as in TestStand lookup strings. Readers build trees directly, so
 *  names already in a file are never checked here; only names a user or the agent types. */
export function checkPropertyName(name: string): void {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name))
    throw new OpError(`"${name}" is not a valid property name. Use letters, digits and underscores, starting with a letter or underscore.`);
}

export function applyOpDraft(doc: SequenceFileDoc, op: SeqEditOp): void {
  switch (op.op) {
    case 'setValue': {
      try { assign(at(targetRoot(doc, op.target), op.path), op.value); }
      catch (e) { throw e instanceof OpError ? e : new OpError((e as Error).message); }
      return;
    }
    case 'insertProperty': {
      const parent = at(targetRoot(doc, op.target), op.parentPath);
      if (parent.kind !== 'Container') throw new OpError('Properties can only be added to a container.');
      checkPropertyName(op.prop.name);
      const fields = (parent.fields ??= []);
      if (fields.some((f) => f.name.toLowerCase() === op.prop.name.toLowerCase()))
        throw new OpError(`"${op.prop.name}" already exists here.`);
      fields.splice(op.index ?? fields.length, 0, op.prop);
      return;
    }
    case 'deleteProperty': {
      const [parent, name] = parentAndName(targetRoot(doc, op.target), op.path);
      const i = parent.fields!.findIndex((f) => f.name.toLowerCase() === name.toLowerCase());
      if (i < 0) throw new OpError(`Unknown property "${op.path}".`);
      parent.fields!.splice(i, 1);
      return;
    }
    case 'renameProperty': {
      const [parent, name] = parentAndName(targetRoot(doc, op.target), op.path);
      checkPropertyName(op.newName);
      const p = parent.fields!.find((f) => f.name.toLowerCase() === name.toLowerCase());
      if (!p) throw new OpError(`Unknown property "${op.path}".`);
      // A case-only rename of the same property is allowed.
      if (parent.fields!.some((f) => f !== p && f.name.toLowerCase() === op.newName.toLowerCase()))
        throw new OpError(`"${op.newName}" already exists here.`);
      p.name = op.newName;
      return;
    }
    case 'replaceProperty': {
      const root = targetRoot(doc, op.target);
      if (op.path === '') {
        // Replace the whole tree in place (the parent holds it by reference). The tree keeps its own name.
        const name = root.name;
        for (const k of Object.keys(root)) delete (root as unknown as Record<string, unknown>)[k];
        Object.assign(root, op.prop, { name });
        return;
      }
      const [parent, name] = parentAndName(root, op.path);
      const i = parent.fields!.findIndex((f) => f.name.toLowerCase() === name.toLowerCase());
      if (i < 0) throw new OpError(`Unknown property "${op.path}".`);
      parent.fields![i] = { ...op.prop, name: parent.fields![i].name };
      return;
    }
    case 'insertSteps': {
      const arr = stepsOf(findSequence(doc, op.seq), op.group);
      const ids = new Set<string>();
      for (const s of op.steps) {
        if (locateStep(doc, s.id) || ids.has(s.id)) throw new OpError(`Step id ${s.id} is already in use.`);
        ids.add(s.id);
      }
      arr.splice(Math.max(0, Math.min(op.index, arr.length)), 0, ...op.steps);
      return;
    }
    case 'deleteSteps': {
      for (const id of op.stepIds) {
        const loc = locateStep(doc, id);
        if (!loc) throw new OpError('A step to delete no longer exists.');
        stepsOf(loc.seq, loc.group).splice(loc.index, 1);
      }
      return;
    }
    case 'moveSteps': {
      const moving: StepDoc[] = [];
      const dest = stepsOf(findSequence(doc, op.seq), op.group);
      let index = op.index;
      for (const id of op.stepIds) {
        const loc = locateStep(doc, id);
        if (!loc) throw new OpError('A step to move no longer exists.');
        const src = stepsOf(loc.seq, loc.group);
        if (src === dest && loc.index < index) index--;
        moving.push(src.splice(loc.index, 1)[0]);
      }
      dest.splice(Math.max(0, Math.min(index, dest.length)), 0, ...moving);
      return;
    }
    case 'renameStep': {
      const loc = locateStep(doc, op.stepId);
      if (!loc) throw new OpError('That step no longer exists.');
      loc.step.name = op.name;
      return;
    }
    case 'setStepSettings': {
      const loc = locateStep(doc, op.stepId);
      if (!loc) throw new OpError('That step no longer exists.');
      Object.assign(loc.step.settings, op.settings);
      return;
    }
    case 'setStepComment': {
      const loc = locateStep(doc, op.stepId);
      if (!loc) throw new OpError('That step no longer exists.');
      loc.step.comment = op.comment;
      return;
    }
    case 'setModule': {
      const loc = locateStep(doc, op.stepId);
      if (!loc) throw new OpError('That step no longer exists.');
      loc.step.adapter = op.adapter;
      if (op.module) loc.step.module = op.module; else delete loc.step.module;
      return;
    }
    case 'addSequence': {
      uniqueSeqName(doc, op.sequence.name);
      doc.sequences.splice(op.index ?? doc.sequences.length, 0, op.sequence);
      return;
    }
    case 'deleteSequence': {
      const i = doc.sequences.findIndex((s) => s.name === op.name);
      if (i < 0) throw new OpError(`No sequence named "${op.name}".`);
      doc.sequences.splice(i, 1);
      return;
    }
    case 'renameSequence': {
      const seq = findSequence(doc, op.name);
      if (op.newName === op.name) return;
      uniqueSeqName(doc, op.newName);
      seq.name = op.newName;
      return;
    }
    case 'setSequenceComment': findSequence(doc, op.name).comment = op.comment; return;
    case 'setSequenceKind': {
      const seq = findSequence(doc, op.name);
      seq.kind = op.kind;
      const kinds = ['Normal', 'Callback', 'ExecutionEntryPoint', 'ConfigurationEntryPoint'] as const;
      const typeNum = Math.max(0, kinds.indexOf(op.kind));
      const fields = (seq.props.fields ??= []);
      let rts = fields.find((f) => f.name === 'RTS');
      if (!rts) {
        rts = { name: 'RTS', kind: 'Container', flags: 0, fields: [] };
        fields.push(rts);
      }
      const rtsFields = (rts.fields ??= []);
      const typeField = rtsFields.find((f) => f.name === 'Type');
      if (typeField) typeField.value = typeNum;
      else rtsFields.push({ name: 'Type', kind: 'Number', flags: 0, value: typeNum });
      return;
    }
    case 'setModelOption': doc.modelOption = op.option; return;
    case 'setFileProtection': doc.protection = op.protection; return;
    case 'addType': {
      if (doc.types.some((t) => t.name === op.type.name)) throw new OpError(`Type "${op.type.name}" already exists in this file.`);
      doc.types.push(op.type);
      return;
    }
    case 'updateType': {
      const i = doc.types.findIndex((t) => t.name === op.type.name);
      if (i < 0) throw new OpError(`No type named "${op.type.name}" in this file.`);
      if (!verifyTypePassword(doc.types[i], op.password))
        throw new OpError(`Type "${op.type.name}" is password protected. Enter its password to edit it.`);
      doc.types[i] = op.type;
      return;
    }
    case 'deleteType': {
      const i = doc.types.findIndex((t) => t.name === op.name);
      if (i < 0) throw new OpError(`No type named "${op.name}" in this file.`);
      doc.types.splice(i, 1);
      return;
    }
    case 'overrideCallback': {
      uniqueSeqName(doc, op.name);
      doc.sequences.push({ ...op.sequence, name: op.name, kind: 'Callback' });
      return;
    }
  }
}
