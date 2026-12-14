// Tools menu customization (Task 53), following NI's Customize Tools Menu, Add Tools Menu Item and Export
// Tools Menu dialogs and "Implementing a Tools Menu" (NI docs: station/). Items run executables
// (Command), sequences (Sequence), list a file's sequences (Sequence File) or nest (Submenu). Persisted in
// <Config>/ToolsMenu.json; exported to .ini files; install/uninstall folders processed at startup.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { escapeIni, unquote } from '../shared/users/users-ini';
import type { RuntimeToolItem, ToolItemType, ToolMenuItem } from '../shared/ipc/station';

export type { RuntimeToolItem, ToolItemType, ToolMenuItem };

/** Evaluates a TestStand expression for Item Text, Hidden, Enable and Arguments. */
export type ToolsEvaluator = (expr: string) => unknown;

/**
 * Until the expression engine is wired, literals still work: "text", True, False, numbers. Anything else is
 * shown as typed for Item Text, and treated as False for Hidden and True for Enable.
 */
export const literalEvaluator: ToolsEvaluator = (expr) => {
  const s = expr.trim();
  if (!s) return undefined;
  if (/^".*"$/s.test(s)) return unquote(s);
  if (/^true$/i.test(s)) return true;
  if (/^false$/i.test(s)) return false;
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  throw new Error(`Cannot evaluate ${s} without the expression engine.`);
};

export interface ToolsDeps {
  evaluate?: ToolsEvaluator;
  /** Runs a sequence in a new execution (Sequence items). Code modules load dynamically (NI note). */
  runSequence?(file: string, sequence: string): Promise<void>;
  /** Lists a sequence file's sequences (Sequence File items). */
  listSequences?(file: string): Promise<string[]> | string[];
  /** Starts an executable (Command items). Tests replace it. */
  spawnCommand?(command: string, args: string[], cwd: string | undefined): void;
  /** Arguments appended to commands that are Test Sequencer itself, to pass the environment along. */
  environmentArgs?: string[];
}

let nextId = 0;
export const newToolId = () => `tool${Date.now().toString(36)}${(nextId++).toString(36)}`;

