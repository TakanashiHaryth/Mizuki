/** Freeform AI chat with per-user, per-group rolling memory. */

import { CommandHandler, CommandResult, CommandContext } from '../../types';
import { aiAdapter, configuredAIProviders } from '../../llm/aiAdapter';
import { LLMRateLimitError, LLMTimeoutError, LLMTransientError } from '../../llm/providerErrors';
import { loadMemory, addMemoryExchange, pruneMemory } from '../../data/repositories/memoryRepo';
import { isMemoryOptedOut } from '../../data/repositories/userRepo';
import { config } from '../../config';
import { logger } from '../../services/logger';
import { getGroupPersonalityContext } from '../../data/repositories/groupRepo';
import { buildMizukiSystemPrompt } from '../../services/personality';
import { KeyedSerialQueue } from '../../services/taskQueue';
import { groupText } from '../../services/groupSettings';
import { measureAIStage } from '../../services/aiTiming';

const aiChatQueue = new KeyedSerialQueue();

export const aiChatHandler: CommandHandler = {
  name: 'ai',
  category: 'ai',
  adminOnly: false,
  feature: 'ai',
  userRateLimit: config.rateLimits.ai,

  async execute(ctx: CommandContext): Promise<CommandResult> {
    const language = ctx.group.settings?.language ?? 'ms';
    const userMessage = ctx.args.join(' ').trim();

    if (!userMessage) {
      return {
        reply: groupText(language,
          `💬 Hai! Tanya Mizuki apa-apa dengan *Mizuki, [soalan]* atau *${config.bot.prefix} ai [soalan]*.`,
          `💬 Hi! Ask Mizuki with *Mizuki, [question]* or *${config.bot.prefix} ai [question]*.`),
        success: true,
      };
    }

    if (configuredAIProviders.length === 0) {
      return {
        reply: groupText(language,
          '⚠️ Fungsi AI belum dikonfigurasi. Admin perlu menetapkan GEMINI_API_KEY atau OPENROUTER_API_KEY.',
          '⚠️ AI is not configured. The bot owner needs to set GEMINI_API_KEY or OPENROUTER_API_KEY.'),
        success: false,
        error: 'Missing AI provider API key',
      };
    }

    try {
      const queueKey = `${ctx.group.groupId}:${ctx.sender.userId}`;
      const queuedAt = performance.now();
      return await aiChatQueue.run(queueKey, async () => {
        ctx.aiTiming?.add('ai_queue', performance.now() - queuedAt);
        const [optedOut, personalityContext] = await measureAIStage(ctx.aiTiming, 'context_db', () => Promise.all([
          isMemoryOptedOut(ctx.sender.userId),
          getGroupPersonalityContext(ctx.group.groupId),
        ]));
        let history: { role: 'user' | 'assistant'; content: string }[] = [];

        if (!optedOut) {
          const memRows = await measureAIStage(ctx.aiTiming, 'memory_load', () => loadMemory(ctx.sender.userId, ctx.group.groupId, personalityContext.revision));
          history = memRows.map((row) => ({ role: row.role, content: row.content }));
        }

        const response = await aiAdapter.chat({
          systemPrompt: buildMizukiSystemPrompt(personalityContext.personality, language),
          history,
          userMessage,
          timing: ctx.aiTiming,
        });

        if (!optedOut) {
          try {
            await measureAIStage(ctx.aiTiming, 'memory_save', () => addMemoryExchange(ctx.sender.userId, ctx.group.groupId, userMessage, response, personalityContext.revision));
            await measureAIStage(ctx.aiTiming, 'memory_prune', () => pruneMemory(ctx.sender.userId, ctx.group.groupId, personalityContext.revision));
          } catch (err) {
            logger.warn({ err }, 'AI reply succeeded but conversation memory could not be saved');
          }
        }

        return { reply: response, success: true };
      });
    } catch (err) {
      if (err instanceof LLMRateLimitError) {
        return {
          reply: groupText(language, 'Mizuki agak sibuk sekarang 😅 Penyedia AI mencapai had. Cuba lagi sebentar nanti.',
            'Mizuki is busy 😅 The AI provider has reached its limit. Please try again shortly.'),
          success: false,
          error: err.message,
        };
      }

      if (err instanceof LLMTimeoutError) {
        return {
          reply: groupText(language, 'Penyedia AI mengambil masa terlalu lama untuk menjawab. Cuba sekali lagi sebentar nanti.',
            'The AI provider took too long to reply. Please try again shortly.'),
          success: false,
          error: err.message,
        };
      }

      if (err instanceof LLMTransientError) {
        return {
          reply: groupText(language, 'Penyedia AI sedang mengalami gangguan sementara. Cuba lagi sebentar nanti.',
            'The AI provider is temporarily unavailable. Please try again shortly.'),
          success: false,
          error: err.message,
        };
      }

      logger.error({ err }, 'AI chat failed');
      return {
        reply: groupText(language, '❌ Mizuki menghadapi masalah untuk menjawab. Cuba lagi sebentar nanti.',
          '❌ Mizuki could not answer. Please try again shortly.'),
        success: false,
        error: String(err),
      };
    }
  },
};
