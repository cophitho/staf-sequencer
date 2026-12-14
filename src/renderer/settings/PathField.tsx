// A path control: the stored (often relative) path, a browse button, and the resolved absolute path in
// grey underneath, resolved against the file's folder and the station search directories.
import { useEffect, useState } from 'react';
import { Button, CommitInput } from '../dialogs/ui';

const dirOf = (p: string | null | undefined) => (p ? p.replace(/[\\/][^\\/]*$/, '') : null);

export function usePathStatus(path: string, docPath: string | null | undefined): string | null | undefined {
  const [resolved, setResolved] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    const api = typeof window !== 'undefined' ? window.sq?.editor : undefined;
    if (!path || !api) { setResolved(undefined); return; }
    void api.pathStatus([path], dirOf(docPath)).then((r) => { if (live) setResolved(r[0]?.resolved ?? null); });
    return () => { live = false; };
  }, [path, docPath]);
  return resolved;
}

export function PathField(props: { value: string; onCommit(v: string): void; extensions?: string[]; directory?: boolean; docPath?: string | null; disabled?: boolean; ariaLabel?: string; title?: string }) {
  const resolved = usePathStatus(props.value, props.docPath);
  return (
    <span className="sqe-pathfield">
      <span className="sqe-pathfield-row">
        <CommitInput value={props.value} onCommit={props.onCommit} disabled={props.disabled} ariaLabel={props.ariaLabel} />
        <Button
          small
          title="Browse"
          disabled={props.disabled}
          onClick={async () => {
            const api = window.sq?.editor;
            if (!api) return;
            const r = await api.pickFiles({ title: props.title ?? 'Select File', directory: props.directory, extensions: props.extensions?.filter(Boolean) });
            if (r[0]) props.onCommit(r[0]);
          }}
        >
          ...
        </Button>
      </span>
      {props.value ? (
        <span className={resolved === null ? 'sqe-pathfield-resolved is-missing' : 'sqe-pathfield-resolved'}>
          {resolved === undefined ? ' ' : resolved === null ? 'File not found in the search directories.' : resolved}
        </span>
      ) : null}
    </span>
  );
}
