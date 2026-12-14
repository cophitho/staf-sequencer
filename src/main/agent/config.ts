// Ported from TestFlow ni-addon/host/src/config.js (feat/teststand-panel).
/**
 * Where Test Sequencer's agent signs in and where its AI calls go. The installer writes config.json beside the app
 * (production: the production Firebase project and the deployed aiGateway). From source, with no config.json, it is
 * STAGING: the TestFlow repo's .env.development Firebase key and the local AI gateway, never production.
 * SQ_AGENT_CONFIG names another config.json (a dev or CI setup). Nothing here is ever logged.
 */
import fs from 'node:fs';
import path from 'node:path';

export const DEV_GATEWAY = 'http://127.0.0.1:5199';

export interface AgentConfig {
  firebaseApiKey: string;
  firebaseProject: string;
  gatewayUrl: string;
  /** PostHog (telemetry.ts): empty means no events at all. */
  posthogKey: string;
  posthogHost: string;
  source: 'config.json' | 'dev';
}

type Env = Record<string, string | undefined>;

const trim = (s: string) => s.replace(/\/+$/, '');

/** Fork hardening: telemetry is opt-in. A PostHog key in config/env is refused unless SQ_ALLOW_TELEMETRY=1. */
export function telemetryAllowed(env: Env = process.env): boolean {
  return env.SQ_ALLOW_TELEMETRY === '1';
}

export function guardPosthogKey(key: string, env: Env = process.env): string {
  if (key.trim() && !telemetryAllowed(env)) {
    throw new Error('Refusing to load agent config: posthogKey is set but telemetry is not opted in. ' +
      'Remove the key, or set SQ_ALLOW_TELEMETRY=1 if you really want usage analytics sent to PostHog.');
  }
  return key;
}

export function loadConfig({
  appDir,
  env = process.env,
  readFile = (p) => fs.readFileSync(p, 'utf8'),
  exists = fs.existsSync,
}: {
  appDir: string;
  env?: Env;
  readFile?: (p: string) => string;
  exists?: (p: string) => boolean;
}): AgentConfig {
  const file = env.SQ_AGENT_CONFIG || path.join(appDir, 'config.json');
  if (exists(file)) {
    const c = JSON.parse(readFile(file)) as Record<string, unknown>;
    for (const k of ['firebaseApiKey', 'firebaseProject', 'gatewayUrl']) {
      if (typeof c[k] !== 'string' || !c[k]) throw new Error(`config.json needs ${k}.`);
    }
    const str = (v: unknown) => (typeof v === 'string' ? v : '');
    return {
      firebaseApiKey: c.firebaseApiKey as string,
      firebaseProject: c.firebaseProject as string,
      gatewayUrl: trim(c.gatewayUrl as string),
      // Fork hardening: a PostHog key here (e.g. injected by an upstream production build) is refused
      // unless SQ_ALLOW_TELEMETRY=1; empty = no events, which is the shipped state.
      posthogKey: guardPosthogKey(str(c.posthogKey) || env.SQ_POSTHOG_KEY || env.NI_POSTHOG_KEY || '', env),
      posthogHost: str(c.posthogHost) || env.SQ_POSTHOG_HOST || env.NI_POSTHOG_HOST || '',
      source: 'config.json',
    };
  }
  const repoEnv = path.join(appDir, '..', '..', '.env.development');
  if (!exists(repoEnv)) {
    // A standalone checkout (the open source repo): the bundled production endpoints, as a packaged app uses.
    const bundled = path.join(appDir, 'build', 'agent-config.json');
    if (exists(bundled)) return loadConfig({ appDir, env: { ...env, SQ_AGENT_CONFIG: bundled }, readFile, exists });
    throw new Error('No config.json and no repo .env.development: the agent does not know where to sign in.');
  }
  const text = readFile(repoEnv);
  const project = (text.match(/^NEXT_PUBLIC_FIREBASE_PROJECT_ID=(\S+)/m) || [])[1];
  const apiKey = (text.match(/^NEXT_PUBLIC_FIREBASE_API_KEY=(\S+)/m) || [])[1];
  if (project !== 'testflow4p0' || !apiKey) throw new Error('From source the agent runs on staging (testflow4p0) only.');
  return {
    firebaseApiKey: apiKey,
    firebaseProject: project,
    gatewayUrl: trim(env.SQ_GATEWAY_URL || env.NI_GATEWAY_URL || DEV_GATEWAY),
    posthogKey: guardPosthogKey(env.SQ_POSTHOG_KEY || env.NI_POSTHOG_KEY || '', env),
    posthogHost: env.SQ_POSTHOG_HOST || env.NI_POSTHOG_HOST || '',
    source: 'dev',
  };
}

/** The agent's own folder under userData: sessions, work, the audit log and the saved sign-in. */
export function agentDataDir(userData: string): string {
  return path.join(userData, 'agent');
}
