// Ported from TestFlow ni-addon/host/src/auth.js (feat/teststand-panel), via LabFlow's TS port.
/**
 * Test Sequencer's own sign-in to the TestFlow account (same Firebase project and users as TestFlow, a separate session).
 * Email and password through Firebase Auth's REST API; the refresh token is kept encrypted with Electron's
 * safeStorage (DPAPI on Windows, the Keychain on the Mac) in Test Sequencer's agent data folder. ID tokens are refreshed when they have
 * under five minutes left, so every AI turn starts with a token the AI gateway accepts.
 */
export const REFRESH_MARGIN_MS = 5 * 60 * 1000;

const FRIENDLY: Record<string, string> = {
  EMAIL_NOT_FOUND: 'No TestFlow account uses that email.',
  INVALID_PASSWORD: 'That password is not right.',
  INVALID_LOGIN_CREDENTIALS: 'The email or password is not right.',
  USER_DISABLED: 'This TestFlow account is disabled.',
  TOO_MANY_ATTEMPTS_TRY_LATER: 'Too many tries. Wait a few minutes, then try again.',
  INVALID_EMAIL: 'That is not an email address.',
  MISSING_PASSWORD: 'Enter your password.',
  TOKEN_EXPIRED: 'Your session ended. Sign in again.',
  INVALID_REFRESH_TOKEN: 'Your session ended. Sign in again.',
};

export function friendly(code: unknown): string {
  const key = String(code || '').split(':')[0].trim();
  return FRIENDLY[key] || 'Sign-in did not work. Check your connection and try again.';
}

/** What is kept on disk: never the ID token, never the password. */
export interface SavedSession {
  uid: string;
  email: string;
  refreshToken: string;
}

export interface SessionStore {
  load(): SavedSession | null;
  save(data: SavedSession | null): void;
}

export type AuthState = { signedIn: true; email: string; uid: string } | { signedIn: false };

export interface Auth {
  signIn(email: string, password: string): Promise<AuthState>;
  signOut(): AuthState;
  restore(): Promise<AuthState>;
  idToken(): Promise<string>;
  state(): AuthState;
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

interface Session {
  uid: string;
  email: string;
  idToken: string | null;
  refreshToken: string;
  expiresAt: number;
}

class AuthError extends Error {
  code: string | undefined;
  constructor(message: string, code: string | undefined) {
    super(message);
    this.code = code;
  }
}

export function createAuth({
  apiKey,
  fetchImpl = (url, init) => fetch(url, init),
  store,
  now = () => Date.now(),
}: {
  apiKey: string;
  fetchImpl?: FetchLike;
  store: SessionStore;
  now?: () => number;
}): Auth {
  let session: Session | null = null;

  const persist = () => store.save(session ? { uid: session.uid, email: session.email, refreshToken: session.refreshToken } : null);

  async function post(url: string, body: Record<string, unknown>, form = false): Promise<Record<string, any>> {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': form ? 'application/x-www-form-urlencoded' : 'application/json' },
      body: form ? new URLSearchParams(body as Record<string, string>).toString() : JSON.stringify(body),
    });
    const json = ((await res.json().catch(() => ({}))) || {}) as Record<string, any>;
    if (!res.ok) {
      const code: string | undefined = json && json.error && json.error.message;
      throw new AuthError(friendly(code), code);
    }
    return json;
  }

  function state(): AuthState {
    return session ? { signedIn: true, email: session.email, uid: session.uid } : { signedIn: false };
  }

  function signOut(): AuthState {
    session = null;
    persist();
    return state();
  }

  async function signIn(email: string, password: string): Promise<AuthState> {
    const r = await post(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${apiKey}`, {
      email: String(email || '').trim(),
      password: String(password || ''),
      returnSecureToken: true,
    });
    session = { uid: r.localId, email: r.email, idToken: r.idToken, refreshToken: r.refreshToken, expiresAt: now() + Number(r.expiresIn || 3600) * 1000 };
    persist();
    return state();
  }

  async function refresh(): Promise<string> {
    if (!session || !session.refreshToken) throw new Error('Sign in to TestFlow first.');
    let r: Record<string, any>;
    try {
      r = await post(`https://securetoken.googleapis.com/v1/token?key=${apiKey}`, { grant_type: 'refresh_token', refresh_token: session.refreshToken }, true);
    } catch (e) {
      if (/TOKEN_EXPIRED|INVALID_REFRESH_TOKEN|USER_DISABLED|USER_NOT_FOUND/.test(String((e as AuthError).code))) signOut();
      throw e;
    }
    session = {
      ...session,
      uid: r.user_id || session.uid,
      idToken: r.id_token,
      refreshToken: r.refresh_token || session.refreshToken,
      expiresAt: now() + Number(r.expires_in || 3600) * 1000,
    };
    persist();
    return r.id_token as string;
  }

  async function idToken(): Promise<string> {
    if (!session) throw new Error('Sign in to TestFlow first.');
    if (!session.idToken || session.expiresAt - now() < REFRESH_MARGIN_MS) return refresh();
    return session.idToken;
  }

  /** At start: the saved session, its ID token refreshed (signed out when there is none or it has ended). */
  async function restore(): Promise<AuthState> {
    const saved = store.load();
    if (!saved || !saved.refreshToken) return state();
    session = { uid: saved.uid, email: saved.email, refreshToken: saved.refreshToken, idToken: null, expiresAt: 0 };
    try {
      await refresh();
    } catch {
      // offline: keep the session, the next turn refreshes; an ended session was cleared by refresh()
    }
    return state();
  }

  return { signIn, signOut, restore, idToken, state };
}

/** The parts of Electron's safeStorage the store uses. */
export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

/** The parts of node:fs the store uses. */
export interface StoreFs {
  existsSync(file: string): boolean;
  readFileSync(file: string): Buffer;
  writeFileSync(file: string, data: Buffer): void;
  unlinkSync(file: string): void;
}

/** The refresh token on disk, encrypted with safeStorage (DPAPI on Windows, the Keychain on the Mac). Never plain text. */
export function fileStore({ file, fs, safeStorage }: { file: string; fs: StoreFs; safeStorage: SafeStorageLike }): SessionStore {
  return {
    load() {
      try {
        if (!fs.existsSync(file) || !safeStorage.isEncryptionAvailable()) return null;
        return JSON.parse(safeStorage.decryptString(fs.readFileSync(file))) as SavedSession;
      } catch {
        return null;
      }
    },
    save(data) {
      try {
        if (!data) {
          if (fs.existsSync(file)) fs.unlinkSync(file);
          return;
        }
        if (!safeStorage.isEncryptionAvailable()) return; // no plain-text fallback: sign in again next start
        fs.writeFileSync(file, safeStorage.encryptString(JSON.stringify(data)));
      } catch {
        // a session that cannot be saved stays signed in until Test Sequencer quits
      }
    },
  };
}
