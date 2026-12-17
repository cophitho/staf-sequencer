// Redesigned Station Login dialog using the unified modal host.
import { useState, type KeyboardEvent } from 'react';
import { Icon } from '../shell/icons';
import { Dialog, showModal } from '../shell/overlays';
import { useShell } from '../shell/store';
import { useUsers } from './store';
import './users.css';

export function LoginDialog({ onClose }: { onClose: () => void }) {
  const state = useUsers((s) => s.state);
  const file = useUsers((s) => s.file);
  const env = useShell((s) => s.environment);
  const names = state?.loginNames ?? [];
  const current = state?.user ?? null;
  const [name, setName] = useState(() => names.find((n) => n !== current?.loginName) ?? names[0] ?? 'administrator');
  const [pw, setPw] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [caps, setCaps] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const currentGroups = current && file
    ? file.users.find((u) => u.loginName === current.loginName)?.groups ?? []
    : [];

  const submit = async () => {
    const loginName = name.trim();
    if (!loginName) { setError('Enter a user name.'); return; }
    setBusy(true);
    setError('');
    try {
      const r = await window.sq.users.login(loginName, pw);
      if (r.ok) onClose();
      else setError(r.error ?? 'Invalid user name or password.');
    } finally {
      setBusy(false);
    }
  };

  const logout = async () => {
    setBusy(true);
    try {
      await window.sq.users.logout();
      setError('');
    } finally {
      setBusy(false);
    }
  };

  const checkCaps = (e: KeyboardEvent<HTMLInputElement>) => {
    if (typeof e.getModifierState === 'function') setCaps(e.getModifierState('CapsLock'));
  };

  return (
    <Dialog
      title="Station Login"
      subtitle={`Environment: ${env || '<Global>'}`}
      icon="login"
      onCancel={onClose}
      testId="sq-login-dialog"
      buttons={
        <>
          <button type="button" className="sq-btn is-primary" disabled={busy || !name.trim()} onClick={() => void submit()} data-testid="sq-login-submit">
            {busy ? 'Signing In...' : current ? 'Switch User' : 'Sign In'}
          </button>
          <button type="button" className="sq-btn" onClick={onClose} data-testid="sq-login-cancel">Cancel</button>
        </>
      }
    >
      {current ? (
        <div className="sq-login-session">
          <div className="sq-login-session-info">
            <span className="sq-login-session-name">
              <Icon name="userManager" size={14} />
              <span>{current.fullName ? `${current.fullName} (${current.loginName})` : current.loginName}</span>
              <span className="sq-badge-pill">Signed In</span>
            </span>
            <span className="sq-login-session-meta">
              {currentGroups.length ? `Groups: ${currentGroups.join(', ')}` : 'Active station operator'}
            </span>
          </div>
          <button type="button" className="sq-btn is-small" disabled={busy} onClick={() => void logout()} data-testid="sq-login-logout">
            Logout
          </button>
        </div>
      ) : null}

      <form
        className="sq-login-fields"
        onSubmit={(e) => { e.preventDefault(); void submit(); }}
      >
        <label className="sq-login-field">
          <span className="sq-login-label">User Name</span>
          <input
            className="sq-input"
            list="sq-login-names"
            value={name}
            onChange={(e) => { setName(e.target.value); setError(''); }}
            autoFocus
            data-testid="sq-login-user"
          />
          <datalist id="sq-login-names">
            {names.map((n) => <option key={n} value={n} />)}
          </datalist>
        </label>

        <label className="sq-login-field">
          <span className="sq-login-label">Password</span>
          <div className="sq-login-pw-wrap">
            <input
              className="sq-input"
              type={showPw ? 'text' : 'password'}
              value={pw}
              onChange={(e) => { setPw(e.target.value); setError(''); }}
              onKeyDown={checkCaps}
              onKeyUp={checkCaps}
              placeholder="Enter password (leave empty if none)"
              data-testid="sq-login-password"
            />
            <button
              type="button"
              className="sq-btn"
              aria-label={showPw ? 'Hide password' : 'Show password'}
              onClick={() => setShowPw((v) => !v)}
            >
              {showPw ? 'Hide' : 'Show'}
            </button>
          </div>
          {caps ? <span className="sq-login-caps">Caps Lock is on</span> : null}
        </label>

        {error ? <div className="sq-login-err" role="alert">{error}</div> : null}
        {!current ? (
          <div className="sq-login-hint">
            Privileges (Operate, Debug, Develop, Configure) follow your station user group.
          </div>
        ) : null}
      </form>
    </Dialog>
  );
}

/** Opens the unified Login dialog over the Sequence Editor. */
export function openLoginDialog(): void {
  void showModal<void>((close) => <LoginDialog onClose={() => close()} />);
}
