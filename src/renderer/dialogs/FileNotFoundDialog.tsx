// File Not Found resolver dialog: lets the operator browse a replacement path, add a search directory, or skip.
import { useState } from 'react';
import { saveStation, useStation } from '../variables/stationStore';
import { DialogFrame, openDialog } from './host';
import { Button, Field } from './ui';

export type FileNotFoundChoice =
  | { action: 'replace'; path: string }
  | { action: 'addSearchDir'; dir: string }
  | { action: 'skip' };

function FileNotFoundBody({ missingPath, close }: { missingPath: string; close(r?: FileNotFoundChoice): void }) {
  const [replacement, setReplacement] = useState(missingPath);

  const browseFile = async () => {
    const r = await window.sq.editor.pickFiles({ title: 'Locate Missing File' });
    if (r?.[0]) setReplacement(r[0]);
  };

  const addSearchDir = async () => {
    const r = await window.sq.editor.pickFiles({ title: 'Add Search Directory', directory: true });
    if (!r?.[0]) return;
    const st = useStation.getState().station;
    if (!st.searchDirectories.some((d) => d.path.toLowerCase() === r[0].toLowerCase())) {
      await saveStation({
        ...st,
        searchDirectories: [...st.searchDirectories, { path: r[0], enabled: true, searchSubdirs: true }],
      });
    }
    close({ action: 'addSearchDir', dir: r[0] });
  };

  return (
    <DialogFrame
      title="File Not Found"
      subtitle="Locate the missing sequence or code module, or add its folder to Search Directories."
      icon="open"
      wide
      onOk={() => close({ action: 'replace', path: replacement })}
      okLabel="Use Path"
      okDisabled={!replacement.trim()}
      onCancel={() => close({ action: 'skip' })}
      testId="file-not-found-dialog"
    >
      <div className="sqe-flag">Missing file: <span className="is-mono">{missingPath}</span></div>
      <Field label="Replacement Path">
        <div className="sqe-inline">
          <input className="sqe-input" value={replacement} onChange={(e) => setReplacement(e.target.value)} />
          <Button small onClick={() => void browseFile()}>Browse...</Button>
        </div>
      </Field>
      <div className="sqe-inline">
        <Button small onClick={() => void addSearchDir()}>Add Folder to Search Directories...</Button>
      </div>
    </DialogFrame>
  );
}

export function openFileNotFoundDialog(missingPath: string): Promise<FileNotFoundChoice> {
  return openDialog<FileNotFoundChoice>((api) => (
    <FileNotFoundBody missingPath={missingPath} close={(r) => api.close(r)} />
  )).then((r) => r ?? { action: 'skip' });
}
