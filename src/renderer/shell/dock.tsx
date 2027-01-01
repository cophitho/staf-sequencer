// The docking shell (Task 3), on dockview's core API. Panes come from the panel registry and go to their
// area (A5): left Insertion Palette, centre document tabs, right Variables/Sequences, bottom Step Settings.
// Layouts are saved per mode (edit, run). Auto-hidden panes leave the dock and show as side tabs; that part
// is ours, so pin and unpin behave like the Sequence Editor (one pane at a time, on the edge it came from).
import { Component, createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  createDockview, themeLight,
  type AddPanelPositionOptions, type DockviewApi, type DockviewGroupPanel, type GroupPanelPartInitParameters,
  type IContentRenderer, type IDockviewPanel, type ITabRenderer, type SerializedDockview, type TabPartInitParameters,
} from 'dockview';
import { getPanel, getPanels, type DockArea, type PanelDef } from '../panels/registry';
import { useDocs } from '../store/docs';
import { iconSvg, isIconName } from './icon-data';
import { Icon } from './icons';
import { askSave } from './overlays';
import { defaultHidden, notify, saveSetting, setting, useShell, type ShellMode, type Side } from './store';

/** Registry id of the Sequence File window; one centre panel per open document uses it. */
export const DOC_COMPONENT = 'sequenceFile';
const DOC = 'doc:';
const WELCOME = 'welcome';

export const isDocPanel = (id: string) => id.startsWith(DOC);
export const docPanelId = (docId: string) => `${DOC}${docId}`;

// ---- what a panel's React tree can read ----

export interface PanelCtx { panelId: string; params: Record<string, unknown>; floating: boolean }
const PanelContext = createContext<PanelCtx>({ panelId: '', params: {}, floating: false });
/** The hosting panel's id and params ({ docId } for a Sequence File window). */
export function usePanel(): PanelCtx { return useContext(PanelContext); }

function areaOfPanel(id: string): DockArea | undefined {
  if (isDocPanel(id) || id === WELCOME) return 'center';
  const a = getPanel(id)?.area;
  return a === 'window' ? 'center' : a;
}

// Default group sizes in CSS px at 100% scaling, measured from the Sequence Editor frames (e2e/parity/
// reference.json): edit mode 01/04, run mode 06/08. A group beside another starts after a GAP_X splitter
// gap and a group under another after GAP_Y, so these are the visible pane sizes plus the gap (right 379 +
// 4, bottom 313 + 1, run right 237 + 4, run bottom 308 + 1, Threads 667 + 4). The agent pane docks full
// height on the right edge at 557 + 4 (frame 03).
const GAP_X = 4;
const GAP_Y = 1;
const SIZES: Record<ShellMode, { left: number; right: number; bottom: number; outer: number; split: number }> = {
  edit: { left: 224, right: 383, bottom: 314, outer: 561, split: 671 },
  run: { left: 224, right: 241, bottom: 309, outer: 561, split: 671 },
};
const sizes = () => SIZES[useShell.getState().mode];
const PARITY: Partial<Record<DockArea, string>> = { left: 'leftDock', right: 'rightDock', bottom: 'bottomDock', center: 'centreDock' };
/** Panes named for the layout parity check (e2e/parity) when they are a group's visible pane. */
const PARITY_PANE: Record<string, string> = {
  'run.threads': 'threadsPane', 'run.watch': 'watchPane', agent: 'agentDock', 'agent.specifications': 'specificationsPane',
};
const opensIn = (p: PanelDef, mode: ShellMode) => (p.openIn ? p.openIn.includes(mode) : !!p.initiallyOpen);
const isOuter = (id: string) => !!getPanel(id)?.outer;
const hasOuter = (g: DockviewGroupPanel) => g.panels.some((p) => isOuter(p.id));

// ---- React content inside dockview ----

class ReactContent implements IContentRenderer {
  readonly element = document.createElement('div');
  private root: Root | null = null;
  constructor(private readonly component: string, private readonly id: string) {
    this.element.className = 'sq-pane-host';
    this.element.dataset.panel = id;
  }
  init(params: GroupPanelPartInitParameters): void {
    this.root = createRoot(this.element);
    this.root.render(<PanelBody component={this.component} panelId={this.id} params={(params.params ?? {}) as Record<string, unknown>} />);
  }
  dispose(): void {
    const r = this.root;
    this.root = null;
    // Unmount after dockview finishes its own DOM work; React warns about synchronous unmounts mid-render.
    setTimeout(() => r?.unmount(), 0);
  }
}

