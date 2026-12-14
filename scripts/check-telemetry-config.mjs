// Fork hardening build guard: fail the build if a PostHog key is baked into the agent config,
// unless telemetry was explicitly opted into with SQ_ALLOW_TELEMETRY=1. An upstream production
// build injecting its key must not silently turn this fork into a telemetry-sending app.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function checkTelemetryConfig(config, env = process.env) {
  const key = typeof config?.posthogKey === 'string' ? config.posthogKey.trim() : '';
  if (key && env.SQ_ALLOW_TELEMETRY !== '1') {
    throw new Error(
      'posthogKey is set in build/agent-config.json but telemetry is not opted in. ' +
      'Remove the key, or build with SQ_ALLOW_TELEMETRY=1 if you really want usage analytics sent to PostHog.',
    );
  }
  return true;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const file = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'build', 'agent-config.json');
  checkTelemetryConfig(JSON.parse(fs.readFileSync(file, 'utf8')));
  console.log('telemetry config check: PASS (no PostHog key, or SQ_ALLOW_TELEMETRY=1)');
}
