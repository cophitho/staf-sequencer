// Type Conflict Resolver & Modified Types Warning dialog: detects version/structure conflicts between
// a sequence file's embedded types and station/palette type definitions, then lets the user resolve each.
import { useMemo, useState } from 'react';
import type { TypeDef } from '../../shared/model/doc';
import { bumpVersion } from '../../shared/model/types';
import { applyOps } from '../settings/edit';
import { useDocs } from '../store/docs';
import { DialogFrame, openDialog } from './host';
import { Button } from './ui';

export interface TypeConflict {
  name: string;
  fileType: TypeDef;
  stationType?: TypeDef;
  reason: 'modifiedLocally' | 'versionMismatch' | 'fieldMismatch';
  fileFieldsCount: number;
  stationFieldsCount: number;
}

function fieldSignature(t: TypeDef): string {
  return (t.root.fields ?? []).map((f) => `${f.name}:${f.kind}`).join('|');
}

export function detectTypeConflicts(fileTypes: TypeDef[], paletteTypes: TypeDef[]): TypeConflict[] {
  const paletteByName = new Map(paletteTypes.map((t) => [t.name.toLowerCase(), t]));
  const conflicts: TypeConflict[] = [];

  for (const ft of fileTypes) {
    const st = paletteByName.get(ft.name.toLowerCase());
    const fCount = ft.root.fields?.length ?? 0;
    const sCount = st?.root.fields?.length ?? 0;
    if (st) {
      if (ft.version !== st.version) {
        conflicts.push({ name: ft.name, fileType: ft, stationType: st, reason: 'versionMismatch', fileFieldsCount: fCount, stationFieldsCount: sCount });
        continue;
      }
      if (fieldSignature(ft) !== fieldSignature(st)) {
        conflicts.push({ name: ft.name, fileType: ft, stationType: st, reason: 'fieldMismatch', fileFieldsCount: fCount, stationFieldsCount: sCount });
        continue;
      }
    }
    if (ft.modifiedSinceLastVersion) {
      conflicts.push({ name: ft.name, fileType: ft, stationType: st, reason: 'modifiedLocally', fileFieldsCount: fCount, stationFieldsCount: sCount });
    }
  }
  return conflicts;
}

type Choice = 'keep' | 'station' | 'bump';

function TypeConflictBody({ docId, close }: { docId: string; close(): void }) {
  const doc = useDocs((s) => s.docs[docId]);
  const allDocs = useDocs((s) => s.docs);

  const paletteTypes = useMemo(() => {
    const out: TypeDef[] = [];
    for (const [id, d] of Object.entries(allDocs)) {
      if (id === docId) continue;
      for (const t of d.types) out.push(t);
    }
    return out;
  }, [allDocs, docId]);

  const conflicts = useMemo(() => (doc ? detectTypeConflicts(doc.types, paletteTypes) : []), [doc, paletteTypes]);
  const [choices, setChoices] = useState<Record<string, Choice>>(() =>
    Object.fromEntries(conflicts.map((c) => [c.name, c.stationType ? 'station' : 'bump'])),
  );
  const [msg, setMsg] = useState('');

  if (!doc) return null;

  const applyAll = async () => {
    const ops = conflicts.flatMap((c) => {
      const ch = choices[c.name] ?? 'keep';
      if (ch === 'keep') return [];
      if (ch === 'station' && c.stationType) {
        return [{ op: 'updateType' as const, type: { ...structuredClone(c.stationType), sourceFile: doc.path ?? c.fileType.sourceFile, modifiedSinceLastVersion: false } }];
      }
      return [{ op: 'updateType' as const, type: { ...c.fileType, version: bumpVersion(c.fileType.version), modifiedSinceLastVersion: false } }];
    });
    if (!ops.length) { close(); return; }
    const ok = await applyOps(docId, ops, 'Resolve Type Conflicts');
    if (ok) close();
    else setMsg('Could not update protected type definitions without unlocking first.');
  };

  return (
    <DialogFrame
      title="Type Conflict & Modified Types Resolver"
      subtitle="Compare embedded sequence file types against loaded station/sibling types and bump modified type versions."
      wide
      testId="type-conflict-resolver"
      onOk={() => void applyAll()}
      okLabel="Apply Resolutions"
      onCancel={close}
    >
      {!conflicts.length ? (
        <div className="sqe-banner">No type conflicts or unversioned type modifications detected in this sequence file.</div>
      ) : (
        <div className="sqe-grid">
          <div className="sqe-grid-head" style={{ gridTemplateColumns: '1.2fr 1fr 1fr 1.2fr' }}>
            <span>Type</span><span>Reason</span><span>File / Station</span><span>Resolution</span>
          </div>
          {conflicts.map((c) => (
            <div key={c.name} className="sqe-grid-row" style={{ gridTemplateColumns: '1.2fr 1fr 1fr 1.2fr' }}>
              <span className="sqe-grid-c"><b>{c.name}</b></span>
              <span className="sqe-grid-c">{c.reason === 'modifiedLocally' ? 'Modified locally' : c.reason === 'versionMismatch' ? 'Version mismatch' : 'Field mismatch'}</span>
              <span className="sqe-grid-c">v{c.fileType.version} ({c.fileFieldsCount}f){c.stationType ? ` vs v${c.stationType.version} (${c.stationFieldsCount}f)` : ''}</span>
              <select
                className="sqe-select"
                value={choices[c.name] ?? 'keep'}
                onChange={(e) => setChoices({ ...choices, [c.name]: e.target.value as Choice })}
              >
                {c.stationType && <option value="station">Use Station/Other Version</option>}
                <option value="bump">Keep File & Bump Version</option>
                <option value="keep">Ignore (Keep Unchanged)</option>
              </select>
            </div>
          ))}
        </div>
      )}
      {msg && <div className="sqe-banner is-error">{msg}</div>}
    </DialogFrame>
  );
}

export function openTypeConflictResolver(docId?: string | null): Promise<void> {
  const id = docId ?? useDocs.getState().selection.docId;
  if (!id || !useDocs.getState().docs[id]) return Promise.resolve();
  return openDialog<void>((api) => <TypeConflictBody docId={id} close={() => api.close()} />).then(() => undefined);
}
