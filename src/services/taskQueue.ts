/** Bounded queues used to keep message bursts from exhausting the process. */

import { config } from '../config';

export class WorkQueueFullError extends Error {
  constructor() {
    super('Command work queue is full');
    this.name = 'WorkQueueFullError';
  }
}

export class WorkQueue {
  private activeJobs = 0;
  private isPaused = false;
  private readonly waiting: Array<() => void> = [];

  constructor(
    private readonly maxConcurrent: number,
    private readonly maxQueued: number
  ) {
    if (maxConcurrent < 1 || maxQueued < 1) throw new Error('Invalid command queue limits');
  }

  run<T>(task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = () => {
        this.activeJobs += 1;
        let work: Promise<T>; try { work = task(); } catch (error) { work = Promise.reject(error); }
        work.then(resolve, reject).finally(() => {
          this.activeJobs -= 1;
          this.drain();
        });
      };

      if (!this.isPaused && this.activeJobs < this.maxConcurrent) return start();
      if (this.waiting.length >= this.maxQueued) return reject(new WorkQueueFullError());
      this.waiting.push(start);
    });
  }

  get active(): number { return this.activeJobs; }
  get queued(): number { return this.waiting.length; }
  get paused(): boolean { return this.isPaused; }
  get canAccept(): boolean { return (!this.isPaused && this.activeJobs < this.maxConcurrent) || this.waiting.length < this.maxQueued; }
  pause(): void { this.isPaused = true; }
  resume(): void { this.isPaused = false; this.drain(); }
  private drain(): void { while (!this.isPaused && this.activeJobs < this.maxConcurrent && this.waiting.length) this.waiting.shift()!(); }
}

/** Serializes work for one identity while allowing different identities in parallel. */
export class KeyedSerialQueue {
  private readonly tails = new Map<string, Promise<unknown>>();

  run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) || Promise.resolve();
    const current = previous.catch(() => undefined).then(task);
    this.tails.set(key, current);
    void current.finally(() => {
      if (this.tails.get(key) === current) this.tails.delete(key);
    }).catch(() => undefined);
    return current;
  }
}

export const commandQueue = new WorkQueue(
  config.commands.maxConcurrent,
  config.commands.maxQueued
);
