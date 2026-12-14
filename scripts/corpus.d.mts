// Types for scripts/corpus.mjs (plain ESM so it runs without a build step).
export interface LevelResult { ok?: boolean; reason?: string; skipped?: string; detail?: string[]; status?: string; sequence?: string; warnings?: number }
export interface Row { file: string; name?: string; kind: 'xml' | 'ini' | 'tof1'; l1: LevelResult; l2: LevelResult; l3: LevelResult }
export interface CorpusApi {
  readSequenceFile(path: string): Promise<{ doc: any; warnings?: string[] }>;
  writeSequenceFile(doc: any, path: string): Promise<void>;
  isTof1?: ((file: string, head: Buffer) => Promise<boolean>) | null;
  run?: ((doc: any, sequence: string) => Promise<{ status: string; results?: unknown[]; error?: unknown }>) | null;
}
export const REPO: string;
export function assertNotNiExtraction(folder: string, niRoot?: string): Promise<void>;
export function listSeqFiles(folder: string): Promise<string[]>;
export function sniff(file: string): Promise<Buffer>;
export function isTof1Bytes(bytes: Uint8Array): boolean;
export function deepDiff(a: unknown, b: unknown, limit?: number): string[];
export function reasonOf(err: unknown): string;
export function engineRunner(engine: Record<string, unknown> | undefined): CorpusApi['run'];
export function checkFile(file: string, api: CorpusApi, opts?: { tmp?: string; timeoutMs?: number; saveAs?: string | null }): Promise<Row>;
export function renderScorecard(rows: Row[], o: { title: string; source: string; date: string; notes?: string[] }): string;
export function filesApi(mod: any, used?: { read: Set<string>; write: Set<string> }): CorpusApi & { used: { read: Set<string>; write: Set<string> } };
export function writeTsFixtures(dir: string, out: string): Promise<string[]>;
export function parseArgs(argv: string[]): { folder: string | null; tsFixtures: string | null; out: string; title: string | null; run: boolean; keepSaved: string | null };
