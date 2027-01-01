// Live MCP Server Bridge dialog: lets Antigravity, GitHub Copilot, Cursor, or Claude connect
// directly to this running STAF Sequencer instance on 127.0.0.1 over Streamable HTTP MCP.
// All edits appear inline in the Steps Grid with VS Code-style + / - / ~ Accept/Reject controls.
import { useEffect, useState } from 'react';
import { useMcpStore } from '../steps/mcpStore';
import { notify } from '../shell/store';
import { DialogFrame, openDialog } from './host';
import { Button, Check, Field } from './ui';

type ClientTab = 'antigravity' | 'vscode' | 'claude';

function McpServerBody({ close }: { close(): void }) {
  const status = useMcpStore((s) => s.status);
  const [port, setPort] = useState(String(status?.port || 50490));
  const [allowRun, setAllowRun] = useState(Boolean(status?.allowRun));
  const [token, setToken] = useState('');
  const [tab, setTab] = useState<ClientTab>('antigravity');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void window.sq?.mcp?.status?.().then((s) => {
      useMcpStore.setState({ status: s });
      setPort(String(s.port));
      setAllowRun(s.allowRun);
    });
  }, []);

  const url = status?.running ? status.url : `http://127.0.0.1:${Number(port) || 50490}/mcp`;

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await window.sq.mcp.start({
        port: Number(port) || 50490,
        allowRun,
        token: token.trim() || undefined,
      });
      useMcpStore.setState({ status: res.status });
      if (!res.ok) setError(res.error ?? 'Could not start MCP server.');
      else notify(`STAF MCP Server listening on ${res.status.url}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    setBusy(true);
    setError(null);
    try {
      const s = await window.sq.mcp.stop();
      useMcpStore.setState({ status: s });
      notify('STAF MCP Server stopped.');
    } finally {
      setBusy(false);
    }
  };

  const headersObj = token.trim() ? { Authorization: `Bearer ${token.trim()}` } : undefined;
  const snippet = (() => {
    if (tab === 'vscode') {
      return JSON.stringify({
        servers: {
          'staf-sequencer': {
            type: 'http',
            url,
            ...(headersObj ? { headers: headersObj } : {}),
          },
        },
      }, null, 2);
    }
    if (tab === 'claude') {
      const hdr = token.trim() ? ` --header "Authorization: Bearer ${token.trim()}"` : '';
      return `claude mcp add --transport http staf-sequencer ${url}${hdr}`;
    }
    return JSON.stringify({
      mcpServers: {
        'staf-sequencer': {
          url,
          ...(headersObj ? { headers: headersObj } : {}),
        },
      },
    }, null, 2);
  })();

  const copySnippet = () => {
    void window.sq.editor.copyText(snippet).then(() => notify('MCP config copied to clipboard.'));
  };

  return (
    <DialogFrame
      title="STAF Sequencer — Live MCP Server"
      subtitle="Connect Antigravity, GitHub Copilot, Cursor, or Claude directly to open sequences with per-change + / - / ~ Accept/Reject review."
      icon="paneAgent"
      wide
      onCancel={close}
      testId="mcp-server-dialog"
    >
      {error ? <div className="sqe-banner is-error" role="alert">{error}</div> : null}

      <div className="sqe-group-box" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          <div className="sqe-inline" style={{ gap: 8 }}>
            <strong style={{ color: status?.running ? 'var(--ok)' : 'var(--muted)' }}>
              {status?.running ? `RUNNING · ${status.url}` : 'STOPPED'}
            </strong>
            {status?.pendingCount ? (
              <span className="sqe-badge is-warn">{status.pendingCount} pending review</span>
            ) : null}
          </div>
          <span className="sqe-muted" style={{ fontSize: 'var(--fs-small)' }}>
            Bound strictly to <code>127.0.0.1</code> (local machine only). Every agent edit shows inline ✓ / ✕ controls in the Steps Grid.
          </span>
        </div>
        <div className="sqe-inline" style={{ gap: 6 }}>
          {status?.running ? (
            <Button disabled={busy} onClick={() => void stop()}>Stop Server</Button>
          ) : (
            <Button primary disabled={busy} onClick={() => void start()}>Start MCP Server</Button>
          )}
        </div>
      </div>

      <Field label="Local Port">
        <input className="sqe-input is-num" value={port} disabled={status?.running} onChange={(e) => setPort(e.target.value)} />
      </Field>
      <Field label="Bearer Token (Optional)">
        <input
          className="sqe-input is-mono"
          value={token}
          disabled={status?.running}
          placeholder="Leave blank for open localhost access, or set a secret token"
          onChange={(e) => setToken(e.target.value)}
        />
      </Field>
      <div className="sqe-group-box">
        <Check
          label="Allow Sequence Execution (staf_run_sequence tool)"
          checked={allowRun}
          disabled={status?.running}
          onChange={setAllowRun}
        />
      </div>

      <div className="sqe-group-box" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div className="sqe-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
          <div className="sqe-inline" style={{ gap: 4 }}>
            <Button small primary={tab === 'antigravity'} onClick={() => setTab('antigravity')}>Antigravity / Cursor</Button>
            <Button small primary={tab === 'vscode'} onClick={() => setTab('vscode')}>GitHub Copilot (.vscode/mcp.json)</Button>
            <Button small primary={tab === 'claude'} onClick={() => setTab('claude')}>Claude Code CLI</Button>
          </div>
          <Button small onClick={copySnippet}>Copy Config</Button>
        </div>
        <pre
          style={{
            margin: 0,
            padding: 8,
            borderRadius: 3,
            background: 'var(--input-bg)',
            border: '1px solid var(--border)',
            color: 'var(--fg)',
            fontFamily: 'var(--font-mono)',
            fontSize: 'var(--fs-small)',
            overflowX: 'auto',
          }}
        >
          {snippet}
        </pre>
      </div>

      <div className="sqe-group-box" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <strong style={{ fontSize: 'var(--fs-small)' }}>Recent MCP Tool Calls ({status?.recentCalls.length ?? 0})</strong>
        {status?.recentCalls.length ? (
          <div style={{ maxHeight: 160, overflowY: 'auto', border: '1px solid var(--border)', background: 'var(--grid-bg)' }}>
            {status.recentCalls.map((c) => (
              <div
                key={c.id}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '160px 1fr auto',
                  gap: 8,
                  padding: '3px 8px',
                  borderBottom: '1px solid var(--grid-line)',
                  fontSize: 'var(--fs-small)',
                  alignItems: 'center',
                }}
              >
                <code style={{ color: c.ok ? 'var(--accent)' : 'var(--bad)' }}>{c.tool}</code>
                <span className="sqe-muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.summary}</span>
                <span className="sqe-muted">{new Date(c.timestamp).toLocaleTimeString()}</span>
              </div>
            ))}
          </div>
        ) : (
          <span className="sqe-muted" style={{ fontSize: 'var(--fs-small)' }}>No tool calls received yet.</span>
        )}
      </div>
    </DialogFrame>
  );
}

export function openMcpServerDialog(): Promise<void> {
  return openDialog<void>((api) => <McpServerBody close={api.close} />);
}
