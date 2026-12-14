import { useLayoutEffect, useRef } from 'react';
import { dock } from './dock';

/** Mounts dockview once settings are loaded; the controller in dock.tsx owns everything after that. */
export function DockHost() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (ref.current) dock.mount(ref.current);
    const flush = () => dock.flushSave();
    window.addEventListener('beforeunload', flush);
    return () => { window.removeEventListener('beforeunload', flush); dock.unmount(); };
  }, []);
  return <div className="sq-dock" ref={ref} data-testid="sq-dock" />;
}
