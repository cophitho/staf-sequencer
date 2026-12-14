// Login dialog for the Sequence Editor (File > Login/Logout). Main runs the LoginLogout front-end callback.
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useUsers } from './store';
import './users.css';

export function LoginDialog({ onClose }: { onClose: () => void }) {
  const names = useUsers((s) => s.state?.loginNames ?? []);
  const [name, setName] = useState(names[0] ?? 'administrator');
  const [pw, setPw] = useState('');
  const [error, setError] = useState('');
  const submit = async () => {
    const r = await window.sq.users.login(name, pw);
    if (r.ok) onClose(); else setError(r.error ?? 'Login failed.');
  };
  return (
    <div className="sq-scrim">
      <form className="sq-dlg" role="dialog" aria-label="Login" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <h3>Login</h3>
        <label>User name <input list="sq-login-names" value={name} onChange={(e) => setName(e.target.value)} autoFocus /></label>
        <datalist id="sq-login-names">{names.map((n) => <option key={n} value={n} />)}</datalist>
        <label>Password <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} /></label>
        {error && <div className="um-error" role="alert">{error}</div>}
        <div className="actions"><button type="button" onClick={onClose}>Cancel</button><button type="submit">Login</button></div>
      </form>
    </div>
  );
}

/** Opens the dialog over whatever is on screen. */
export function openLoginDialog(): void {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  root.render(<LoginDialog onClose={() => { root.unmount(); host.remove(); }} />);
}
