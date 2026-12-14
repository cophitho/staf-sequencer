// UI kit base (Task 55): framework-free web components for operator interfaces. Styles go through
// constructable stylesheets (allowed by our CSP, unlike inline <style>), and colours come only from the
// --st-* tokens in uikit/theme/station.css, which inherit into every shadow root.

const sheets = new Map<string, CSSStyleSheet>();
export function sheet(css: string): CSSStyleSheet {
  let s = sheets.get(css);
  if (!s) { s = new CSSStyleSheet(); s.replaceSync(css); sheets.set(css, s); }
  return s;
}

export const BASE_CSS = `
:host { font-family: var(--st-font); font-size: var(--st-fs); color: var(--st-fg); box-sizing: border-box; }
* { box-sizing: border-box; }
button { font: 600 var(--st-fs)/16px var(--st-font); color: var(--st-fg); background: transparent; border: 1px solid transparent; height: var(--st-control-h); min-width: var(--st-control-h); padding: 0 8px; border-radius: 2px; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
button:hover:not(:disabled) { background: var(--st-hover); }
button:disabled { color: var(--st-disabled-fg); cursor: default; }
button.outline { border-color: var(--st-control-border); }
button.primary { background: var(--st-selected); border-color: var(--st-accent); }
input { font: inherit; color: var(--st-fg); background: var(--st-bg); border: 1px solid var(--st-border); height: var(--st-control-h); padding: 0 8px; }
svg { width: var(--st-icon); height: var(--st-icon); flex: none; fill: currentColor; }
::-webkit-scrollbar { width: 7px; height: 7px; }
::-webkit-scrollbar-thumb { background: var(--st-scroll-thumb); border-radius: 3px; }
`;

/** Tiny DOM builder: h('div', { class: 'x', onclick }, children). Text children are escaped by construction. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, unknown> = {}, ...children: (Node | string | null | undefined | false)[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'style' && typeof v === 'object') for (const [p, pv] of Object.entries(v as Record<string, string>)) el.style.setProperty(p, pv);
    else if (k in el && typeof v !== 'string') (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

/** Our own icons (plan D4): simple 16x16 paths drawn for Test Sequencer. Colour comes from CSS. */
export const ICONS: Record<string, string> = {
  play: 'M4 2.5v11l9-5.5z',
  pause: 'M4 2h3v12H4zM9 2h3v12H9z',
  stop: 'M3 3h10v10H3z',
  stepInto: 'M8 1v8.5L5 6.5 4 7.5l4 4 4-4-1-1-3 3V1zM5 13h6v2H5z',
  stepOver: 'M2 9a6 6 0 0 1 11-3.3V3h1.5v5h-5V6.5h2.3A4.5 4.5 0 0 0 3.5 9zM6.5 12.5a1.5 1.5 0 1 0 3 0 1.5 1.5 0 0 0-3 0z',
  stepOut: 'M8 11V2.5L5 5.5 4 4.5l4-4 4 4-1 1-3-3V11zM5 13h6v2H5z',
  resumeAll: 'M2 3v10l6-5zM8 3v10l6-5z',
  breakAll: 'M2 3h2.5v10H2zM6 3h2.5v10H6zM10 3h2.5v10H10z',
  terminateAll: 'M1 4h6v6H1zM9 6h6v6H9z',
  error: 'M8 1l7 13H1zM7.2 6h1.6v4H7.2zM7.2 11h1.6v1.6H7.2z',
  report: 'M3 1h7l3 3v11H3zM5 6h6v1H5zm0 2h6v1H5zm0 2h4v1H5z',
  close: 'M3.5 2.4L8 6.9l4.5-4.5 1.1 1.1L9.1 8l4.5 4.5-1.1 1.1L8 9.1l-4.5 4.5-1.1-1.1L6.9 8 2.4 3.5z',
  folder: 'M1 3h5l1.5 1.5H15V13H1z',
  closeFile: 'M3 1h7l3 3v6h-1.5V5H9V2.5H4.5v11H9V15H3zM10.5 11l1.75 1.75L14 11l.7.7-1.75 1.75L14.7 15.2l-.7.7-1.75-1.75-1.75 1.75-.7-.7 1.75-1.75-1.75-1.75z',
  user: 'M8 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm-6 7c0-3 2.7-5 6-5s6 2 6 5z',
  logout: 'M2 2h7v2H4v8h5v2H2zM11 4.5l3.5 3.5-3.5 3.5-1-1L11.8 8.8H6V7.2h5.8L10 5.5z',
  login: 'M7 2h7v12H7v-2h5V4H7zM6 4.5L9.5 8 6 11.5l-1-1 1.8-1.7H1V7.2h5.8L5 5.5z',
  theme: 'M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1zm0 1.5v11a5.5 5.5 0 0 1 0-11z',
  clock: 'M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1zm0 1.5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11zM7.3 4h1.4v3.7l2.6 1.6-.7 1.2-3.3-2z',
  check: 'M6 11.2L2.8 8 1.7 9.1 6 13.4l8.3-8.3-1.1-1.1z',
  cross: 'M3.5 2.4L8 6.9l4.5-4.5 1.1 1.1L9.1 8l4.5 4.5-1.1 1.1L8 9.1l-4.5 4.5-1.1-1.1L6.9 8 2.4 3.5z',
  arrow: 'M2 6.5h7V3l5 5-5 5V9.5H2z',
  chevronDown: 'M3 5.5l5 5 5-5-1-1-4 4-4-4z',
  chevronRight: 'M5.5 3l5 5-5 5-1-1 4-4-4-4z',
  menu: 'M1 3h14v1.6H1zm0 4.2h14v1.6H1zm0 4.2h14V13H1z',
  restart: 'M8 2a6 6 0 1 0 6 6h-1.6A4.4 4.4 0 1 1 8 3.6V6l3.5-3L8 0z',
  spinner: 'M8 1a7 7 0 0 1 7 7h-1.6A5.4 5.4 0 0 0 8 2.6z',
  lines: 'M2 3h12v1.5H2zm0 4h12v1.5H2zm0 4h8v1.5H2z',
};

export function icon(name: keyof typeof ICONS | string, cls = ''): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  if (cls) svg.setAttribute('class', cls);
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', ICONS[name] ?? ICONS.lines);
  svg.appendChild(p);
  return svg;
}

/** Status words to the token that colours them (: pass green, fail red, done violet, paused orange). */
export function statusClass(status: string | undefined): string {
  switch (status) {
    case 'Passed': return 'pass';
    case 'Failed': case 'Error': case 'Terminated': case 'Aborted': return 'fail';
    case 'Done': return 'info';
    case 'Running': case 'Looping': return 'run';
    case 'Paused': return 'warn';
    default: return '';
  }
}

export abstract class SqElement extends HTMLElement {
  protected root: ShadowRoot;
  /** Strings for labels, from ResStr (TSQ_OI); English defaults otherwise. */
  strings: Record<string, string> = {};
  constructor(css: string) {
    super();
    this.root = this.attachShadow({ mode: 'open' });
    this.root.adoptedStyleSheets = [sheet(BASE_CSS), sheet(css)];
  }
  protected t(tag: string, english: string): string { return this.strings[tag] ?? english; }
  connectedCallback(): void { this.render(); }
  protected abstract render(): void;
  protected emit<T>(name: string, detail: T): void { this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true })); }
}
