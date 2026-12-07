/** Selects configured AI providers in priority order and falls back on failure. */

import { LLMAdapter } from '../types';
import { config } from '../config';
import { logger } from '../services/logger';
import { geminiAdapter } from './geminiAdapter';
import { openRouterAdapter } from './openRouterAdapter';
import { isFallbackEligibleError, LLMRateLimitError, LLMTimeoutError, LLMTransientError } from './providerErrors';
import type { ProviderOutcome } from '../services/aiTiming';

export interface NamedLLMAdapter {
  name: string;
  model: string;
  adapter: LLMAdapter;
}

/** The outer deadline also covers SDK retries and adapters that fail to settle. */
async function requestWithDeadline(provider: NamedLLMAdapter, params: Parameters<LLMAdapter['chat']>[0], timeoutMs: number): Promise<string> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const error = new LLMTimeoutError();
      reject(error);
      controller.abort(error);
    }, timeoutMs);
  });
  try {
    return await Promise.race([
      Promise.resolve().then(() => provider.adapter.chat({ ...params, timeoutMs, signal: controller.signal })),
      expired,
    ]);
  } finally { clearTimeout(timer); }
}

export function createFallbackAdapter(providers: NamedLLMAdapter[], limits?: { timeoutMs: number; primaryTimeoutMs: number }): LLMAdapter {
  return {
    async chat(params): Promise<string> {
      let lastError: unknown;

      for (const [index, provider] of providers.entries()) {
        const timeoutMs = index < providers.length - 1
          ? Math.min(limits?.primaryTimeoutMs ?? config.ai.primaryTimeoutMs, limits?.timeoutMs ?? config.ai.timeoutMs)
          : limits?.timeoutMs ?? config.ai.timeoutMs;
        const started = performance.now();
        let outcome: ProviderOutcome = 'success';
        try {
          return await requestWithDeadline(provider, params, timeoutMs);
        } catch (err) {
          outcome = err instanceof LLMTimeoutError ? 'timeout' : err instanceof LLMRateLimitError ? 'rate_limit'
            : err instanceof LLMTransientError ? 'transient' : 'error';
          lastError = err;
          const canFallback = index < providers.length - 1 && isFallbackEligibleError(err);
          if (canFallback) {
            logger.warn({ provider: provider.name, traceId: params.timing?.traceId, timeoutMs }, 'AI provider failed; trying fallback');
            continue;
          }
          throw err;
        } finally {
          params.timing?.provider(provider.name, performance.now() - started, timeoutMs, outcome);
        }
      }

      throw lastError || new Error('No AI provider is configured');
    },
  };
}

export const configuredAIProviders: NamedLLMAdapter[] = [
  ...(config.gemini.apiKey
    ? [{ name: 'Gemini', model: config.gemini.model, adapter: geminiAdapter }]
    : []),
  ...(config.openRouter.apiKey && (!config.gemini.apiKey || config.openRouter.fallbackEnabled)
    ? [{ name: 'OpenRouter', model: config.openRouter.model, adapter: openRouterAdapter }]
    : []),
];

export const aiAdapter = createFallbackAdapter(configuredAIProviders);
