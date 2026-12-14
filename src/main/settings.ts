// Editor settings (Task 3): one JSON file in the data folder. Layouts per mode, toolbar and menu
// customizations, locks, Insertion Palette choices and templates all live here.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

// Templates can hold Int64 values; JSON has no bigint, so they are tagged.
const replacer = (_k: string, v: unknown) => (typeof v === 'bigint' ? { $bigint: v.toString() } : v);
const reviver = (_k: string, v: unknown) =>
  v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 1 && typeof (v as { $bigint?: unknown }).$bigint === 'string'
    ? BigInt((v as { $bigint: string }).$bigint)
    : v;

export class Settings {
  private data: Record<string, unknown> = {};

  constructor(readonly file: string) {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'), reviver);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) this.data = parsed as Record<string, unknown>;
    } catch {
      // Missing or unreadable: start from defaults. A corrupt file is replaced on the next save.
    }
  }

  static inDir(dataDir: string): Settings {
    return new Settings(join(dataDir, 'editor-settings.json'));
  }

  all(): Record<string, unknown> {
    return { ...this.data };
  }

  get<T>(key: string): T | undefined {
    return this.data[key] as T | undefined;
  }

  /** Sets one key (undefined removes it) and writes the file atomically. */
  set(key: string, value: unknown): void {
    if (value === undefined) delete this.data[key];
    else this.data[key] = value;
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, replacer, 1));
    renameSync(tmp, this.file);
  }
}
