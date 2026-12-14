// Ported from TestFlow ni-addon/host/src/rendering.js (feat/teststand-panel).
/**
 * How the agent window draws when it is embedded in a DPI-unaware host (the add-on inside NI's Sequence Editor):
 * without the GPU, so the page fills the pane at any display scaling. Test Sequencer draws the pane in its own
 * window and does not call this; it is kept so the add-on and Test Sequencer share one tested host core.
 * TESTFLOW_AGENT_GPU=1 keeps the GPU (to reproduce the clipped pane).
 */
export function applyRendering(app: { disableHardwareAcceleration(): void }, env: Record<string, string | undefined> = process.env): 'gpu' | 'software' {
  if (env.TESTFLOW_AGENT_GPU === '1') return 'gpu';
  app.disableHardwareAcceleration();
  return 'software';
}
