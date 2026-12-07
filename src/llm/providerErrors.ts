/** Stable errors shared by every configured AI provider. */
export class LLMRateLimitError extends Error {
  constructor() {
    super('AI provider rate limit reached');
    this.name = 'LLMRateLimitError';
  }
}

export class LLMTimeoutError extends Error {
  constructor() {
    super('AI provider request timed out or was cancelled');
    this.name = 'LLMTimeoutError';
  }
}

export class LLMTransientError extends Error {
  constructor() {
    super('AI provider is temporarily unavailable');
    this.name = 'LLMTransientError';
  }
}

export function isFallbackEligibleError(err: unknown): boolean {
  return err instanceof LLMRateLimitError ||
    err instanceof LLMTimeoutError ||
    err instanceof LLMTransientError;
}

/** Converts common provider failures into errors the chat handler understands. */
export function classifyProviderError(err: any): Error {
  const message = String(err?.message || err || 'Unknown AI provider error');
  if (err?.status === 429 || err?.code === 429 || message.includes('429')) {
    return new LLMRateLimitError();
  }

  if (
    err?.status === 499 ||
    err?.code === 499 ||
    err?.name === 'AbortError' ||
    err?.name === 'TimeoutError' ||
    /operation was cancelled|\bcancelled\b|\bcanceled\b|timed?\s*out/i.test(message)
  ) {
    return new LLMTimeoutError();
  }

  const status = Number(err?.status ?? err?.code);
  const code = String(err?.code || '').toUpperCase();
  if (
    (Number.isFinite(status) && status >= 500 && status <= 599) ||
    ['ECONNRESET', 'ECONNREFUSED', 'EAI_AGAIN', 'ENETUNREACH', 'ETIMEDOUT'].includes(code) ||
    /temporarily unavailable|service unavailable|network error|fetch failed/i.test(message)
  ) {
    return new LLMTransientError();
  }

  return err instanceof Error ? err : new Error(message);
}
