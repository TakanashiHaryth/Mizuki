import fs from 'fs/promises';
import path from 'path';
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'crypto';

export type HistoryEntry = { kind: 'command' | 'runtime' | 'control'; command?: string; outcome?: 'success' | 'failed' | 'blocked'; reason?: string; durationMs?: number; jobId?: number; retryOf?: number; code?: string };
const historyDirectory = () => path.resolve(process.env.MIZUKI_CONSOLE_HISTORY_DIR || 'logs/console-history');
let historyTail = Promise.resolve(); let pendingWrites = 0; let prunedDay = '';
export function errorCategory(error: unknown): string {
  const text = String(error instanceof Error ? error.message : error || '').toLowerCase();
  for (const [pattern, code] of [[/timeout|timed out/, 'timeout'], [/429|rate.?limit|quota/, 'rate_limit'], [/api.?key|not configured|credential/, 'provider_unavailable'], [/permission|forbidden|admin/, 'permission_denied'], [/too large|file size|size limit/, 'size_limit'], [/ffmpeg|ffprobe|sharp/, 'media_tool_failed'], [/yt-dlp|download/, 'download_failed'], [/unsupported|invalid format/, 'unsupported_media'], [/network|socket|fetch|connection/, 'network_failed']] as [RegExp, string][]) if (pattern.test(text)) return code;
  return 'command_failed';
}
/** Deliberately writes no message, arguments, URL, JID, stack, provider response or credential. */
export function recordConsoleHistory(entry: HistoryEntry): void {
  if (pendingWrites >= 1000 || !['command', 'runtime', 'control'].includes(entry.kind)) return;
  const codes = ['starting', 'connected', 'disconnected', 'pairing_required', 'database_unavailable', 'shutdown', 'startup_failed', 'queue_full', 'task_failed', 'control_unavailable', 'retry_dispatch_failed', 'queue_paused', 'queue_resumed', 'retry_dispatched', 'restart_requested', 'invalid_request', 'invalid_signature', 'request_expired', 'retry_context_unavailable', 'queue_unavailable', 'managed_restart_required', 'queue_not_empty', 'control_failed'];
  const reasons = ['timeout', 'rate_limit', 'provider_unavailable', 'permission_denied', 'size_limit', 'media_tool_failed', 'download_failed', 'unsupported_media', 'network_failed', 'command_failed', 'delivery_failed', 'feature_disabled', 'not_admin', 'bot_not_admin', 'cooldown'];
  const positive = (value: unknown) => Number.isSafeInteger(value) && Number(value) > 0 ? Number(value) : undefined;
  const record = { schema: 1, id: randomUUID(), at: new Date().toISOString(), kind: entry.kind,
    command: entry.command && /^[a-zA-Z0-9_-]{1,48}$/.test(entry.command) ? entry.command : undefined,
    outcome: ['success', 'failed', 'blocked'].includes(entry.outcome || '') ? entry.outcome : undefined,
    reason: reasons.includes(entry.reason || '') ? entry.reason : undefined, code: codes.includes(entry.code || '') ? entry.code : undefined,
    durationMs: Number.isFinite(entry.durationMs) ? Math.max(0, Math.min(entry.durationMs!, 86400_000)) : undefined,
    jobId: positive(entry.jobId), retryOf: positive(entry.retryOf) };
  pendingWrites++;
  historyTail = historyTail.then(async () => {
    const directory = historyDirectory(); await fs.mkdir(directory, { recursive: true });
    const day = record.at.slice(0, 10); let part = 0; let file = path.join(directory, `${day}.jsonl`);
    while (true) { try { if ((await fs.stat(file)).size < 5 * 1024 * 1024) break; } catch { break; } file = path.join(directory, `${day}.${++part}.jsonl`); if (part >= 20) return; }
    await fs.appendFile(file, JSON.stringify(record) + '\n', { mode: 0o600 });
    // Bound retention to 90 days; unlink only known journal files in this directory.
    if (prunedDay !== day) { prunedDay = day; for (const name of await fs.readdir(directory)) if (/^\d{4}-\d{2}-\d{2}(\.\d+)?\.jsonl$/.test(name) && Date.parse(name.slice(0, 10)) < Date.now() - 90 * 86400_000) await fs.unlink(path.join(directory, name)).catch(() => {}); }
  }).catch(() => {}).finally(() => { pendingWrites--; });
}
export async function flushConsoleHistory(): Promise<void> { await historyTail; }

