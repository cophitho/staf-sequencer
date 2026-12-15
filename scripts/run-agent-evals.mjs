// Runs the shared agent evals (Task 65) against STAF Sequencer's SequencerBackend and prints one scorecard.
//
//   node scripts/run-agent-evals.mjs [set.json ...] [--live] [--only r01,e04] [--model claude-sonnet-5-5]
//
// Replay mode (default): no model, no network. Each case's scripted tool calls (evals/agent/replay.json) go through
// the real tools, backend and engine; the facts and the file are checked, then Undo all.
// Live mode: --live, or SQ_GATEWAY_TOKEN set. The real harness asks the model through the TestFlow AI gateway
// (SQ_GATEWAY_URL, default the dev gateway) with that ID token, and the answers are checked the add-on's way.
// Sets marked "products": ["ni-addon"] are listed on the scorecard but run only with ni-addon/evals/run-evals.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const evalsDir = path.join(root, 'evals', 'agent');
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const value = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
const sets = argv.filter((a, i) => a.endsWith('.json') && !['--only', '--model'].includes(argv[i - 1]));
const files = sets.length ? sets : ['teststand-read.json', 'teststand-edit.json', 'sequencer-run.json', 'addon-save-as-xml.json'].map((f) => path.join(evalsDir, f));
const token = process.env.SQ_GATEWAY_TOKEN;
const live = flag('--live') || !!token;
if (live && !token) {
  console.error('Live mode needs SQ_GATEWAY_TOKEN (a TestFlow ID token for the dev account).');
  process.exit(2);
}
const only = value('--only') ? new Set(value('--only').split(',')) : undefined;

// The TS sources load through Vite's SSR loader, as the tests do: no build step.
const vite = await createServer({ root, configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] } });
try {
  const { runSet } = await vite.ssrLoadModule('/src/main/agent/evals/run.ts');
  const replay = JSON.parse(fs.readFileSync(path.join(evalsDir, 'replay.json'), 'utf8')).cases;
  const liveOpts = live
    ? { gatewayUrl: (process.env.SQ_GATEWAY_URL || 'http://127.0.0.1:5199').replace(/\/+$/, ''), token, model: value('--model'), loadSdk: () => import('@anthropic-ai/claude-agent-sdk') }
    : undefined;
  const card = [];
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  for (const file of files) {
    const set = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (set.products && !set.products.includes('test-sequencer')) {
      card.push({ set: set.name, product: set.products.join(', '), passed: null, total: set.cases.length });
      console.log(`\n${set.name}: ${set.cases.length} cases, run by ${set.products.join(', ')} (not here)`);
      continue;
    }
    console.log(`\n${set.name} (${live ? 'live' : 'replay'})`);
    const results = await runSet(set, live ? { live: liveOpts, only } : { replay, only });
    for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'} ${r.id} (${r.ms} ms, ${r.tools.join(',') || 'no tools'})${r.pass ? '' : ' ' + r.failed.join('; ')}`);
    const passed = results.filter((r) => r.pass).length;
    card.push({ set: set.name, product: 'test-sequencer', mode: live ? 'live' : 'replay', passed, total: results.length });
    const out = path.join(evalsDir, 'results', `${path.basename(file, '.json')}-${live ? 'live' : 'replay'}-${stamp}.json`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify({ set: set.name, mode: live ? 'live' : 'replay', model: value('--model') || 'default', passed, total: results.length, results }, null, 2));
  }
  console.log('\nScorecard');
  for (const c of card) console.log(`  ${c.set.padEnd(40)} ${c.product.padEnd(16)} ${c.passed === null ? 'not run here' : `${c.passed}/${c.total} (${Math.round((100 * c.passed) / Math.max(1, c.total))}%, ${c.mode})`}`);
  process.exitCode = card.every((c) => c.passed === null || c.passed === c.total) ? 0 : 1;
} finally {
  await vite.close();
}
