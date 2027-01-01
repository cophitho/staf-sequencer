// Tests for Dockview serialized layout sanitization (self-healing ghost doc:* tabs).
import { describe, expect, it } from 'vitest';
import type { SerializedDockview } from 'dockview';
import { sanitizeLayout } from './dock';

describe('sanitizeLayout', () => {
  it('prunes orphaned doc:* leaves missing from panels while keeping valid panes and activeGroup', () => {
    const corrupted = {
      grid: {
        width: 1562,
        height: 863,
        orientation: 'HORIZONTAL',
        root: {
          type: 'branch',
          size: 863,
          data: [
            {
              type: 'leaf',
              size: 238,
              data: { id: '4', views: ['insertionPalette'], activeView: 'insertionPalette', hideHeader: true },
            },
            {
              type: 'branch',
              size: 1324,
              data: [
                {
                  type: 'branch',
                  size: 449,
                  data: [
                    { type: 'leaf', size: 331, data: { id: '7', views: ['doc:sf2'], activeView: 'doc:sf2' } },
                    { type: 'leaf', size: 331, data: { id: '5', views: ['sequences'], activeView: 'sequences', hideHeader: true } },
                    { type: 'leaf', size: 331, data: { id: '1', views: ['doc:sf1'], activeView: 'doc:sf1' } },
                    { type: 'leaf', size: 331, data: { id: '2', views: ['editor.variables'], activeView: 'editor.variables', hideHeader: true } },
                  ],
                },
                {
                  type: 'leaf',
                  size: 414,
                  data: { id: '3', views: ['editor.stepSettings', 'run.output'], activeView: 'editor.stepSettings' },
                },
              ],
            },
          ],
        },
      },
      panels: {
        insertionPalette: { id: 'insertionPalette', contentComponent: 'insertionPalette', title: 'Insertion Palette' },
        sequences: { id: 'sequences', contentComponent: 'sequences', title: 'Sequences' },
        'editor.variables': { id: 'editor.variables', contentComponent: 'editor.variables', title: 'Variables' },
        'editor.stepSettings': { id: 'editor.stepSettings', contentComponent: 'editor.stepSettings', title: 'Step Settings' },
        'run.output': { id: 'run.output', contentComponent: 'run.output', title: 'Output' },
        'doc:sf2': { id: 'doc:sf2', contentComponent: 'sequenceFile', params: { docId: 'sf2' }, title: 'SequenceFile2.seq *' },
      },
      activeGroup: '1',
    } as unknown as SerializedDockview;

    const clean = sanitizeLayout(corrupted);
    expect(clean).not.toBeNull();
    const json = JSON.stringify(clean);
    expect(json).not.toContain('doc:sf1');
    expect(json).toContain('doc:sf2');
    expect(json).toContain('insertionPalette');
    expect(json).toContain('sequences');
    expect(json).toContain('editor.variables');
    expect(json).toContain('editor.stepSettings');
    expect(clean!.activeGroup).not.toBe('1');
  });

  it('returns null when every leaf is orphaned', () => {
    const empty = {
      grid: {
        width: 800,
        height: 600,
        orientation: 'HORIZONTAL',
        root: { type: 'leaf', size: 600, data: { id: '1', views: ['doc:sf1'], activeView: 'doc:sf1' } },
      },
      panels: {},
      activeGroup: '1',
    } as unknown as SerializedDockview;
    expect(sanitizeLayout(empty)).toBeNull();
  });
});
