// React host for the UI kit's web components: sets properties (not attributes) and listens to their events.
import { createElement, useEffect, useRef } from 'react';

export function Wc({ tag, props, on, className, attrs }: { tag: string; props?: Record<string, unknown>; on?: Record<string, (e: CustomEvent) => void>; className?: string; attrs?: Record<string, string | boolean> }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current as unknown as Record<string, unknown> | null;
    if (!el || !props) return;
    for (const [k, v] of Object.entries(props)) el[k] = v;
  });
  useEffect(() => {
    const el = ref.current;
    if (!el || !on) return;
    const pairs = Object.entries(on).map(([name, fn]) => { const f = (e: Event) => fn(e as CustomEvent); el.addEventListener(name, f); return [name, f] as const; });
    return () => { for (const [name, f] of pairs) el.removeEventListener(name, f); };
  }, [on]);
  const a: Record<string, unknown> = { ref, class: className };
  for (const [k, v] of Object.entries(attrs ?? {})) if (v !== false) a[k] = v === true ? '' : v;
  return createElement(tag, a);
}