/** Tab with our icon, the title and a close button (TestStand document tabs). */
class SqTab implements ITabRenderer {
  readonly element = document.createElement('div');
  private label = document.createElement('span');
  private disposers: { dispose(): void }[] = [];
  constructor(private readonly id: string) {
    this.element.className = 'sq-dv-tab';
    this.element.dataset.testid = `sq-tab-${id}`;
  }
  init(params: TabPartInitParameters): void {
    const icon = document.createElement('span');
    icon.className = 'sq-dv-tab-icon';
    const def = getPanel(this.id);
    const name = isDocPanel(this.id) ? 'sequenceFile' : def?.icon && isIconName(def.icon) ? def.icon : 'file';
    icon.innerHTML = iconSvg(name as Parameters<typeof iconSvg>[0]);
    this.label.className = 'sq-dv-tab-label';
    this.label.textContent = params.title ?? this.id;
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'sq-dv-tab-close';
    close.title = 'Close';
    close.innerHTML = iconSvg('close');
    close.addEventListener('mousedown', (e) => e.stopPropagation());
    close.addEventListener('click', (e) => { e.stopPropagation(); void dock.requestClose(this.id); });
    this.element.append(icon, this.label, close);
    this.disposers.push(params.api.onDidTitleChange((e) => { this.label.textContent = e.title; }));
  }
  dispose(): void { for (const d of this.disposers) d.dispose(); }
}

function PanelBody(props: { component: string; panelId: string; params: Record<string, unknown>; floating?: boolean }) {
  const { component, panelId, params } = props;
  let def: PanelDef | undefined;
  let body: ReactNode;
  if (component === WELCOME) body = <Welcome />;
  else {
    def = getPanel(component);
    body = def ? <def.component /> : <div className="sq-pane-empty">This pane is not available in this build.</div>;
  }
  const area = component === WELCOME || component === DOC_COMPONENT ? 'center' : def?.area;
  const framed = area === 'left' || area === 'right' || area === 'bottom';
  return (
    <PanelContext.Provider value={{ panelId, params, floating: !!props.floating }}>
      <ErrorBoundary name={def?.title ?? component}>
        {framed ? <PaneFrame id={panelId} title={def!.title} floating={!!props.floating}>{body}</PaneFrame> : body}
      </ErrorBoundary>
    </PanelContext.Provider>
  );
}

/** Pane chrome: title in a large light font, pin and close at the right. */
function PaneFrame(props: { id: string; title: string; floating: boolean; children: ReactNode }) {
  const locked = useShell((s) => s.lock.panes);
  return (
    <div className="sq-pane" data-testid={`sq-pane-${props.id}`}>
      <div className="sq-pane-head">
        <span className="sq-pane-title">{props.title}</span>
        {locked ? null : (
          <>
            <button type="button" className="sq-pane-btn" data-testid={`sq-pin-${props.id}`}
              title={props.floating ? 'Dock' : 'Auto Hide'}
              onClick={() => (props.floating ? dock.pin(props.id) : dock.unpin(props.id))}>
              <Icon name={props.floating ? 'unpin' : 'pin'} size={14} />
            </button>
            <button type="button" className="sq-pane-btn" title="Close" data-testid={`sq-close-${props.id}`}
              onClick={() => dock.closePane(props.id)}>
              <Icon name="close" size={14} />
            </button>
          </>
        )}
      </div>
      <div className="sq-pane-body">{props.children}</div>
    </div>
  );
}

function Welcome() {
  const [examples, setExamples] = useState<{ name: string; file: string }[]>([]);
  const [err, setErr] = useState('');
  useEffect(() => { void window.sq.doc.examples?.().then(setExamples, () => setExamples([])); }, []);
  const open = async (file: string) => {
    const r = await window.sq.doc.openExample(file);
    setErr(r && 'error' in r ? r.error : '');
  };
  return (
    <div className="sq-welcome" data-testid="sq-welcome">
      <Icon name="sequenceFile" size={32} />
      <p>No sequence file is open.</p>
      <p className="sq-muted">Use File, New, Sequence File or File, Open File.</p>
      {examples.length > 0 && (
        <div className="sq-welcome-examples" data-testid="sq-welcome-examples">
          <p className="sq-muted">Or open an example. It runs on simulated instruments:</p>
          {examples.map((x) => (
            <button key={x.file} type="button" data-testid={`sq-example-${x.file}`} onClick={() => void open(x.file)}>{x.name}</button>
          ))}
          {err && <p className="sq-welcome-err" role="alert">{err}</p>}
        </div>
      )}
    </div>
  );
}

class ErrorBoundary extends Component<{ name: string; children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(e: unknown) { return { error: e instanceof Error ? e.message : String(e) }; }
  render() {
    if (this.state.error) return <div className="sq-pane-empty">{this.props.name} failed: {this.state.error}</div>;
    return this.props.children;
  }
}

/** Renders a registered pane outside dockview (auto-hide flyouts). */
export function FloatingPanel({ id }: { id: string }) {
  return <PanelBody component={id} panelId={id} params={{}} floating />;
}

// ---- the controller ----

type Layouts = Partial<Record<ShellMode, SerializedDockview>>;

