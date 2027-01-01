// In-app Getting Started & Introduction dialog (Help > Getting Started / Guide to Documentation).
import { useState } from 'react';
import { invoke } from '../shell/commandState';
import { DialogFrame, openDialog } from './host';
import { Button } from './ui';

type GuideTab = 'start' | 'diff' | 'mcp' | 'shortcuts';

function GettingStartedBody({ close }: { close(): void }) {
  const [tab, setTab] = useState<GuideTab>('start');

  return (
    <DialogFrame
      title="STAF Sequencer — Getting Started Guide"
      subtitle="Quick introduction to editing, visual diff & merge, Expression IntelliSense, and the Live MCP AI bridge."
      icon="help"
      wide
      onCancel={close}
      testId="getting-started-dialog"
    >
      <div className="sqe-inline" style={{ gap: 6, marginBottom: 8, flexWrap: 'wrap' }}>
        <Button small primary={tab === 'start'} onClick={() => setTab('start')}>Quick Start</Button>
        <Button small primary={tab === 'diff'} onClick={() => setTab('diff')}>Diff &amp; Merge</Button>
        <Button small primary={tab === 'mcp'} onClick={() => setTab('mcp')}>Live MCP &amp; +/- Review</Button>
        <Button small primary={tab === 'shortcuts'} onClick={() => setTab('shortcuts')}>Shortcuts</Button>
      </div>

      {tab === 'start' ? (
        <div className="sqe-group-box" style={{ gap: 6, lineHeight: 1.5 }}>
          <strong>Welcome to STAF Sequencer</strong>
          <ul style={{ margin: '4px 0 0 18px', padding: 0 }}>
            <li>Open a sample via <strong>Help &gt; Find Examples...</strong> (e.g. <code>Automotive_CAN_UDS_XCP_Demo.seq</code> or <code>ComLIB_XNET_Peak_Vector_UDS_PDX_Example.seq</code>).</li>
            <li>Select any step to edit it in the compact <strong>Step Settings</strong> pane (`.N Module`, `Py Module`, `C Module`, `LV Module`, `COM Module`).</li>
            <li>In any expression field, type <code>.</code> or press <code>Ctrl+Space</code> for <strong>VS Code-style Expression IntelliSense</strong> covering all variables and 84 expression functions.</li>
            <li>Use <strong>Tools &gt; Create Plug-In...</strong>, <strong>Tools &gt; Feature Calls...</strong>, and <strong>File &gt; New &gt; Framework Project...</strong> to scale across stations.</li>
          </ul>
          <div className="sqe-inline" style={{ gap: 6, marginTop: 6 }}>
            <Button small onClick={() => { close(); invoke('help.findExamples'); }}>Browse Examples...</Button>
            <Button small onClick={() => { close(); invoke('tools.mcpServer'); }}>Open MCP Server...</Button>
          </div>
        </div>
      ) : null}

      {tab === 'diff' ? (
        <div className="sqe-group-box" style={{ gap: 6, lineHeight: 1.5 }}>
          <strong>Visual Sequence Diff &amp; Interactive 2-Way Merge</strong>
          <ul style={{ margin: '4px 0 0 18px', padding: 0 }}>
            <li>Click <strong>± Compare...</strong> in the Steps toolbar (or <strong>Edit &gt; Diff Sequence File Against...</strong>).</li>
            <li>Pick any two open sequence tabs from the top bar and click <strong>Compare Open</strong> to inspect differences in <strong>Sequences, Steps, Locals, Parameters, FileGlobals, and Types</strong>.</li>
            <li>Filter by <code>+ Added</code>, <code>− Removed</code>, <code>~ Changed</code>, <code>↕ Moved</code>, or search text.</li>
            <li>Click <strong>← Copy to A</strong> or <strong>Copy to B →</strong> on any card/row (or <strong>Copy All</strong>) to merge live inside the editor with full <strong>Undo/Redo</strong>.</li>
          </ul>
        </div>
      ) : null}

      {tab === 'mcp' ? (
        <div className="sqe-group-box" style={{ gap: 6, lineHeight: 1.5 }}>
          <strong>Live MCP Server &amp; Inline + / − / ~ Review</strong>
          <ul style={{ margin: '4px 0 0 18px', padding: 0 }}>
            <li>Click <strong>MCP OFF</strong> in the bottom-right status bar (or <strong>Tools &gt; MCP Server (AI Agent Bridge)...</strong>) and click <strong>Start MCP Server</strong>.</li>
            <li>Copy the ready-made config snippet for <strong>Antigravity / Cursor</strong>, <strong>GitHub Copilot (<code>.vscode/mcp.json</code>)</strong>, or <strong>Claude Code CLI</strong>.</li>
            <li>Every agent edit appears directly in the Steps Grid as a green <code>+</code> (added), amber <code>~</code> (modified with delta), or red <code>−</code> (ghost deleted) row.</li>
            <li>Click inline <strong>✓</strong> (Accept) / <strong>✕</strong> (Reject/Restore) per step, or use the top bar <strong>Accept All</strong> / <strong>Reject All</strong>.</li>
          </ul>
        </div>
      ) : null}

      {tab === 'shortcuts' ? (
        <div className="sqe-group-box" style={{ gap: 4 }}>
          <strong>Essential Keyboard Shortcuts</strong>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '4px 16px', marginTop: 4 }}>
            <span>Expression IntelliSense</span><code>Ctrl+Space / type .</code>
            <span>Quick Drop</span><code>Ctrl+K / Cmd+K</code>
            <span>Open Sequence File</span><code>Ctrl+O / Cmd+O</code>
            <span>Save File</span><code>Ctrl+S / Cmd+S</code>
            <span>Undo / Redo</span><code>Ctrl+Z / Ctrl+Y</code>
            <span>Rename Step</span><code>F2</code>
          </div>
        </div>
      ) : null}

      <div className="sqe-muted" style={{ fontSize: 'var(--fs-small)', marginTop: 8 }}>
        Full documentation: <code>docs/getting-started.md</code> (also on GitHub under <code>cophitho/staf-sequencer</code>).
      </div>
    </DialogFrame>
  );
}

export function openGettingStartedDialog(): Promise<void> {
  return openDialog<void>((api) => <GettingStartedBody close={api.close} />);
}
