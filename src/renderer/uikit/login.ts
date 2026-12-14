// <sq-login>: the login dialog ( Login dialog: Username, Password, Cancel, Login, error text).
import { SqElement, h } from './base';

const CSS = `
:host { position: fixed; inset: 0; display: none; align-items: center; justify-content: center; background: var(--st-scrim); z-index: 100; }
:host([open]) { display: flex; }
form { background: var(--st-dialog-bg); box-shadow: var(--st-shadow); padding: 16px; width: min(360px, 92vw); display: flex; flex-direction: column; gap: 10px; }
h2 { margin: 0; font: 400 19px/24px var(--st-font); }
label { display: flex; flex-direction: column; gap: 4px; font-weight: 600; }
.err { color: var(--st-fail); min-height: 18px; }
.actions { display: flex; justify-content: flex-end; gap: 8px; }
`;

export class SqLogin extends SqElement {
  loginNames: string[] = [];
  defaultUser = 'administrator';
  private _error = '';
  constructor() { super(CSS); }
  get error(): string { return this._error; }
  set error(v: string) { this._error = v; const e = this.root.querySelector('.err'); if (e) e.textContent = v; }
  static get observedAttributes() { return ['open']; }
  attributeChangedCallback(): void { this.render(); const u = this.root.querySelector<HTMLInputElement>('input[name=user]'); if (this.hasAttribute('open')) setTimeout(() => (u?.value ? this.root.querySelector<HTMLInputElement>('input[name=password]') : u)?.focus(), 0); }
  protected render(): void {
    if (!this.isConnected) return;
    const user = h('input', { name: 'user', value: this.defaultUser, list: 'names', autocomplete: 'username', 'aria-label': this.t('USER_NAME', 'User name') });
    const pw = h('input', { name: 'password', type: 'password', autocomplete: 'current-password', 'aria-label': this.t('PASSWORD', 'Password') });
    const form = h('form', { role: 'dialog', 'aria-label': this.t('LOGIN', 'Login'), onsubmit: (e: Event) => { e.preventDefault(); this.emit('sq-login', { loginName: user.value, password: pw.value }); } },
      h('h2', {}, this.t('LOGIN', 'Login')),
      h('label', {}, this.t('USER_NAME', 'User name'), user),
      h('datalist', { id: 'names' }, ...this.loginNames.map((n) => h('option', { value: n }))),
      h('label', {}, this.t('PASSWORD', 'Password'), pw),
      h('div', { class: 'err', role: 'alert' }, this._error),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'outline', onclick: () => this.emit('sq-cancel', {}) }, this.t('CANCEL', 'Cancel')),
        h('button', { type: 'submit', class: 'primary' }, this.t('LOGIN', 'Login'))));
    this.root.replaceChildren(form);
  }
}