interface GridNode {
  type: 'branch' | 'leaf';
  size?: number;
  data: unknown;
}

interface LeafData {
  id: string;
  views: string[];
  activeView?: string;
  hideHeader?: boolean;
}

/**
 * Strips orphaned grid leaves (e.g. a ghost `doc:*` view missing from `panels`) and unreferenced
 * panel entries from a serialized Dockview layout so corrupted layouts self-heal cleanly.
 */
export function sanitizeLayout(layout: SerializedDockview): SerializedDockview | null {
  if (!layout || typeof layout !== 'object') return null;
  const rawPanels = (layout.panels && typeof layout.panels === 'object')
    ? (layout.panels as Record<string, unknown>)
    : {};
  const validPanelIds = new Set(Object.keys(rawPanels));
  const usedPanelIds = new Set<string>();
  const liveLeafIds: string[] = [];

  const pruneNode = (node: GridNode | null | undefined): GridNode | null => {
    if (!node || typeof node !== 'object') return null;
    if (node.type === 'leaf') {
      const data = node.data as LeafData | undefined;
      if (!data || !Array.isArray(data.views)) return null;
      const views = data.views.filter((id) => validPanelIds.has(id));
      if (views.length === 0) return null;
      for (const id of views) usedPanelIds.add(id);
      liveLeafIds.push(data.id);
      const activeView = data.activeView && views.includes(data.activeView) ? data.activeView : views[0];
      return { ...node, data: { ...data, views, activeView } };
    }
    if (node.type === 'branch' && Array.isArray(node.data)) {
      const children = (node.data as GridNode[]).map(pruneNode).filter((n): n is GridNode => n !== null);
      if (children.length === 0) return null;
      if (children.length === 1) return children[0];
      return { ...node, data: children };
    }
    return null;
  };

  const rawRoot = (layout.grid as { root?: GridNode } | undefined)?.root;
  const nextRoot = pruneNode(rawRoot);
  if (!nextRoot) return null;

  const nextPanels: Record<string, unknown> = {};
  for (const id of usedPanelIds) {
    if (id in rawPanels) nextPanels[id] = rawPanels[id];
  }

  const activeGroup = layout.activeGroup && liveLeafIds.includes(layout.activeGroup)
    ? layout.activeGroup
    : liveLeafIds[0];

  return {
    ...layout,
    grid: {
      ...(layout.grid as Record<string, unknown>),
      root: nextRoot,
    } as SerializedDockview['grid'],
    panels: nextPanels as SerializedDockview['panels'],
    ...(activeGroup ? { activeGroup } : {}),
  };
}

class Dock {
  api: DockviewApi | null = null;
  private el: HTMLElement | null = null;
  private loading = false;
  private syncing = false;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private unsub: (() => void)[] = [];

  mount(el: HTMLElement): void {
    if (this.api) this.unmount();
    this.el = el;
    const api = createDockview(el, {
      theme: themeLight,
      disableFloatingGroups: true,
      createComponent: (o) => new ReactContent(o.name, o.id),
      // dockview only calls createTabComponent when a tab component name is set.
      defaultTabComponent: 'sq',
      createTabComponent: (o) => new SqTab(o.id),
      // We size the dock ourselves (fit) so side panes keep their width when the window resizes.
      disableAutoResizing: true,
    });
    this.api = api;
    el.style.setProperty('--sq-gap-x', `${GAP_X}px`);
    el.style.setProperty('--sq-gap-y', `${GAP_Y}px`);
    this.size = [el.clientWidth, el.clientHeight];
    if (el.clientWidth && el.clientHeight) api.layout(el.clientWidth, el.clientHeight);
    const ro = new ResizeObserver(() => this.fit());
    ro.observe(el);
    this.unsub.push(() => ro.disconnect());
    if (window.sq?.results?.testHooks) installTestHook(this);
    const d = [
      api.onDidLayoutChange(() => { this.updateHeaders(); this.remember(); this.scheduleSave(); }),
      api.onDidActivePanelChange(() => this.updateHeaders()),
      api.onDidActivePanelChange((e) => {
        if (this.loading || this.syncing) return;
        const p = (e as { panel?: IDockviewPanel } | undefined)?.panel ?? api.activePanel;
        if (p && isDocPanel(p.id)) {
          const docId = p.id.slice(DOC.length);
          if (useDocs.getState().docs[docId] && useDocs.getState().selection.docId !== docId) selectDoc(docId);
          // Clicking back onto a sequence file tab while in Run mode returns to Edit mode (showing Step Settings).
          if (useShell.getState().mode === 'run') {
            queueMicrotask(() => {
              if (this.loading || this.syncing || useShell.getState().mode !== 'run') return;
              this.setMode('edit');
              this.api?.getPanel(p.id)?.api.setActive();
            });
          }
        }
      }),
    ];
    this.unsub.push(() => d.forEach((x) => x.dispose()));
    this.load(useShell.getState().mode);
    // Documents: one centre tab per open file, and the active tab follows the selection.
    this.unsub.push(useDocs.subscribe((s, prev) => {
      if (s.order !== prev.order || s.infos !== prev.infos) {
        this.syncDocs();
        if (s.order.length > prev.order.length && useShell.getState().mode === 'run') this.setMode('edit');
      }
      if (s.selection.docId !== prev.selection.docId && s.selection.docId) {
        if (useShell.getState().mode === 'run') this.setMode('edit');
        const p = this.api?.getPanel(docPanelId(s.selection.docId));
        if (p && this.api?.activePanel?.id !== p.id) p.api.setActive();
      }
    }));
    this.unsub.push(useShell.subscribe((s, prev) => { if (s.lock !== prev.lock) this.applyLock(); }));
  }

