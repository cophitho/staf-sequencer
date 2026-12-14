// Auto-hidden panes (Task 3): the 22px left icon strip, vertical side tabs on the right, tabs along the
// bottom, and the flyout that slides a hidden pane out over the dock.
import { useEffect, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { getPanel } from '../panels/registry';
import { dock, FloatingPanel } from './dock';
import { Icon } from './icons';
import { useShell, type Side } from './store';

function useHidden(side: Side) {
  // useShallow: filter() makes a new array each call, which zustand 5 would treat as a change forever.
  return useShell(useShallow((s) => s.hidden[s.mode].filter((h) => h.side === side && getPanel(h.id))));
}

export function IconStrip() {
  const hidden = useHidden('left');
  const flyout = useShell((s) => s.flyout);
  return (
    <div className="sq-icon-strip" data-testid="sq-icon-strip" data-parity="leftIconStrip">
      {hidden.map((h) => {
        const def = getPanel(h.id)!;
        return (
          <button key={h.id} type="button" className={flyout === h.id ? 'sq-strip-btn is-open' : 'sq-strip-btn'}
            title={def.title} data-testid={`sq-sidetab-${h.id}`}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={() => useShell.setState({ flyout: flyout === h.id ? null : h.id })}>
            <Icon name={def.icon ?? 'window'} />
          </button>
        );
      })}
    </div>
  );
}

export function SideTabs({ side }: { side: 'right' | 'bottom' }) {
  const hidden = useHidden(side);
  const flyout = useShell((s) => s.flyout);
  // Like the Sequence Editor, the right strip (21px) and the bottom row show only while a pane is hidden
  // there; with the agent docked on the right edge the panes run to the window edge (e2e/parity frame 03).
  if (!hidden.length) return null;
  return (
    <div className={`sq-sidetabs is-${side}`} data-testid={`sq-sidetabs-${side}`} data-parity={side === 'right' ? 'rightIconStrip' : undefined}>
      {hidden.map((h) => {
        const def = getPanel(h.id)!;
        return (
          <button key={h.id} type="button" className={flyout === h.id ? 'sq-sidetab is-open' : 'sq-sidetab'}
            data-testid={`sq-sidetab-${h.id}`} title={def.title}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={() => useShell.setState({ flyout: flyout === h.id ? null : h.id })}>
            <Icon name={def.icon ?? 'window'} size={14} />
            <span>{def.title}</span>
          </button>
        );
      })}
    </div>
  );
}

export function Flyout() {
  const flyout = useShell((s) => s.flyout);
  const side = useShell((s) => s.hidden[s.mode].find((h) => h.id === s.flyout)?.side);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!flyout) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node | null;
      if (ref.current && t && !ref.current.contains(t) && !(t as HTMLElement).closest?.('.sq-ctx, .sq-scrim')) useShell.setState({ flyout: null });
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') useShell.setState({ flyout: null }); };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey); };
  }, [flyout]);
  if (!flyout || !side || !getPanel(flyout)) return null;
  return (
    <div ref={ref} className={`sq-flyout is-${side}`} data-testid={`sq-flyout-${flyout}`}>
      <FloatingPanel id={flyout} />
    </div>
  );
}

/** Keeps dock.pin reachable for tests and other lanes without importing the dock module. */
export const pinPane = (id: string) => dock.pin(id);
