// Tells the agent which file, sequence, group and steps are on screen (the add-on read this from the Sequence
// Editor over its pipe). Runs for the window's life, whether or not the agent pane is showing.
import { useDocs } from '../store/docs';

let started = false;
export function startViewSync(): void {
  if (started || typeof window === 'undefined' || !window.sq?.agent) return;
  started = true;
  let last = '';
  const push = () => {
    const sel = useDocs.getState().selection;
    const v = { docId: sel.docId, sequence: sel.sequence, group: sel.group, stepIds: sel.stepIds };
    const key = JSON.stringify(v);
    if (key === last) return;
    last = key;
    window.sq.agent.setView(v);
  };
  useDocs.subscribe(push);
  push();
}