  /** Lays the dock out at its element's size. Docked side panes keep their pixel size and the centre takes
   *  the difference, as in the Sequence Editor (dockview alone would scale every pane by proportion). */
  fit(): void {
    const api = this.api, el = this.el;
    if (!api || !el) return;
    const w = el.clientWidth, h = el.clientHeight;
    if (!w || !h || (this.size[0] === w && this.size[1] === h)) return;
    // dockview may already have scaled the panes for the new size, so the sizes come from before it did.
    const keep = this.kept;
    this.size = [w, h];
    api.layout(w, h);
    this.restore(keep);
    this.kept = this.snapshot();
  }

  /** Side group sizes at the last layout change made at the current dock size (not by a window resize). */
  private kept: ReturnType<Dock['snapshot']> = [];
  private size: [number, number] = [0, 0];
  private remember(): void {
    const el = this.el;
    if (el && el.clientWidth === this.size[0] && el.clientHeight === this.size[1]) this.kept = this.snapshot();
  }

  /** The sizes of the docked side groups, to put back after dockview shares space out again. */
  private snapshot(): { g: DockviewGroupPanel; area: DockArea; width: number; height: number }[] {
    return (this.api?.groups ?? [])
      .filter((g) => g.panels.length && this.classify(g) !== 'center')
      .map((g) => ({ g, area: this.classify(g), width: g.api.width, height: g.api.height }));
  }

  private restore(keep: ReturnType<Dock['snapshot']>): void {
    // Left first: resizing the first view of a row moves its last view, which the later calls put back.
    const live = new Set(this.api?.groups ?? []);
    const list = keep.filter((k) => live.has(k.g)).sort((a, b) => (a.area === 'left' ? 0 : 1) - (b.area === 'left' ? 0 : 1));
    for (const k of list) {
      if (k.area === 'bottom') {
        k.g.api.setSize({ height: k.height });
        if (this.hasRightNeighbour(k.g)) k.g.api.setSize({ width: k.width });
      } else k.g.api.setSize({ width: k.width });
    }
  }

  private hasRightNeighbour(g: DockviewGroupPanel): boolean {
    const r = g.element.getBoundingClientRect();
    // Only another bottom group counts: setting a width against the right pane would resize the column.
    return (this.api?.groups ?? []).some((o) => {
      if (o === g || !o.panels.length || this.classify(o) !== 'bottom') return false;
      const q = o.element.getBoundingClientRect();
      return q.left >= r.right - 1 && q.top < r.bottom && q.bottom > r.top;
    });
  }

  unmount(): void {
    this.flushSave();
    for (const u of this.unsub) u();
    this.unsub = [];
    this.api?.dispose();
    this.api = null;
  }

  // ---- geometry: which edge a group sits on ----

  private classify(g: DockviewGroupPanel): DockArea {
    if (g.panels.some((p) => areaOfPanel(p.id) === 'center')) return 'center';
    const el = this.el;
    if (!el) return areaOfPanel(g.panels[0]?.id ?? '') ?? 'center';
    const d = el.getBoundingClientRect();
    const r = g.element.getBoundingClientRect();
    const near = (a: number, b: number) => Math.abs(a - b) < 3;
    const tall = r.height > d.height * 0.6;
    const L = near(r.left, d.left), R = near(r.right, d.right), B = near(r.bottom, d.bottom);
    if (B && !(L && tall) && !(R && tall)) return 'bottom';
    if (L) return 'left';
    if (R) return 'right';
    if (B) return 'bottom';
    return areaOfPanel(g.panels[0]?.id ?? '') ?? 'center';
  }

  /** The first group on an edge. Groups of outer panes (the agent) count only when `outer` is true. */
  groupFor(area: DockArea, outer = false): DockviewGroupPanel | undefined {
    const a = area === 'window' ? 'center' : area;
    const groups = (this.api?.groups ?? []).filter((g) => a === 'center' || hasOuter(g) === outer);
    return groups.find((g) => g.panels.length && this.classify(g) === a)
      ?? groups.find((g) => g.panels.some((p) => areaOfPanel(p.id) === a));
  }

