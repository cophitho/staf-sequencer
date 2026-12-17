// Quick Drop palette (CmdOrCtrl+K): fast searchable launcher for Step Types, Sequences/Steps, and Commands.
import { useMemo, useState } from 'react';
import { COMMANDS } from '../../shared/commands';
import { STEP_GROUPS } from '../../shared/model/doc';
import { getStepType, stepTypes } from '../../shared/steps/registry';
import { cmdStatus, invoke } from '../shell/commandState';
import { Icon, stepTypeIcon, type IconName } from '../shell/icons';
import { Dialog, showModal } from '../shell/overlays';
import { insertionPoint, insertSteps } from '../steps/actions';
import { stepNames, uniqueName } from '../steps/model';
import { useCurrent, useDocs } from '../store/docs';

interface DropItem {
  id: string;
  kind: 'stepType' | 'sequence' | 'step' | 'command';
  badge: string;
  label: string;
  detail: string;
  icon: IconName;
  run(): void | Promise<void>;
}

function QuickDropBody({ close }: { close(): void }) {
  const [query, setQuery] = useState('');
  const [idx, setIdx] = useState(0);
  const { docId, doc, seq } = useCurrent();

  const items = useMemo<DropItem[]>(() => {
    const out: DropItem[] = [];
    if (docId && doc && seq) {
      for (const t of stepTypes()) {
        out.push({
          id: `type:${t.type}`,
          kind: 'stepType',
          badge: 'Insert Step',
          label: t.displayName || t.type,
          detail: t.category,
          icon: stepTypeIcon(t.type, t.category),
          run: async () => {
            const at = insertionPoint('below');
            const def = getStepType(t.type);
            if (!at || !def) return;
            const name = uniqueName(def.displayName || def.type, stepNames(seq));
            await insertSteps([def.create(name)], at.group, at.index, `Insert ${def.displayName}`);
          },
        });
      }
      for (const q of doc.sequences) {
        out.push({
          id: `seq:${q.name}`,
          kind: 'sequence',
          badge: 'Sequence',
          label: q.name,
          detail: q.kind,
          icon: 'sequence',
          run: () => useDocs.getState().select({ docId, sequence: q.name, stepIds: [] }),
        });
        for (const g of STEP_GROUPS) {
          const arr = g === 'Setup' ? q.setup : g === 'Main' ? q.main : q.cleanup;
          for (const st of arr) {
            out.push({
              id: `step:${q.name}:${st.id}`,
              kind: 'step',
              badge: `${q.name} · ${g}`,
              label: st.name,
              detail: st.type,
              icon: stepTypeIcon(st.type),
              run: () => useDocs.getState().select({ docId, sequence: q.name, group: g, stepIds: [st.id] }),
            });
          }
        }
      }
    }
    for (const c of Object.values(COMMANDS)) {
      const st = cmdStatus(c.id);
      if (!st.enabled) continue;
      out.push({
        id: `cmd:${c.id}`,
        kind: 'command',
        badge: 'Command',
        label: c.label.replace(/\.\.\.$/, ''),
        detail: c.accel ?? c.id,
        icon: (c.icon as IconName) || 'dot',
        run: () => invoke(c.id),
      });
    }
    return out;
  }, [docId, doc, seq]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items.slice(0, 60);
    return items.filter((it) => `${it.label} ${it.badge} ${it.detail}`.toLowerCase().includes(q)).slice(0, 60);
  }, [items, query]);

  const clamped = Math.min(idx, Math.max(0, filtered.length - 1));
  const execItem = (it: DropItem | undefined) => {
    if (!it) return;
    close();
    void it.run();
  };

  return (
    <Dialog
      title="Quick Drop"
      subtitle="Insert a step type, jump to a sequence/step, or run any editor command"
      icon="find"
      wide
      onCancel={close}
      testId="quick-drop-dialog"
      buttons={<button type="button" className="sq-btn" onClick={close}>Close</button>}
    >
      <input
        className="sq-input"
        autoFocus
        placeholder="Type to search step types, sequences, steps, or commands..."
        value={query}
        onChange={(e) => { setQuery(e.target.value); setIdx(0); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(filtered.length - 1, i + 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
          else if (e.key === 'Enter') { e.preventDefault(); execItem(filtered[clamped]); }
        }}
        data-testid="quick-drop-input"
      />
      <div className="sq-listbox" role="listbox" style={{ height: 320 }}>
        {filtered.map((it, i) => (
          <div
            key={it.id}
            role="option"
            aria-selected={i === clamped}
            className={`sq-listrow${i === clamped ? ' is-selected' : ''}`}
            onClick={() => execItem(it)}
            onMouseEnter={() => setIdx(i)}
          >
            <Icon name={it.icon} size={14} />
            <span style={{ fontWeight: 500 }}>{it.label}</span>
            <span className="sq-muted" style={{ marginLeft: 6 }}>{it.detail}</span>
            <span className="sqe-badge" style={{ marginLeft: 'auto' }}>{it.badge}</span>
          </div>
        ))}
        {!filtered.length ? <div className="sq-pane-empty">No matches for "{query}".</div> : null}
      </div>
    </Dialog>
  );
}

export function openQuickDrop(): Promise<void> {
  return showModal<void>((close) => <QuickDropBody close={() => close()} />).then(() => undefined);
}
