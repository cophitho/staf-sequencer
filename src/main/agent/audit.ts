// Ported from TestFlow ni-addon/host/src/audit.js (feat/teststand-panel).
/**
 * The agent's audit log: one JSON line per thing the agent did or asked, in <userData>/agent/audit.jsonl. Every tool
 * call (name, input, ok, time), every confirm card and the engineer's answer, every change kept or undone, and each
 * turn's start and end with its AI cost. Local only: nothing here is sent anywhere. The file rolls over at 5 MB
 * (audit.jsonl.1 keeps the previous one).
 */
import fs from 'node:fs';
import path from 'node:path';

const MAX_BYTES = 5_000_000;

export type AuditEntry = { kind: string } & Record<string, unknown>;
export type AuditFn = (entry: AuditEntry) => void;

export interface AuditFs {
  mkdirSync(dir: string, opts: { recursive: true }): unknown;
  existsSync(file: string): boolean;
  statSync(file: string): { size: number };
  renameSync(from: string, to: string): void;
  appendFileSync(file: string, data: string): void;
}

export function defaultAuditFile(agentDir: string): string {
  return path.join(agentDir, 'audit.jsonl');
}

/** Returns audit(entry): appends { at, ...base, ...entry } to the file. Never throws. */
export function createAudit({
  file,
  fsImpl = fs as unknown as AuditFs,
  now = () => new Date(),
  base = {},
}: { file: string; fsImpl?: Partial<AuditFs>; now?: () => Date; base?: Record<string, unknown> }): AuditFn {
  let ready = false;
  const f = fsImpl as AuditFs;
  return function audit(entry) {
    try {
      if (!ready) {
        f.mkdirSync(path.dirname(file), { recursive: true });
        ready = true;
      }
      try {
        if (f.existsSync(file) && f.statSync(file).size > MAX_BYTES) f.renameSync(file, `${file}.1`);
      } catch {
        // a busy file rolls over next time
      }
      f.appendFileSync(file, JSON.stringify({ at: now().toISOString(), ...base, ...entry }) + '\n');
    } catch {
      // the audit log must never stop the agent
    }
  };
}
