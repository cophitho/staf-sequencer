// The built-in Database plug-in (Task 50): logs each UUT after UUT Done, or on the fly as step results
// arrive (NI "On-the-Fly Database Logging"). On the fly, the UUT row is inserted first and updated at UUT
// Done, so an aborted or crashed execution still leaves every logged step in the database.
import type { ResultRecord, UutResult } from '../../engine/contracts';
import { registerPluginFactory, type PluginContext, type PluginInstance, type ResultPlugin, type UutInfo } from '../plugins';
import { connect } from './dbms/index';
import type { DbConnection } from './dbms/types';
import { activeSchema, databaseOptionsSummary, normalizeDatabaseOptions, type DatabaseOptions } from './options';
import { DbLogger } from './writer';

export class DatabasePlugin implements ResultPlugin {
  readonly o: DatabaseOptions;
  private conn: DbConnection | null = null;
  private logger: DbLogger | null = null;
  private open = new Map<number, { id: number | null; info: UutInfo }>();

  constructor(private inst: PluginInstance<Partial<DatabaseOptions>>, private connectFn: (link: string) => Promise<DbConnection> = connect) {
    this.o = normalizeDatabaseOptions(inst.options);
  }

  private async ready(ctx: PluginContext): Promise<DbLogger> {
    if (this.logger) return this.logger;
    if (!this.o.dataLink) throw new Error('Database logging is on but no data link is set. Open Configure > Result Processing > Database options.');
    this.conn = await this.connectFn(this.o.dataLink);
    this.logger = new DbLogger(this.conn, activeSchema(this.o), this.o, { tsr: ctx.tsr });
    if (this.o.createTablesIfMissing) await this.logger.ensureTables();
    return this.logger;
  }

  async begin(ctx: PluginContext): Promise<void> { await this.ready(ctx); }

  private partial(ctx: PluginContext, info: UutInfo, status: string): UutResult {
    return {
      executionId: ctx.executionId, serialNumber: info.serialNumber, socket: info.socket, batchSerialNumber: info.batchSerialNumber,
      status: status as UutResult['status'], startedAt: info.startedAt, durationMs: Math.max(0, ctx.now() - info.startedAt),
      stationId: '', loginName: '', sequenceFile: ctx.clientFile, entryPoint: '', results: [],
    };
  }

  async uutStart(ctx: PluginContext, info: UutInfo): Promise<void> {
    if (!this.o.onTheFly) return;
    const lg = await this.ready(ctx);
    this.open.set(info.socket ?? 0, { id: await lg.openUut(this.partial(ctx, info, 'Running')), info });
  }

  async onTheFly(ctx: PluginContext, records: ResultRecord[], socket?: number): Promise<void> {
    if (!this.o.onTheFly) return;
    const lg = await this.ready(ctx);
    let u = this.open.get(socket ?? 0);
    if (!u) {
      const info: UutInfo = { serialNumber: '', socket, startedAt: records[0]?.startedAt ?? ctx.now() };
      u = { id: await lg.openUut(this.partial(ctx, info, 'Running')), info };
      this.open.set(socket ?? 0, u);
    }
    await lg.logRecords(u.id, records);
  }

  async uutDone(ctx: PluginContext, uut: UutResult): Promise<void> {
    const lg = await this.ready(ctx);
    const u = this.open.get(uut.socket ?? 0);
    if (this.o.onTheFly && u) {
      this.open.delete(uut.socket ?? 0);
      if (u.id !== null) await lg.closeUut(u.id, uut);
      return;
    }
    await lg.logUut(uut);
  }

  async end(ctx: PluginContext, status: string): Promise<void> {
    try {
      // A UUT still open here was cut short (Terminate / Abort): close its row with that status.
      for (const [, u] of this.open) {
        if (u.id !== null && this.logger) await this.logger.closeUut(u.id, this.partial(ctx, u.info, status === 'Passed' || status === 'Failed' ? 'Terminated' : status));
      }
      this.open.clear();
    } finally {
      await this.conn?.close().catch(() => undefined);
      this.conn = null;
      this.logger = null;
    }
  }
}

registerPluginFactory<Partial<DatabaseOptions>>({
  kind: 'database',
  label: 'Database',
  defaultOutputName: 'Database',
  defaultOptions: () => normalizeDatabaseOptions(),
  summary: (o) => databaseOptionsSummary(normalizeDatabaseOptions(o)),
  create: (inst) => new DatabasePlugin(inst),
});