  private positionFor(area: DockArea, outer = false): AddPanelPositionOptions | undefined {
    const a = area === 'window' ? 'center' : area;
    const existing = this.groupFor(a, outer);
    if (existing) return { referenceGroup: existing, direction: 'within' };
    // An outer pane docks along the whole window edge, outside every other group.
    if (outer && a !== 'center') return { direction: a === 'bottom' ? 'below' : a };
    const center = this.groupFor('center');
    if (a === 'center') {
      const right = this.groupFor('right'), left = this.groupFor('left'), bottom = this.groupFor('bottom');
      if (right) return { referenceGroup: right, direction: 'left' };
      if (left) return { referenceGroup: left, direction: 'right' };
      if (bottom) return { referenceGroup: bottom, direction: 'above' };
      return undefined;
    }
    if (a === 'left') return { direction: 'left' };
    if (a === 'right') return center ? { referenceGroup: center, direction: 'right' } : { direction: 'right' };
    return center ? { referenceGroup: center, direction: 'below' } : { direction: 'below' };
  }

  private addDef(def: PanelDef, area: DockArea = def.area, position?: AddPanelPositionOptions): IDockviewPanel | undefined {
    const api = this.api;
    if (!api) return undefined;
    const pos = position ?? this.positionFor(area, !!def.outer);
    const a = area === 'window' ? 'center' : area;
    const z = sizes();
    const size = def.outer && a === 'right' ? { initialWidth: z.outer }
      : a === 'left' || a === 'right' ? { initialWidth: z[a] } : a === 'bottom' ? { initialHeight: z.bottom } : {};
    const keep = this.snapshot();
    const panel = api.addPanel({ id: def.id, component: def.id, title: def.title, ...(pos ? { position: pos } : {}), ...size });
    // A pane that makes a new group takes its default size; the other side panes keep theirs.
    if (panel && !keep.some((k) => k.g === panel.group)) {
      this.restore(keep);
      if ('initialWidth' in size) panel.group.api.setSize({ width: size.initialWidth });
      if ('initialHeight' in size) panel.group.api.setSize({ height: size.initialHeight });
    }
    return panel;
  }

  // ---- layouts ----

  private buildDefault(mode: ShellMode): void {
    const api = this.api!;
    const hidden = new Set(useShell.getState().hidden[mode].map((h) => h.id));
    const closed = new Set(useShell.getState().closed[mode]);
    const defs = getPanels().filter((p) => (p.mode === mode || p.mode === 'both') && opensIn(p, mode) && !hidden.has(p.id) && !closed.has(p.id) && p.id !== DOC_COMPONENT);
    const by = (a: DockArea) => defs.filter((d) => d.area === a);
    // Centre first, then right beside it, bottom under both, left along the full height.
    this.syncDocs();
    for (const d of by('center')) this.addDef(d, 'center');
    const center = this.groupFor('center');
    const place = (area: 'right' | 'bottom' | 'left', first: AddPanelPositionOptions | undefined) => {
      // One group per `group` value, side by side in registration order (run mode's bottom row); panes
      // without one join the first group.
      const list = by(area).filter((x) => !x.outer);
      const firstKey = list.find((x) => x.group)?.group ?? '';
      const sets = new Map<string, PanelDef[]>();
      for (const d of list) { const k = d.group ?? firstKey; sets.set(k, [...(sets.get(k) ?? []), d]); }
      let prev: DockviewGroupPanel | undefined;
      for (const set of sets.values()) {
        let group: DockviewGroupPanel | undefined;
        let shown: IDockviewPanel | undefined;
        const at: AddPanelPositionOptions | undefined = prev ? { referenceGroup: prev, direction: 'right' } : first;
        for (const d of set) {
          const p = this.addDef(d, area, group ? { referenceGroup: group, direction: 'within' } : at);
          if (p && !group) { group = p.group; shown = p; }
          if (p && d.defaultActive) shown = p;
        }
        shown?.api.setActive();
        prev = group ?? prev;
      }
    };
    place('right', center ? { referenceGroup: center, direction: 'right' } : { direction: 'right' });
    place('bottom', { direction: 'below' });
    place('left', { direction: 'left' });
    for (const d of defs.filter((x) => x.outer)) this.addDef(d);
    this.applyDefaultSizes();
    void api;
  }

