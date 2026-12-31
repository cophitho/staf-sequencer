// In-app GitHub Update Center (connected directly to cophitho/staf-sequencer releases).
// Preserves safe-station opt-in policy: nothing downloads or installs without an explicit user click.
import { useEffect, useState } from 'react';
import type { UpdateStatus } from '../../shared/ipc/api';
import { DialogFrame, openDialog } from './host';
import { Button } from './ui';

function UpdateCenterBody({ close }: { close(): void }) {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    const api = window.sq?.app;
    if (!api) return;
    void api.updateStatus?.().then((s) => {
      if (alive) setStatus(s);
    });
    const off = api.onUpdateStatus?.((s) => {
      if (alive) setStatus(s);
    });
    // Trigger a live GitHub check on open without popping a native OS message box.
    void api.checkForUpdates(false);
    return () => {
      alive = false;
      off?.();
    };
  }, []);

  const checkNow = async () => {
    setBusy(true);
    try {
      await window.sq?.app?.checkForUpdates(false);
    } finally {
      setBusy(false);
    }
  };

  const downloadNow = async () => {
    setBusy(true);
    try {
      await window.sq?.app?.downloadUpdate?.();
    } finally {
      setBusy(false);
    }
  };

  const installNow = async () => {
    setBusy(true);
    try {
      await window.sq?.app?.installUpdate?.();
    } finally {
      setBusy(false);
    }
  };

  const stateLabel = (() => {
    switch (status?.state) {
      case 'checking': return 'Checking GitHub Releases...';
      case 'available': return `Update available: v${status.latestVersion}`;
      case 'downloading': return `Downloading v${status.latestVersion ?? ''} (${status.progressPercent ?? 0}%)...`;
      case 'downloaded': return `Ready to install v${status.latestVersion ?? ''}`;
      case 'current': return 'You are on the latest release';
      case 'unsupported': return 'Updates install in packaged builds only';
      case 'error': return 'Could not reach GitHub Releases';
      default: return 'Ready to check for updates';
    }
  })();

  const pct = Math.max(0, Math.min(100, status?.progressPercent ?? 0));

  return (
    <DialogFrame
      title="STAF Sequencer — GitHub Update Center"
      subtitle="Connected directly to cophitho/staf-sequencer (opt-in only: nothing downloads without your click)"
      icon="help"
      wide
      onCancel={close}
      testId="update-center-dialog"
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div
          className="sqe-group-box"
          style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div className="sqe-inline" style={{ gap: 8 }}>
              <strong>{stateLabel}</strong>
              {status?.latestVersion && status.state === 'available' ? (
                <span className="sq-kind-badge is-ep" style={{ marginLeft: 0 }}>New</span>
              ) : null}
            </div>
            <div className="sqe-muted">
              Installed version: <code>v{status?.currentVersion ?? '...'}</code>
              {status?.latestVersion ? <> · Latest on GitHub: <code>v{status.latestVersion}</code></> : null}
              {status?.publishedAt ? <> · Published {new Date(status.publishedAt).toLocaleDateString()}</> : null}
            </div>
          </div>

          <div className="sqe-inline" style={{ gap: 6 }}>
            <Button disabled={busy || status?.state === 'checking' || status?.state === 'downloading'} onClick={() => void checkNow()}>
              Check Now
            </Button>
            {status?.state === 'available' && status.canSelfUpdate ? (
              <Button primary disabled={busy} onClick={() => void downloadNow()}>
                Download Update
              </Button>
            ) : null}
            {status?.state === 'available' && !status.canSelfUpdate ? (
              <Button primary onClick={() => void window.sq?.app?.openReleasesPage?.()}>
                Download from GitHub
              </Button>
            ) : null}
            {status?.state === 'downloaded' ? (
              <Button primary disabled={busy} onClick={() => void installNow()}>
                Install &amp; Restart
              </Button>
            ) : null}
          </div>
        </div>

        {status?.state === 'downloading' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div
              style={{
                width: '100%',
                height: 8,
                background: 'var(--pane-bg)',
                border: '1px solid var(--border)',
                borderRadius: 4,
                overflow: 'hidden',
              }}
            >
              <div style={{ width: `${pct}%`, height: '100%', background: 'var(--accent)', transition: 'width 150ms ease' }} />
            </div>
            <div className="sqe-muted" style={{ fontSize: 'var(--fs-small)' }}>{pct}% downloaded</div>
          </div>
        ) : null}

        {status?.error ? (
          <div className="sqe-banner is-error" role="alert">{status.error}</div>
        ) : null}

        <div className="sqe-group-box" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong>{status?.releaseName || 'Latest Release Notes'}</strong>
            <Button small onClick={() => void window.sq?.app?.openReleasesPage?.()}>
              Open GitHub Releases
            </Button>
          </div>
          <pre
            style={{
              margin: 0,
              maxHeight: 260,
              overflow: 'auto',
              whiteSpace: 'pre-wrap',
              fontFamily: 'var(--font-mono)',
              fontSize: 'var(--fs-small)',
              lineHeight: 1.45,
              padding: 8,
              borderRadius: 4,
              background: 'var(--pane-bg)',
              border: '1px solid var(--border)',
              color: 'var(--fg)',
            }}
          >
            {status?.releaseNotes || (status?.state === 'checking' ? 'Loading release notes...' : 'No release notes available yet.')}
          </pre>
        </div>
      </div>
    </DialogFrame>
  );
}

export function openUpdateCenter(): Promise<void> {
  return openDialog<void>((api) => <UpdateCenterBody close={api.close} />);
}
