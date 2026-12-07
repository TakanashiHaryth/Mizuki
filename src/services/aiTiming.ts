import { randomUUID } from 'crypto';
import { logger } from './logger';

export type AIStage = 'command_queue' | 'router_db' | 'rate_limit_db' | 'ai_queue' |
  'context_db' | 'memory_load' | 'memory_save' | 'memory_prune' | 'send_queue' | 'whatsapp_send';
export type AIOutcome = 'success' | 'failed' | 'blocked' | 'delivery_failed';
export type ProviderOutcome = 'success' | 'timeout' | 'rate_limit' | 'transient' | 'error';

/** One safe, correlated summary per AI command; never accepts chat or identity data. */
export class AIRequestTiming {
  readonly traceId = randomUUID();
  private readonly stagesMs: Partial<Record<AIStage, number>> = {};
  private readonly providers: Array<{ provider: string; durationMs: number; timeoutMs: number; outcome: ProviderOutcome }> = [];
  private finished = false;

  constructor(private readonly startedAt = performance.now()) {}

  add(stage: AIStage, durationMs: number): void {
    this.stagesMs[stage] = (this.stagesMs[stage] || 0) + Math.max(0, durationMs);
  }

  async measure<T>(stage: AIStage, task: () => Promise<T>): Promise<T> {
    const started = performance.now();
    try { return await task(); }
    finally { this.add(stage, performance.now() - started); }
  }

  provider(name: string, durationMs: number, timeoutMs: number, outcome: ProviderOutcome): void {
    if (this.providers.length >= 4) return;
    this.providers.push({ provider: ['Gemini', 'OpenRouter'].includes(name) ? name : 'Other',
      durationMs: Math.round(Math.max(0, durationMs)), timeoutMs, outcome });
  }

  finish(outcome: AIOutcome): void {
    if (this.finished) return;
    this.finished = true;
    logger.info({ event: 'ai_latency', traceId: this.traceId, outcome,
      durationMs: Math.round(Math.max(0, performance.now() - this.startedAt)),
      stagesMs: Object.fromEntries(Object.entries(this.stagesMs).map(([key, value]) => [key, Math.round(value)])),
      providers: this.providers }, 'AI response timing');
  }
}

export function measureAIStage<T>(timing: AIRequestTiming | undefined, stage: AIStage, task: () => Promise<T>): Promise<T> {
  return timing ? timing.measure(stage, task) : task();
}