  /** dockview shares space out again as groups are added, so the default sizes are set once all exist.
   *  Left first: resizing the first view of a row moves its last view, which the later calls put back. */
  private applyDefaultSizes(): void {
    const z = sizes();
    const groups = (this.api?.groups ?? []).filter((g) => g.panels.length);
    const of = (a: DockArea) => groups.filter((g) => this.classify(g) === a);
    for (const g of of('left')) g.api.setSize({ width: z.left });
    for (const g of of('right')) g.api.setSize({ width: hasOuter(g) ? z.outer : z.right });
    const bottom = of('bottom');
    for (const g of bottom) g.api.setSize({ height: z.bottom });
    if (bottom.length > 1) bottom.sort((a, b) => a.element.getBoundingClientRect().left - b.element.getBoundingClientRect().left)[0].api.setSize({ width: z.split });
  }

  load(mode: ShellMode): void {
    const api = this.api;
    if (!api) return;
    this.loading = true;
    try {
      // Never allow run.execution to remain permanently suppressed in closed.run (self-heals stale layouts).
      if (mode === 'run') {
        const st = useShell.getState();
        if (st.closed.run.includes('run.execution')) {
          const nextClosed = { ...st.closed, run: st.closed.run.filter((id) => id !== 'run.execution') };
          useShell.setState({ closed: nextClosed });
          saveSetting('closed', nextClosed);
        }
      }
      api.clear();
      const saved = (setting<Layouts>('layouts') ?? {})[mode];
      const cleaned = saved ? sanitizeLayout(saved) : null;
      let ok = false;
      if (cleaned) {
        try { api.fromJSON(cleaned); ok = true; } catch { api.clear(); }
      }
      if (!ok) this.buildDefault(mode);
      else this.reconcile(mode);
      this.syncDocs();
      this.applyLock();
      this.updateHeaders();
      const sel = useDocs.getState().selection.docId;
      if (sel) api.getPanel(docPanelId(sel))?.api.setActive();
    } finally {
      this.loading = false;
    }
  }

  /** After restoring a saved layout: drop panes that no longer exist, add new lanes' default panes. */
  private reconcile(mode: ShellMode): void {
    const api = this.api!;
    for (const p of [...api.panels]) {
      if (isDocPanel(p.id) || p.id === WELCOME) continue;
      if (!getPanel(p.id)) api.removePanel(p);
    }
    const st = useShell.getState();
    const skip = new Set([...st.hidden[mode].map((h) => h.id), ...st.closed[mode], ...api.panels.map((p) => p.id)]);
    for (const d of getPanels())
      if ((d.mode === mode || d.mode === 'both') && opensIn(d, mode) && !skip.has(d.id) && d.id !== DOC_COMPONENT) this.addDef(d);
  }

