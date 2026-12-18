// Create/Update Custom Enumeration Data Type from C#, C/C++, or Python enum source code.
import { useMemo, useState } from 'react';
import type { TypeDef } from '../../shared/model/doc';
import { container, num } from '../../shared/model/property';
import { applyOps } from '../settings/edit';
import { notify } from '../shell/store';
import { useDocs } from '../store/docs';
import { DialogFrame, openDialog } from './host';
import { Field } from './ui';

export interface ParsedEnumResult {
  name: string;
  members: { name: string; value: number }[];
}

/** Pure parser supporting C#, C/C++ (including typedef enum), and Python Enum classes. */
export function parseEnumSource(source: string): ParsedEnumResult | null {
  const clean = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '')
    .replace(/#[^\n]*/g, '');

  // C# / C / C++ style: enum Name { A = 0, B, C = 5 }
  const cMatch = /(?:enum(?:\s+class)?\s+([A-Za-z_]\w*)\s*(?::\s*[\w\s]+)?\{([\s\S]*?)\}|typedef\s+enum\s*\{([\s\S]*?)\}\s*([A-Za-z_]\w*))/i.exec(clean);
  if (cMatch) {
    const name = (cMatch[1] || cMatch[4] || '').trim();
    const body = cMatch[2] || cMatch[3] || '';
    const members: { name: string; value: number }[] = [];
    let nextVal = 0;
    for (const part of body.split(/[,;\n]/)) {
      const t = part.trim();
      if (!t) continue;
      const m = /^([A-Za-z_]\w*)(?:\s*=\s*(-?0x[0-9a-fA-F]+|-?\d+))?/.exec(t);
      if (!m) continue;
      const val = m[2] !== undefined ? Number(m[2]) : nextVal;
      if (!Number.isFinite(val)) continue;
      members.push({ name: m[1], value: val });
      nextVal = val + 1;
    }
    if (name && members.length) return { name, members };
  }

  // Python style: class Mode(Enum):\n    IDLE = 0\n    RUN = 1
  const pyMatch = /class\s+([A-Za-z_]\w*)\s*\([^)]*Enum[^)]*\)\s*:([\s\S]*)/i.exec(clean);
  if (pyMatch) {
    const name = pyMatch[1].trim();
    const lines = pyMatch[2].split(/\r?\n/);
    const members: { name: string; value: number }[] = [];
    let nextVal = 0;
    for (const line of lines) {
      if (line.trim() && !/^\s/.test(line)) break;
      const m = /^\s+([A-Za-z_]\w*)\s*=\s*(-?0x[0-9a-fA-F]+|-?\d+)/.exec(line);
      if (!m) continue;
      const val = Number(m[2]);
      if (!Number.isFinite(val)) continue;
      members.push({ name: m[1], value: val });
      nextVal = val + 1;
    }
    void nextVal;
    if (name && members.length) return { name, members };
  }

  return null;
}

const SAMPLE = `enum RelayMode {
  Open = 0,
  Closed = 1,
  Fault = 2
}`;

function CreateEnumTypeBody({ close }: { close(): void }) {
  const { selection, docs } = useDocs.getState();
  const docId = selection.docId;
  const doc = docId ? docs[docId] : undefined;
  const [source, setSource] = useState(SAMPLE);
  const parsed = useMemo(() => parseEnumSource(source), [source]);

  const apply = async () => {
    if (!docId || !doc || !parsed) return;
    const root = container(parsed.name, parsed.members.map((m) => num(m.name, m.value)), parsed.name);
    const typeDef: TypeDef = {
      name: parsed.name,
      version: '1.0.0.0',
      kind: 'DataType',
      root,
      sourceFile: doc.path ?? 'Untitled.seq',
    };
    const exists = doc.types.some((t) => t.name.toLowerCase() === parsed.name.toLowerCase());
    const op = exists ? ({ op: 'updateType', type: typeDef } as const) : ({ op: 'addType', type: typeDef } as const);
    const ok = await applyOps(docId, [op], `Create Enum Type ${parsed.name}`);
    if (ok) {
      notify(`Created enumeration type "${parsed.name}" (${parsed.members.length} values).`);
      close();
    }
  };

  return (
    <DialogFrame
      title="Create Enumeration Data Type from Code"
      subtitle="Paste a C#, C/C++, or Python enum definition to add a versioned DataType to the active sequence file."
      icon="types"
      wide
      onOk={() => void apply()}
      okLabel="Create Type"
      okDisabled={!docId || !parsed}
      onCancel={close}
      testId="create-enum-type-dialog"
    >
      {!docId ? <div className="sqe-banner is-error">Open a sequence file first.</div> : null}
      <Field label="Enum Source (C# / C / C++ / Python)">
        <textarea
          className="sqe-input is-mono"
          rows={8}
          value={source}
          onChange={(e) => setSource(e.target.value)}
        />
      </Field>
      {parsed ? (
        <div className="sqe-group-box">
          <b>Parsed: {parsed.name} ({parsed.members.length} members)</b>
          <table className="sqr-table" style={{ width: '100%' }}>
            <thead><tr><th>Enumerator</th><th>Value</th></tr></thead>
            <tbody>
              {parsed.members.map((m) => (
                <tr key={m.name}><td>{m.name}</td><td>{m.value}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="sqe-flag">Paste a valid C#, C/C++, or Python Enum definition.</div>
      )}
    </DialogFrame>
  );
}

export function openCreateEnumTypeDialog(): Promise<void> {
  return openDialog<void>((api) => <CreateEnumTypeBody close={() => api.close()} />).then(() => undefined);
}
