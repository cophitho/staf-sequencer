import { ICONS } from '../../uikit/base';

/** Our icon set (uikit/base.ts ICONS) as React SVG. */
export function Icon({ name, className }: { name: string; className?: string }) {
  return <svg viewBox="0 0 16 16" aria-hidden="true" className={`ic ${className ?? ''}`}><path d={ICONS[name] ?? ICONS.lines} /></svg>;
}