  private scheduleSave(): void {
    if (this.loading || this.syncing) return;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flushSave(), 250);
  }

  flushSave(): void {
    if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = undefined; }
    if (!this.api || this.loading || this.syncing) return;
    const mode = useShell.getState().mode;
    const cleaned = sanitizeLayout(this.api.toJSON());
    if (!cleaned) return;
    saveSetting('layouts', { ...(setting<Layouts>('layouts') ?? {}), [mode]: cleaned });
  }

  setMode(mode: ShellMode): void {
    const st = useShell.getState();
    if (st.mode === mode) return;
    this.flushSave();
    useShell.setState({ mode, flyout: null });
    this.load(mode);
  }

  /** Reset UI Configuration: default layouts, toolbar and menus, nothing hidden or closed. */
  reset(): void {
    saveSetting('layouts', {});
    saveSetting('hidden', defaultHidden());
    saveSetting('closed', { edit: [], run: [] });
    useShell.setState({ hidden: defaultHidden(), closed: { edit: [], run: [] }, flyout: null });
    this.load(useShell.getState().mode);
    this.flushSave();
  }

  // ---- documents ----

  syncDocs(): void {
    const api = this.api;
    if (!api || this.syncing) return;
    this.syncing = true;
    try {
      const { order, infos, docs } = useDocs.getState();
      const openIds = order.filter((id) => Boolean(docs[id]));
      const open = new Set(openIds);
      const seen = new Set<IDockviewPanel>();
      const docPanels: IDockviewPanel[] = [];
      for (const p of [...api.panels, ...api.groups.flatMap((g) => g.panels)]) {
        if (!isDocPanel(p.id) || seen.has(p)) continue;
        seen.add(p);
        docPanels.push(p);
      }
      // Keep a centre group alive: add the welcome tab before removing the last document tab.
      if (openIds.length === 0 && !api.getPanel(WELCOME)) {
        const ref = docPanels[0]?.group ?? this.groupFor('center');
        api.addPanel({ id: WELCOME, component: WELCOME, title: 'Start', ...(ref ? { position: { referenceGroup: ref, direction: 'within' } } : this.positionFor('center') ? { position: this.positionFor('center')! } : {}) });
      }
      for (const p of docPanels) {
        if (!open.has(p.id.slice(DOC.length))) {
          try { api.removePanel(p); } catch { try { p.api.close(); } catch { /* ignore */ } }
        }
      }
      for (const docId of openIds) {
        const info = infos[docId];
        const title = info ? `${info.name}${info.dirty ? ' *' : ''}` : docId;
        const existing = api.getPanel(docPanelId(docId));
        if (existing) { if (existing.title !== title) existing.api.setTitle(title); continue; }
        const pos = this.positionFor('center');
        api.addPanel({ id: docPanelId(docId), component: DOC_COMPONENT, title, params: { docId }, ...(pos ? { position: pos } : {}) });
      }
      if (openIds.length > 0) { const w = api.getPanel(WELCOME); if (w) api.removePanel(w); }
    } finally {
      this.syncing = false;
    }
    this.scheduleSave();
  }

  async requestClose(panelId: string): Promise<void> {
    if (isDocPanel(panelId)) {
      const docId = panelId.slice(DOC.length);
      if (useDocs.getState().docs[docId]) {
        const ok = await closeDocument(docId);
        if (!ok) return;
      }
      const api = this.api;
      if (api) {
        const leftovers = [...api.panels, ...api.groups.flatMap((g) => g.panels)].filter((p) => p.id === panelId);
        for (const p of new Set(leftovers)) {
          try { api.removePanel(p); } catch { try { p.api.close(); } catch { /* ignore */ } }
        }
      }
      this.syncDocs();
      return;
    }
    if (panelId === WELCOME) return;
    this.closePane(panelId);
  }

  // ---- panes ----

  /** Shows a registered pane: re-docks it, or adds it to its area. */
  openPanel(id: string): void {
    const api = this.api;
    const def = getPanel(id);
    if (!api || !def) { notify('That pane is not available in this build.'); return; }
    const st = useShell.getState();
    // Explicitly opening a hidden pane (e.g. View > Step Settings) docks it back so it stays visible.
    if (st.hidden[st.mode].some((h) => h.id === id)) { this.pin(id); return; }
    const existing = api.getPanel(id);
    if (existing) { existing.api.setActive(); return; }
    if (st.closed[st.mode].includes(id)) this.setClosed(id, false);
    this.addDef(def)?.api.setActive();
  }

  closePane(id: string): void {
    const api = this.api;
    if (useShell.getState().lock.panes) { notify('Panes are locked.'); return; }
    const st = useShell.getState();
    if (st.flyout === id) useShell.setState({ flyout: null });
    if (st.hidden[st.mode].some((h) => h.id === id)) this.setHidden(st.hidden[st.mode].filter((h) => h.id !== id));
    const p = api?.getPanel(id);
    if (p) api!.removePanel(p);
    // Closing the Execution window returns to Edit mode instead of permanently hiding run.execution.
    if (id === 'run.execution') {
      if (st.mode === 'run') this.setMode('edit');
      return;
    }
    this.setClosed(id, true);
  }

  /** Auto Hide: the pane leaves the dock and becomes a side tab on the edge it was docked to. */
  unpin(id: string): void {
    const api = this.api;
    const p = api?.getPanel(id);
    if (!api || !p) return;
    if (useShell.getState().lock.panes) { notify('Panes are locked.'); return; }
    const area = this.classify(p.group);
    const side: Side = area === 'left' || area === 'right' || area === 'bottom' ? area : 'right';
    api.removePanel(p);
    const st = useShell.getState();
    this.setHidden([...st.hidden[st.mode].filter((h) => h.id !== id), { id, side }]);
  }

  /** Docks an auto-hidden pane back on its edge. */
  pin(id: string): void {
    const st = useShell.getState();
    const h = st.hidden[st.mode].find((x) => x.id === id);
    const def = getPanel(id);
    this.setHidden(st.hidden[st.mode].filter((x) => x.id !== id));
    useShell.setState({ flyout: null });
    if (!def || this.api?.getPanel(id)) return;
    this.addDef(def, h?.side ?? def.area)?.api.setActive();
  }

  private setHidden(list: { id: string; side: Side }[]): void {
    const st = useShell.getState();
    const hidden = { ...st.hidden, [st.mode]: list };
    useShell.setState({ hidden });
    saveSetting('hidden', hidden);
  }

  private setClosed(id: string, closed: boolean): void {
    const st = useShell.getState();
    const list = st.closed[st.mode].filter((x) => x !== id);
    const all = { ...st.closed, [st.mode]: closed ? [...list, id] : list };
    useShell.setState({ closed: all });
    saveSetting('closed', all);
  }

  // ---- locks and chrome ----

  applyLock(): void {
    const locked = useShell.getState().lock.panes;
    this.api?.updateOptions({ disableDnd: locked, locked });
    this.el?.classList.toggle('is-locked', locked);
  }

  /** Side groups with one pane hide dockview's tab strip; the pane's own title row is enough. */
  updateHeaders(): void {
    const marked = new Set<string>();
    const d = this.el?.getBoundingClientRect();
    for (const g of this.api?.groups ?? []) {
      // Splitter gaps: a group with a neighbour on its left or above starts GAP_X / GAP_Y further in.
      const v = (g.element.parentElement ?? g.element).getBoundingClientRect();
      g.element.classList.toggle('sq-gap-l', !!d && v.left > d.left + 1);
      g.element.classList.toggle('sq-gap-t', !!d && v.top > d.top + 1);
      const pane = g.activePanel ? PARITY_PANE[g.activePanel.id] : undefined;
      if (pane) g.element.dataset.parityPane = pane;
      else delete g.element.dataset.parityPane;
      const side = !g.panels.some((p) => areaOfPanel(p.id) === 'center');
      const hide = side && g.panels.length <= 1;
      if (g.header.hidden !== hide) g.header.hidden = hide;
      // data-parity names the first group on each edge for the layout parity check (e2e/parity).
      const area = g.panels.length ? this.classify(g) : undefined;
      const name = area ? PARITY[area] : undefined;
      g.element.classList.toggle('sq-group-center', area === 'center');
      if (name && !marked.has(name)) { marked.add(name); g.element.dataset.parity = name; }
      else delete g.element.dataset.parity;
      const tabs = g.element.querySelector(':scope > .dv-tabs-and-actions-container') as HTMLElement | null;
      if (tabs) {
        if (area === 'center' && g.element.dataset.parity) tabs.dataset.parity = 'docTabStrip';
        else delete tabs.dataset.parity;
      }
    }
  }

  /** Window > Cascade: every centre window in one tab group. */
  cascade(): void {
    const api = this.api;
    const target = this.groupFor('center');
    if (!api || !target) return;
    for (const p of api.panels) if (areaOfPanel(p.id) === 'center' && p.group !== target) p.api.moveTo({ group: target, position: 'center' });
  }

  /** Window > Tile: centre windows side by side. */
  tile(): void {
    const api = this.api;
    if (!api) return;
    const centre = api.panels.filter((p) => areaOfPanel(p.id) === 'center');
    for (let i = 1; i < centre.length; i++) centre[i].api.moveTo({ group: centre[i - 1].group, position: 'right' });
  }

  centreWindowCount(): number {
    return this.api?.panels.filter((p) => areaOfPanel(p.id) === 'center' && p.id !== WELCOME).length ?? 0;
  }

  layoutJson(): SerializedDockview | undefined {
    return this.api?.toJSON();
  }
}

