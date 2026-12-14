// Usage: npx tsx examples/operator-interfaces/node-console/main.ts <file.seq> <serial> [serial...]
// Environment: SQ_API (default 127.0.0.1:50411), SQ_USER (default administrator), SQ_PASSWORD (default empty).
import { TestSequencerClient } from '../../../sdk/ts/src/index';
import { runOperatorInterface } from './oi';

async function main(): Promise<void> {
  const [file, ...serials] = process.argv.slice(2);
  if (!file) { console.error('Usage: main.ts <file.seq> <serial> [serial...]'); process.exit(2); }
  const client = new TestSequencerClient(process.env['SQ_API'] ?? '127.0.0.1:50411');
  try {
    const r = await runOperatorInterface(client, { loginName: process.env['SQ_USER'] ?? 'administrator', password: process.env['SQ_PASSWORD'] ?? '', file, serials });
    process.exitCode = r.verdicts.every((v) => v.status === 'Passed') ? 0 : 1;
  } finally { client.close(); }
}
main().catch((e: Error) => { console.error(e.message); process.exit(1); });
