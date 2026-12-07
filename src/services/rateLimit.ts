/**
 * Rate limiting service.
 * Per-command cooldowns via the rate_limits DB table.
 * Global send-rate cap via an in-memory token bucket.
 */

import { getPool } from '../data/db';
import { QueryResultRow } from 'pg';
import { logger } from './logger';

interface CooldownRow extends QueryResultRow {
  last_used_at: Date;
}

interface UserRateLimitRow extends QueryResultRow {
  usage_count: number;
  elapsed_seconds: number;
}

/**
 * Checks if a command is on cooldown for a group.
 * Returns { onCooldown: false } if clear, or { onCooldown: true, remainingSeconds } if not.
 */
export async function checkCooldown(
  groupId: number,
  command: string,
  cooldownSeconds: number
): Promise<{ onCooldown: boolean; remainingSeconds: number }> {
  const pool = getPool();

  const { rows } = await pool.query<CooldownRow>(
    'SELECT last_used_at FROM rate_limits WHERE group_id = $1 AND command = $2',
    [groupId, command]
  );

  if (rows.length === 0) {
    return { onCooldown: false, remainingSeconds: 0 };
  }

  const lastUsed = new Date(rows[0].last_used_at).getTime();
  const now = Date.now();
  const elapsed = (now - lastUsed) / 1000;

  if (elapsed < cooldownSeconds) {
    const remaining = Math.ceil(cooldownSeconds - elapsed);
    return { onCooldown: true, remainingSeconds: remaining };
  }

  return { onCooldown: false, remainingSeconds: 0 };
}

/**
 * Records that a command was just used (resets the cooldown timer).
 */
export async function recordUsage(groupId: number, command: string): Promise<void> {
  const pool = getPool();

  await pool.query(
    `INSERT INTO rate_limits (group_id, command, last_used_at)
     VALUES ($1, $2, CURRENT_TIMESTAMP)
     ON CONFLICT (group_id, command) DO UPDATE SET last_used_at = CURRENT_TIMESTAMP`,
    [groupId, command]
  );
}

/**
 * Atomically consumes one use from a persistent per-user fixed window.
 * The row is locked while it is checked so simultaneous messages cannot
 * bypass the limit.
 */
export async function consumeUserRateLimit(
  userId: number,
  action: string,
  maxUses: number,
  windowSeconds: number
): Promise<{ allowed: boolean; remainingSeconds: number }> {
  const pool = getPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    // Create the counter row without consuming a use. ON CONFLICT also
    // serializes the first simultaneous requests on the unique key.
    await client.query(
      `INSERT INTO user_rate_limits
         (user_id, action, window_started_at, usage_count)
       VALUES ($1, $2, CURRENT_TIMESTAMP, 0)
       ON CONFLICT (user_id, action) DO NOTHING`,
      [userId, action]
    );
    const { rows } = await client.query<UserRateLimitRow>(
      `SELECT usage_count,
              EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - window_started_at)) AS elapsed_seconds
       FROM user_rate_limits
       WHERE user_id = $1 AND action = $2
       FOR UPDATE`,
      [userId, action]
    );

    if (rows.length === 0) throw new Error('Failed to initialize user rate limit row');

    const elapsed = Math.max(0, Number(rows[0].elapsed_seconds) || 0);
    if (elapsed >= windowSeconds) {
      await client.query(
        `UPDATE user_rate_limits
         SET window_started_at = CURRENT_TIMESTAMP, usage_count = 1
         WHERE user_id = $1 AND action = $2`,
        [userId, action]
      );
      await client.query('COMMIT');
      return { allowed: true, remainingSeconds: 0 };
    }

    if (Number(rows[0].usage_count) >= maxUses) {
      await client.query('COMMIT');
      return {
        allowed: false,
        remainingSeconds: Math.max(1, windowSeconds - elapsed),
      };
    }

    await client.query(
      `UPDATE user_rate_limits
       SET usage_count = usage_count + 1
       WHERE user_id = $1 AND action = $2`,
      [userId, action]
    );
    await client.query('COMMIT');
    return { allowed: true, remainingSeconds: 0 };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// ─── Global send-rate queue (in-memory, resets on restart) ───

import { config } from '../config';

export class SendQueueFullError extends Error {
  constructor() {
    super('WhatsApp send queue is full');
    this.name = 'SendQueueFullError';
  }
}

/** Fair token bucket: callers wait for capacity instead of losing replies silently. */
export class SendRateLimiter {
  private tokens: number;
  private lastRefill = Date.now();
  private timer?: NodeJS.Timeout;
  private readonly waiting: Array<{ resolve: () => void; reject: (err: Error) => void }> = [];

  constructor(
    private readonly bucketSize: number,
    private readonly refillPerSecond: number,
    private readonly maxQueued: number
  ) {
    this.tokens = bucketSize;
  }

  acquire(): Promise<void> {
    this.refill();
    if (this.tokens >= 1 && this.waiting.length === 0) {
      this.tokens -= 1;
      return Promise.resolve();
    }
    if (this.waiting.length >= this.maxQueued) {
      logger.warn({ queued: this.waiting.length }, 'WhatsApp send queue is full');
      return Promise.reject(new SendQueueFullError());
    }
    return new Promise<void>((resolve, reject) => {
      this.waiting.push({ resolve, reject });
      this.schedule();
    });
  }

  private refill(): void {
    const now = Date.now();
    const elapsed = (now - this.lastRefill) / 1000;
    this.tokens = Math.min(this.bucketSize, this.tokens + elapsed * this.refillPerSecond);
    this.lastRefill = now;
  }

  private drain(): void {
    this.refill();
    while (this.tokens >= 1 && this.waiting.length > 0) {
      this.tokens -= 1;
      this.waiting.shift()!.resolve();
    }
    this.schedule();
  }

  private schedule(): void {
    if (this.timer || this.waiting.length === 0) return;
    const missingTokens = Math.max(0, 1 - this.tokens);
    const delayMs = Math.max(1, Math.ceil((missingTokens / this.refillPerSecond) * 1000));
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.drain();
    }, delayMs);
    this.timer.unref?.();
  }

  get queued(): number { return this.waiting.length; }
}

const sendRateLimiter = new SendRateLimiter(
  config.send.bucketSize,
  config.send.refillPerSecond,
  config.send.maxQueued
);

export function waitForSendToken(): Promise<void> {
  return sendRateLimiter.acquire();
}
