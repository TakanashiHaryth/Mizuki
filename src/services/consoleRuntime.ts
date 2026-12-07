import fs from 'fs/promises';
import path from 'path';
import { consoleBridge, recordConsoleHistory, flushConsoleHistory } from './consoleOperations';

type Connection = 'connecting' | 'connected' | 'disconnected' | 'stopped';
type EventCode = 'starting' | 'connected' | 'disconnected' | 'pairing_required' | 'database_unavailable' | 'shutdown' | 'startup_failed' | 'queue_full' | 'task_failed';

/** Publishes only operational counters; never includes messages, credentials or JIDs. */
export class ConsoleRuntime {
  private readonly startedAt = new Date().toISOString();
  private connection: Connection = 'connecting';
  private events: { code: EventCode; at: string }[] = [];
  private timer?: NodeJS.Timeout;
  private writing = false;
  private dirty = false;
  private finalWrite?: Promise<void>;

  constructor(private readonly counters: () => { active: number; queued: number },
    private readonly filePath = path.resolve(process.cwd(), 'logs/console-runtime.json'), private readonly history = recordConsoleHistory) {}

  start(): void {
    this.event('starting');
    this.timer = setInterval(() => { void this.publish(); }, 30_000);
    this.timer.unref();
  }
  setConnection(connection: Connection): void {
    if (connection === 'connecting' || connection === 'disconnected') consoleBridge.clearRetries();
    this.connection = connection;
    if (connection === 'connected' || connection === 'disconnected') this.event(connection);
    else void this.publish();
  }
  event(code: EventCode): void {
    this.history({ kind: 'runtime', code });
    this.events.push({ code, at: new Date().toISOString() });
    this.events = this.events.slice(-20);
    void this.publish();
  }
  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.connection = 'stopped';
    this.events.push({ code: 'shutdown', at: new Date().toISOString() });
    this.history({ kind: 'runtime', code: 'shutdown' });
    this.events = this.events.slice(-20);
    // A running write drains one final snapshot rather than racing a second file writer.
    await this.publish();
    if (this.finalWrite) await this.finalWrite;
    await flushConsoleHistory();
  }
  private async publish(): Promise<void> {
    this.dirty = true;
    if (this.writing) return;
    this.writing = true;
    const write = async () => {
      try {
        await fs.mkdir(path.dirname(this.filePath), { recursive: true });
        do {
          this.dirty = false;
          const snapshot = { schema: 1, updatedAt: new Date().toISOString(), startedAt: this.startedAt,
            connection: this.connection, ...this.counters(), events: this.events, controls: consoleBridge.snapshot() };
          const temporary = `${this.filePath}.${process.pid}.tmp`;
          await fs.writeFile(temporary, JSON.stringify(snapshot), { mode: 0o600 });
          await fs.rename(temporary, this.filePath);
        } while (this.dirty);
      } catch {
        // Monitoring is best-effort: a locked file or unavailable disk must not stop the bot.
      } finally { this.writing = false; }
    };
    this.finalWrite = write();
    await this.finalWrite;
  }
}