export const dock = new Dock();

/** e2e only (SQ_TEST_HOOKS=1): arrange panes the way a user would by dragging, for the layout parity check. */
function installTestHook(d: Dock): void {
  const groupOf = (id: string) => d.api?.getPanel(id)?.group;
  (window as unknown as { __sqDock: unknown }).__sqDock = {
    open: (id: string) => d.openPanel(id),
    close: (id: string) => d.closePane(id),
    unpin: (id: string) => d.unpin(id),
    pin: (id: string) => d.pin(id),
    /** Sets the size of the group showing pane `id` (CSS px, splitter gap included). */
    size: (id: string, s: { width?: number; height?: number }) => {
      const g = groupOf(id);
      if (!g) return false;
      if (s.width !== undefined) g.api.setSize({ width: s.width });
      if (s.height !== undefined) g.api.setSize({ height: s.height });
      return true;
    },
    activate: (id: string) => d.api?.getPanel(id)?.api.setActive(),
  };
}

// ---- document helpers shared with the File and Window commands ----

const lastSeq = new Map<string, string | null>();
useDocs.subscribe((s, prev) => {
  if (s.selection.docId && (s.selection.sequence !== prev.selection.sequence || s.selection.docId !== prev.selection.docId))
    lastSeq.set(s.selection.docId, s.selection.sequence);
});

/** The sequence last shown for a document (its Sequence File window shows it while another file is current). */
export function lastSequenceOf(docId: string): string | null | undefined { return lastSeq.get(docId); }

/** Makes a document current, returning to the sequence last shown for it. */
export function selectDoc(docId: string): void {
  const doc = useDocs.getState().docs[docId];
  const remembered = lastSeq.get(docId);
  const sequence = remembered && doc?.sequences.some((q) => q.name === remembered) ? remembered : doc?.sequences[0]?.name ?? null;
  useDocs.getState().select({ docId, sequence, stepIds: [] });
}

/** Closes a document, asking to save unsaved changes. Returns false when the user cancels. */
export async function closeDocument(docId: string): Promise<boolean> {
  const info = useDocs.getState().infos[docId];
  if (info?.dirty) {
    const answer = await askSave(info.name);
    if (answer === 'cancel') return false;
    if (answer === 'save') {
      const r = await window.sq.doc.save(docId);
      if (!r.ok) { if (r.error) notify(r.error); return false; }
    }
  }
  const r = await window.sq.doc.close(docId, true);
  if (!r.ok && r.error) { notify(r.error); return false; }
  return true;
}