type BridgeOptions = { pause: () => void; resume: () => void; paused: () => boolean; busy: () => number; canRetry: () => boolean; managed: boolean; restart: () => void };
type Request = { id: string; action: string; actor: string; createdAt: string; jobId?: number; signature: string };
export class ConsoleBridge {
  private key = ''; private ready = false; private timer?: NodeJS.Timeout; private processing = false;
  private options?: BridgeOptions;
  private retries = new Map<number, { expires: number; run: () => Promise<void> }>();
  constructor(private readonly directory = path.resolve(process.env.MIZUKI_CONSOLE_CONTROL_DIR || 'logs/console-control')) {}
  async start(options: BridgeOptions): Promise<void> {
    this.options = options;
    try {
      await fs.mkdir(path.join(this.directory, 'requests'), { recursive: true }); await fs.mkdir(path.join(this.directory, 'results'), { recursive: true });
      const keyPath = path.join(this.directory, 'key');
      try { await fs.writeFile(keyPath, randomBytes(32).toString('base64url'), { flag: 'wx', mode: 0o600 }); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
      this.key = (await fs.readFile(keyPath, 'utf8')).trim(); if (!/^[\w-]{43}$/.test(this.key)) throw new Error('Invalid control key');
      try { const state = JSON.parse(await fs.readFile(path.join(this.directory, 'state.json'), 'utf8')); if (state.paused === true) options.pause(); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      this.ready = true; this.timer = setInterval(() => { void this.poll(); }, 1000); this.timer.unref();
    } catch { this.ready = false; recordConsoleHistory({ kind: 'runtime', code: 'control_unavailable' }); }
  }
  snapshot() {
    for (const [id, retry] of this.retries) if (retry.expires <= Date.now()) this.retries.delete(id);
    return { ready: this.ready, paused: this.options?.paused() || false, managed: this.options?.managed || false, retryableJobs: [...this.retries.keys()].slice(-100) };
  }
  retainRetry(jobId: number, run: () => Promise<void>): void {
    if (!Number.isSafeInteger(jobId) || jobId <= 0) return;
    this.snapshot(); if (this.retries.size >= 100) this.retries.delete(this.retries.keys().next().value!);
    this.retries.set(jobId, { expires: Date.now() + 30 * 60_000, run });
  }
  clearRetries(): void { this.retries.clear(); }
  async stop(): Promise<void> { this.ready = false; if (this.timer) clearInterval(this.timer); while (this.processing) await new Promise(resolve => setTimeout(resolve, 20)); await flushConsoleHistory(); }
  async poll(): Promise<void> {
    if (!this.ready || !this.options || this.processing) return;
    this.processing = true;
    try {
      const names = (await fs.readdir(path.join(this.directory, 'requests'))).filter(name => /^[a-f0-9-]{36}\.json$/.test(name)).sort().slice(0, 20);
      for (const name of names) {
        const file = path.join(this.directory, 'requests', name); let request: Request | undefined;
        try {
          const text = await fs.readFile(file, 'utf8'); if (text.length > 4096) throw new Error('invalid_request'); request = JSON.parse(text);
          if (!request || `${request.id}.json` !== name || !['pause', 'resume', 'retry', 'restart'].includes(request.action) || !/^[\w.-]{3,40}$/.test(request.actor)) throw new Error('invalid_request');
          const { signature, ...payload } = request;
          const expected = createHmac('sha256', this.key).update(JSON.stringify(payload)).digest(); const actual = Buffer.from(signature || '', 'hex');
          if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new Error('invalid_signature');
          const age = Date.now() - Date.parse(request.createdAt); if (!Number.isFinite(age) || age < -10_000 || age > 60_000) throw new Error('request_expired');
          try { await fs.access(path.join(this.directory, 'results', name)); continue; } catch {}
          let code = 'completed';
          if (request.action === 'pause' || request.action === 'resume') {
            const paused = request.action === 'pause';
            const temp = path.join(this.directory, `state.${process.pid}.tmp`); await fs.writeFile(temp, JSON.stringify({ paused }), { mode: 0o600 }); await fs.rename(temp, path.join(this.directory, 'state.json'));
            if (paused) this.options.pause(); else this.options.resume(); code = paused ? 'queue_paused' : 'queue_resumed';
          } else if (request.action === 'retry') {
            const retry = this.retries.get(request.jobId!);
            if (!retry || retry.expires <= Date.now()) throw new Error('retry_context_unavailable');
            if (this.options.paused() || !this.options.canRetry()) throw new Error('queue_unavailable');
            this.retries.delete(request.jobId!); void retry.run().catch(() => recordConsoleHistory({ kind: 'control', code: 'retry_dispatch_failed', jobId: request!.jobId })); code = 'retry_dispatched';
          } else {
            if (!this.options.managed) throw new Error('managed_restart_required');
            if (this.options.busy() > 0) throw new Error('queue_not_empty'); code = 'restart_requested';
          }
          await this.result(name, request, 'accepted', code);
          recordConsoleHistory({ kind: 'control', outcome: 'success', code, jobId: request.jobId });
          if (request.action === 'restart') { await flushConsoleHistory(); this.options.restart(); }
        } catch (error) {
          const safe = ['invalid_request', 'invalid_signature', 'request_expired', 'retry_context_unavailable', 'queue_unavailable', 'managed_restart_required', 'queue_not_empty'];
          const code = error instanceof Error && safe.includes(error.message) ? error.message : 'control_failed';
          if (request && `${request.id}.json` === name) {
            await this.result(name, request, 'failed', code).catch(() => {});
            recordConsoleHistory({ kind: 'control', outcome: 'failed', code, jobId: request.jobId });
          }
        } finally { await fs.unlink(file).catch(() => {}); }
      }
    } catch {} finally { this.processing = false; }
  }
  private async result(name: string, request: Request, status: string, code: string): Promise<void> {
    const file = path.join(this.directory, 'results', name); const temp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(temp, JSON.stringify({ id: request.id, action: request.action, actor: request.actor, jobId: request.jobId, createdAt: request.createdAt, updatedAt: new Date().toISOString(), status, code }), { mode: 0o600 }); await fs.rename(temp, file);
    const indexFile = path.join(this.directory, 'results', 'index.json'); let index: unknown[] = [];
    try { index = JSON.parse(await fs.readFile(indexFile, 'utf8')); if (!Array.isArray(index)) index = []; } catch {}
    const row = JSON.parse(await fs.readFile(file, 'utf8'));
    const bounded = [...index, row].slice(-1000);
    const indexTemp = `${indexFile}.${process.pid}.tmp`; await fs.writeFile(indexTemp, JSON.stringify(bounded), { mode: 0o600 }); await fs.rename(indexTemp, indexFile);
    // Individual receipts are only a short replay guard. The signed request expires
    // after 60 seconds, while the bounded index keeps the latest results for Console UI.
    const retained = new Set(bounded.map(value => `${(value as { id?: string }).id}.json`));
    for (const receipt of await fs.readdir(path.join(this.directory, 'results'))) {
      if (/^[a-f0-9-]{36}\.json$/.test(receipt) && !retained.has(receipt)) await fs.unlink(path.join(this.directory, 'results', receipt)).catch(() => {});
    }
  }
}
export const consoleBridge = new ConsoleBridge();