/** Splits a command line with "quoted strings". Only \" is an escape, so Windows paths keep their backslashes. */
export function splitArgs(s: string): string[] {
  const out: string[] = [];
  const re = /"((?:\\"|[^"])*)"|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) out.push(m[1] !== undefined ? m[1].replace(/\\"/g, '"') : m[2]);
  return out;
}

const TYPE_NAMES: Record<ToolItemType, string> = { command: 'Command', sequence: 'Sequence', submenu: 'Submenu', sequenceFile: 'SequenceFile' };

/** Tools menu file (.ini) for Export Items To File and the ToolMenusToInstall folder. Our own layout. */
export function exportToolsIni(items: ToolMenuItem[]): string {
  const lines = ['; Test Sequencer Tools menu items', '[ToolMenu]', `Count = ${items.length}`];
  const write = (list: ToolMenuItem[], prefix: string) => {
    list.forEach((it, i) => {
      const sec = `${prefix}${i + 1}`;
      lines.push(`[Item ${sec}]`, `Type = "${TYPE_NAMES[it.type]}"`, `TextExpression = "${escapeIni(it.textExpr)}"`);
      if (it.separatorBefore) lines.push('SeparatorBefore = True');
      if (it.hiddenExpr) lines.push(`HiddenExpression = "${escapeIni(it.hiddenExpr)}"`);
      if (it.enableExpr) lines.push(`EnableExpression = "${escapeIni(it.enableExpr)}"`);
      if (it.command) lines.push(`Command = "${escapeIni(it.command)}"`);
      if (it.arguments) lines.push(`Arguments = "${escapeIni(it.arguments)}"`);
      if (it.useArgumentsExpr) lines.push('UseArgumentsExpression = True');
      if (it.initialDirectory) lines.push(`InitialDirectory = "${escapeIni(it.initialDirectory)}"`);
      if (it.editsSelectedFile) lines.push('EditsSelectedFile = True');
      if (it.sequenceFile) lines.push(`SequenceFile = "${escapeIni(it.sequenceFile)}"`);
      if (it.sequence) lines.push(`Sequence = "${escapeIni(it.sequence)}"`);
      if (it.items?.length) write(it.items, `${sec}.`);
    });
  };
  write(items, '');
  return lines.join('\r\n') + '\r\n';
}

export function importToolsIni(text: string): ToolMenuItem[] {
  const byPath = new Map<string, ToolMenuItem>();
  const roots: { path: string; item: ToolMenuItem }[] = [];
  let cur: ToolMenuItem | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const t = raw.trim();
    if (!t || t.startsWith(';')) continue;
    const sec = /^\[Item ([\d.]+)\]$/i.exec(t);
    if (sec) {
      cur = { id: newToolId(), type: 'command', textExpr: '' };
      byPath.set(sec[1], cur);
      roots.push({ path: sec[1], item: cur });
      continue;
    }
    if (/^\[/.test(t)) { cur = null; continue; }
    if (!cur) continue;
    const eq = t.indexOf('=');
    if (eq < 0) continue;
    const k = t.slice(0, eq).trim().toLowerCase();
    const v = t.slice(eq + 1).trim();
    const sv = unquote(v);
    const bv = /^true$/i.test(v);
    if (k === 'type') cur.type = (Object.entries(TYPE_NAMES).find(([, n]) => n.toLowerCase() === sv.toLowerCase())?.[0] as ToolItemType) ?? 'command';
    else if (k === 'textexpression') cur.textExpr = sv;
    else if (k === 'separatorbefore') cur.separatorBefore = bv;
    else if (k === 'hiddenexpression') cur.hiddenExpr = sv;
    else if (k === 'enableexpression') cur.enableExpr = sv;
    else if (k === 'command') cur.command = sv;
    else if (k === 'arguments') cur.arguments = sv;
    else if (k === 'useargumentsexpression') cur.useArgumentsExpr = bv;
    else if (k === 'initialdirectory') cur.initialDirectory = sv;
    else if (k === 'editsselectedfile') cur.editsSelectedFile = bv;
    else if (k === 'sequencefile') cur.sequenceFile = sv;
    else if (k === 'sequence') cur.sequence = sv;
  }
  const top: ToolMenuItem[] = [];
  for (const { path, item } of roots) {
    const dot = path.lastIndexOf('.');
    const parent = dot < 0 ? null : byPath.get(path.slice(0, dot));
    if (parent) (parent.items ??= []).push(item);
    else top.push(item);
  }
  return top;
}

/** Two items describe the same tool (uninstall files match on what the item does, not on its id). */
function sameTool(a: ToolMenuItem, b: ToolMenuItem): boolean {
  return a.type === b.type && a.textExpr === b.textExpr && (a.command ?? '') === (b.command ?? '')
    && (a.sequenceFile ?? '') === (b.sequenceFile ?? '') && (a.sequence ?? '') === (b.sequence ?? '');
}

function findIn(list: ToolMenuItem[], id: string): ToolMenuItem | undefined {
  for (const it of list) {
    if (it.id === id) return it;
    const hit = it.items && findIn(it.items, id);
    if (hit) return hit;
  }
  return undefined;
}

export class ToolsMenu {
  private list: ToolMenuItem[] = [];
  readonly file: string;

  constructor(private configDir: string, private publicDir: string) {
    this.file = join(configDir, 'ToolsMenu.json');
    this.list = this.load();
  }

  private load(): ToolMenuItem[] {
    if (!existsSync(this.file)) return ToolsMenu.defaults();
    try { return JSON.parse(readFileSync(this.file, 'utf8')) as ToolMenuItem[]; } catch { return ToolsMenu.defaults(); }
  }

  /** Factory defaults (Restore Defaults). The fixed Tools commands belong to the editor; these are extras. */
  static defaults(): ToolMenuItem[] { return []; }

  items(): ToolMenuItem[] { return structuredClone(this.list); }

  setItems(items: ToolMenuItem[]): void {
    const fix = (l: ToolMenuItem[]): ToolMenuItem[] => l.map((it) => ({ ...it, id: it.id || newToolId(), items: it.type === 'submenu' ? fix(it.items ?? []) : undefined }));
    this.list = fix(items);
    this.save();
  }

  restoreDefaults(): void { this.list = ToolsMenu.defaults(); this.save(); }

  private save(): void {
    mkdirSync(this.configDir, { recursive: true });
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.list, null, 2));
    renameSync(`${this.file}.tmp`, this.file);
  }

  /** Export Items To File: the checked items (ids), in the order given. */
  exportItems(ids?: string[]): string {
    const chosen = ids ? ids.map((id) => findIn(this.list, id)).filter((x): x is ToolMenuItem => !!x) : this.list;
    return exportToolsIni(chosen);
  }

  importItems(text: string): number {
    const items = importToolsIni(text);
    this.list.push(...items);
    this.save();
    return items.length;
  }

  /**
   * At startup: append every file in <Public>/Setup/ToolMenusToInstall, then remove the items listed in
   * <Public>/Setup/ToolMenusToUninstall, then delete the processed files (NI "Export Tools Menu Dialog Box").
   */
  processInstallFolders(): { installed: number; removed: number } {
    let installed = 0;
    let removed = 0;
    const folder = (name: string) => join(this.publicDir, 'Setup', name);
    const files = (dir: string) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.ini')).sort().map((f) => join(dir, f)) : []);
    for (const f of files(folder('ToolMenusToInstall'))) {
      const items = importToolsIni(readFileSync(f, 'utf8'));
      this.list.push(...items);
      installed += items.length;
      unlinkSync(f);
    }
    for (const f of files(folder('ToolMenusToUninstall'))) {
      for (const gone of importToolsIni(readFileSync(f, 'utf8'))) {
        const strip = (l: ToolMenuItem[]): ToolMenuItem[] => l.filter((it) => {
          if (sameTool(it, gone)) { removed++; return false; }
          if (it.items) it.items = strip(it.items);
          return true;
        });
        this.list = strip(this.list);
      }
      unlinkSync(f);
    }
    if (installed || removed) this.save();
    return { installed, removed };
  }

  /** Engine.GetRunTimeToolMenuItems: evaluates text, hidden and enable expressions now. */
  async runtimeItems(deps: ToolsDeps = {}): Promise<RuntimeToolItem[]> {
    const ev = deps.evaluate ?? literalEvaluator;
    const tryEval = (expr: string | undefined, fallback: unknown) => {
      if (!expr?.trim()) return fallback;
      try { return ev(expr); } catch { return fallback; }
    };
    const build = async (list: ToolMenuItem[]): Promise<RuntimeToolItem[]> => {
      const out: RuntimeToolItem[] = [];
      for (const it of list) {
        if (tryEval(it.hiddenExpr, false) === true) continue;
        const text = String(tryEval(it.textExpr, it.textExpr.replace(/^"|"$/g, '')) ?? '');
        const enabled = it.type === 'command' || it.type === 'sequence' ? tryEval(it.enableExpr, true) !== false : true;
        const r: RuntimeToolItem = { id: it.id, text, enabled, separatorBefore: !!it.separatorBefore, type: it.type };
        if (it.type === 'submenu') r.items = await build(it.items ?? []);
        if (it.type === 'sequenceFile' && it.sequenceFile) {
          let names: string[] = [];
          try { names = deps.listSequences ? await deps.listSequences(it.sequenceFile) : []; } catch { r.enabled = false; }
          r.items = names.map((n) => ({ id: `${it.id}#${n}`, text: n, enabled: true, separatorBefore: false, type: 'sequence' as const }));
        }
        out.push(r);
      }
      return out;
    };
    return build(this.list);
  }

  /** RunTimeMenuItem.InvokeItem. Ids "<item>#<sequence>" pick a sequence of a Sequence File item. */
  async invoke(id: string, deps: ToolsDeps = {}): Promise<void> {
    const [itemId, seqName] = id.split('#');
    const it = findIn(this.list, itemId);
    if (!it) throw new Error('That Tools menu item no longer exists.');
    const ev = deps.evaluate ?? literalEvaluator;
    if (it.enableExpr && (it.type === 'command' || it.type === 'sequence')) {
      let on: unknown = true;
      try { on = ev(it.enableExpr); } catch { /* treated as enabled, as in runtimeItems */ }
      if (on === false) throw new Error(`${it.textExpr} is disabled right now.`);
    }
    switch (it.type) {
      case 'command': {
        if (!it.command) throw new Error('This item has no command.');
        const args = it.useArgumentsExpr ? splitArgs(String(ev(it.arguments ?? '') ?? '')) : splitArgs(it.arguments ?? '');
        const run = deps.spawnCommand ?? ((cmd, a, cwd) => { spawn(cmd, a, { cwd, detached: true, stdio: 'ignore' }).unref(); });
        run(it.command, args, it.initialDirectory || undefined);
        return;
      }
      case 'sequence':
      case 'sequenceFile': {
        const seq = it.type === 'sequence' ? it.sequence : seqName;
        if (!it.sequenceFile || !seq) throw new Error('Choose a sequence file and a sequence for this item.');
        if (!deps.runSequence) throw new Error('The engine is not available, so Tools menu sequences cannot run yet.');
        await deps.runSequence(it.sequenceFile, seq);
        return;
      }
      case 'submenu':
        throw new Error('A submenu does not run anything.');
    }
  }
}
