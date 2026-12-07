/**
 * Message router.
 * The central dispatcher: listens for messages, parses triggers, checks permissions
 * and cooldowns, dispatches to the right handler, and sends the reply.
 *
 * Handlers never touch the socket directly — they return a CommandResult and the
 * Router sends it. This keeps handlers unit-testable without a live connection.
 */

import { WASocket, proto, normalizeMessageContent } from '@whiskeysockets/baileys';
import { parseMessage } from './parser';
import { CommandHandler, CommandContext, CommandResult, CommandReply } from '../types';
import { isAdmin, isBotAdmin } from '../services/permission';
import {
  checkCooldown,
  recordUsage,
  waitForSendToken,
  consumeUserRateLimit,
} from '../services/rateLimit';
import { mediaQueue, MediaQueueFullError } from '../services/mediaQueue';
import { upsertUser } from '../data/repositories/userRepo';
import { upsertGroup, upsertGroupMember, getGroupSettings } from '../data/repositories/groupRepo';
import { logCommandUsage } from '../data/repositories/logRepo';
import { logger, maskJid } from '../services/logger';
import { config } from '../config';
import { consoleBridge, recordConsoleHistory, errorCategory } from '../services/consoleOperations';
import { commandQueue } from '../services/taskQueue';
import { AIRequestTiming, AIOutcome, measureAIStage } from '../services/aiTiming';
import { createMediaJob, setMediaJobStatus } from '../data/repositories/mediaJobRepo';

// Import all command handlers
import { kickHandler } from '../handlers/admin/kick';
import { promoteHandler } from '../handlers/admin/promote';
import { demoteHandler } from '../handlers/admin/demote';
import { tagAllHandler } from '../handlers/admin/tagAll';
import { deleteHandler } from '../handlers/admin/delete';
import { personalityHandler } from '../handlers/admin/personality';
import { settingsHandler } from '../handlers/admin/settings';
import { commandFeature, isFeatureEnabled, groupText, GroupLanguage } from '../services/groupSettings';
import { infoBotHandler } from '../handlers/general/infoBot';
import { infoGroupHandler } from '../handlers/general/infoGroup';
import { infoMemberHandler } from '../handlers/general/infoMember';
import { helpHandler } from '../handlers/general/help';
import { pingHandler } from '../handlers/general/ping';
import { ownerHandler } from '../handlers/general/owner';
import { privacyHandler } from '../handlers/general/privacy';
import { flipCoinHandler } from '../handlers/minigame/flipCoin';
import { diceThrowHandler } from '../handlers/minigame/diceThrow';
import { stickerToImageHandler } from '../handlers/media/stickerToImage';
import { imageToStickerHandler } from '../handlers/media/imageToSticker';
import { gifToVideoHandler } from '../handlers/media/gifToVideo';
import { videoToGifHandler } from '../handlers/media/videoToGif';
import { statusVideoHandler } from '../handlers/media/statusVideo';
import { youtubeDownloadHandler } from '../handlers/media/youtubeDownloader';
import { tiktokDownloadHandler } from '../handlers/media/tiktokDownloader';
import { instagramDownloadHandler } from '../handlers/media/instagramDownloader';
import { xDownloadHandler } from '../handlers/media/twitterDownloader';
import { aiChatHandler } from '../handlers/ai/chat';
import { forgetMeHandler } from '../handlers/ai/forgetMe';
import { rememberMeHandler } from '../handlers/ai/rememberMe';
import { pollHandler } from '../handlers/utility/poll';

/** Registry of all command handlers, keyed by command name */
const handlers = new Map<string, CommandHandler>();

/** All available handlers */
const allHandlers: CommandHandler[] = [
  kickHandler,
  promoteHandler,
  demoteHandler,
  tagAllHandler,
  deleteHandler,
  personalityHandler,
  settingsHandler,
  infoBotHandler,
  infoGroupHandler,
  infoMemberHandler,
  helpHandler,
  pingHandler,
  ownerHandler,
  privacyHandler,
  flipCoinHandler,
  diceThrowHandler,
  stickerToImageHandler,
  imageToStickerHandler,
  gifToVideoHandler,
  videoToGifHandler,
  statusVideoHandler,
  youtubeDownloadHandler,
  tiktokDownloadHandler,
  instagramDownloadHandler,
  xDownloadHandler,
  aiChatHandler,
  forgetMeHandler,
  rememberMeHandler,
  pollHandler,
];

// Register all handlers
for (const handler of allHandlers) {
  handlers.set(handler.name, handler);
}

// Backwards-compatible alias; hidden from help because infobot already includes uptime.
handlers.set('uptime', infoBotHandler);
handlers.set('instagram', instagramDownloadHandler);

/** Exported for the help command to enumerate all commands */
export { allHandlers };

/**
 * Extracts the text content from a Baileys message object.
 */
function extractMessageText(msg: proto.IWebMessageInfo): string {
  const m = normalizeMessageContent(msg.message);
  if (!m) return '';

  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    ''
  );
}

/** Cheap prefilter used before a message enters the bounded command queue. */
export function isActionableGroupMessage(msg: proto.IWebMessageInfo): boolean {
  const key = msg.key;
  if (!key?.remoteJid?.endsWith('@g.us') || key.fromMe || !msg.message) return false;
  const text = extractMessageText(msg);
  return Boolean(text && parseMessage(text).triggered);
}

export async function notifyCommandQueueFull(
  sock: WASocket,
  msg: proto.IWebMessageInfo,
  retryOf?: number
): Promise<void> {
  const jid = msg.key?.remoteJid;
  if (!jid) return;
  await sendReply(
    sock,
    jid,
    '⏳ Mizuki sedang menerima terlalu banyak arahan. Sila cuba semula sebentar lagi.',
    msg
  );
}

/**
 * Sends a text or media reply to the group.
 */
async function sendReply(
  sock: WASocket,
  jid: string,
  reply: CommandReply,
  quotedMsg?: proto.IWebMessageInfo,
  aiTiming?: AIRequestTiming
): Promise<void> {
  if (typeof reply === 'string' && reply.trim().length === 0) return;
  if (typeof reply !== 'string' && reply.type === 'text' && reply.text.trim().length === 0) return;

  // Wait for WhatsApp capacity instead of silently dropping the reply.
  await measureAIStage(aiTiming, 'send_queue', waitForSendToken);

  await measureAIStage(aiTiming, 'whatsapp_send', () => sendReplyPayload(sock, jid, reply, quotedMsg));
}

async function sendReplyPayload(
  sock: WASocket,
  jid: string,
  reply: CommandReply,
  quotedMsg?: proto.IWebMessageInfo
): Promise<void> {
  if (typeof reply === 'string') {
    await sock.sendMessage(jid, { text: reply }, { quoted: quotedMsg });
  } else {
    switch (reply.type) {
      case 'text':
        await sock.sendMessage(
          jid,
          { text: reply.text, mentions: reply.mentions },
          { quoted: quotedMsg }
        );
        break;
      case 'image':
        await sock.sendMessage(
          jid,
          { image: reply.buffer, caption: reply.caption, mimetype: reply.mimetype as any },
          { quoted: quotedMsg }
        );
        break;
      case 'video':
        await sock.sendMessage(
          jid,
          {
            video: reply.buffer,
            caption: reply.caption,
            mimetype: reply.mimetype as any,
            gifPlayback: reply.gifPlayback,
          },
          { quoted: quotedMsg }
        );
        break;
      case 'audio':
        await sock.sendMessage(
          jid,
          { audio: reply.buffer, mimetype: reply.mimetype as any, ptt: reply.ptt ?? false },
          { quoted: quotedMsg }
        );
        break;
      case 'sticker':
        await sock.sendMessage(
          jid,
          { sticker: reply.buffer },
          { quoted: quotedMsg }
        );
        break;
      case 'poll':
        await sock.sendMessage(
          jid,
          {
            poll: {
              name: reply.name,
              values: reply.options,
              selectableCount: reply.selectableCount,
            },
          },
          { quoted: quotedMsg }
        );
        break;
      case 'list':
        try {
          await sock.sendMessage(
            jid,
            {
              sections: reply.sections,
              buttonText: reply.buttonText,
              title: reply.title,
              footer: reply.footer,
              text: reply.text,
            } as any,
            { quoted: quotedMsg }
          );
        } catch (err) {
          logger.warn({ err }, 'Interactive command list failed; sending text fallback');
          await waitForSendToken();
          await sock.sendMessage(jid, { text: reply.fallbackText }, { quoted: quotedMsg });
        }
        break;
    }
  }
}

async function sendStatusReaction(
  sock: WASocket,
  jid: string,
  msg: proto.IWebMessageInfo,
  emoji: '⏳' | '✅' | '❌'
): Promise<void> {
  const key = msg.key;
  if (!key) return;

  try {
    await sock.sendMessage(jid, { react: { text: emoji, key } });
  } catch (err) {
    logger.warn(
      { err, messageId: key.id, group: maskJid(jid), emoji },
      'Could not send command status reaction'
    );
  }
}

/**
 * Main message handler. Called for every incoming message event.
 * This is the function you wire up to Baileys' `messages.upsert` event.
 */
export async function handleMessage(
  sock: WASocket,
  msg: proto.IWebMessageInfo,
  retryOf?: number,
  enqueuedAt = performance.now()
): Promise<void> {
  const handlingStartedAt = performance.now();
  const key = msg.key;
  if (!key) return;

  let processingReactionStarted = false;
  let language: GroupLanguage = 'ms';
  let aiTiming: AIRequestTiming | undefined;
  let aiOutcome: AIOutcome = 'failed';
  let tracked: { command: string; started: number; jobId?: number; executedSuccess?: boolean; reported?: boolean; media?: boolean } | undefined;
  const record = (success: boolean, reason?: string) => {
    if (!tracked || tracked.reported) return; tracked.reported = true;
    recordConsoleHistory({ kind: 'command', command: tracked.command, outcome: success ? 'success' : 'failed', reason, durationMs: Date.now() - tracked.started, jobId: tracked.jobId, retryOf });
    if (!success && tracked.media && tracked.jobId && !tracked.executedSuccess) { const id = tracked.jobId; consoleBridge.retainRetry(id, () => commandQueue.run(() => handleMessage(sock, msg, id))); }
  };
  try {
    // Ignore non-group messages, status broadcasts, and bot's own messages
    const remoteJid = key.remoteJid;
    if (!remoteJid || !remoteJid.endsWith('@g.us')) return;
    if (key.fromMe) return;
    if (!msg.message) return;

    const text = extractMessageText(msg);
    if (!text) return;

    // Parse the message for triggers
    const parsed = parseMessage(text);
    if (!parsed.triggered) return;
    if (parsed.command === 'ai') {
      aiTiming = new AIRequestTiming(enqueuedAt);
      aiTiming.add('command_queue', handlingStartedAt - enqueuedAt);
    }

    const senderJid = key.participant || key.remoteJid || '';
    const groupJid = remoteJid;

    // Auto-register user and group in DB (fire-and-forget style, but await for IDs)
    const pushName = msg.pushName || undefined;
    const { userId, groupId, groupSettings } = await measureAIStage(aiTiming, 'router_db', async () => {
      const userId = await upsertUser(senderJid, pushName);
      const groupId = await upsertGroup(groupJid);
      await upsertGroupMember(groupId, userId);
      return { userId, groupId, groupSettings: await getGroupSettings(groupId) };
    });
    language = groupSettings.language;

    // Find the matching handler
    const handler = handlers.get(parsed.command);
    if (!handler) {
      await sendReply(
        sock,
        groupJid,
        groupText(language,
          `❌ Arahan *${parsed.command}* tidak dikenali. Taip *${config.bot.prefix} help* untuk melihat senarai.`,
          `❌ Unknown command *${parsed.command}*. Type *${config.bot.prefix} help* to see available commands.`),
        msg
      );
      return;
    }

    const blocked = (reason: string) => {
      aiOutcome = 'blocked';
      recordConsoleHistory({ kind: 'command', command: handler.name, outcome: 'blocked', reason, durationMs: 0, retryOf });
    };
    // Gate before rate limits, media jobs or provider calls. Aliases share the same handler feature.
    const feature = commandFeature(handler);
    if (feature && !isFeatureEnabled(groupSettings, feature)) {
      blocked('feature_disabled');
      await sendReply(sock, groupJid, groupText(language,
        `⛔ Fungsi *${feature}* dimatikan dalam kumpulan ini. Admin boleh gunakan *${config.bot.prefix} settings ${feature} on*.`,
          `⛔ *${feature}* is disabled in this group. An admin can use *${config.bot.prefix} settings ${feature} on*.`), msg, aiTiming);
      return;
    }

    // Admin-only check: verify sender's LIVE admin status
    if (handler.adminOnly) {
      const senderIsAdmin = await isAdmin(sock, groupJid, senderJid);
      if (!senderIsAdmin) {
        blocked('not_admin');
        await upsertGroupMember(groupId, userId, 'member');
        await sendReply(sock, groupJid, groupText(language, '🔒 Arahan ini untuk admin kumpulan sahaja.',
          '🔒 This command is for admins only.'), msg);
        return;
      }
      await upsertGroupMember(groupId, userId, 'admin');

      // Also check if the bot itself is admin (needed for kick/promote/demote)
      const botIsAdmin = handler.requiresBotAdmin === false || await isBotAdmin(sock, groupJid);
      if (!botIsAdmin) {
        blocked('bot_not_admin');
        await sendReply(
          sock,
          groupJid,
          groupText(language, '⚠️ Mizuki perlu menjadi admin kumpulan untuk melakukan tindakan ini.',
            '⚠️ I need to be a group admin to do this. Please promote me first!'),
          msg
        );
        return;
      }
    }

    // Cooldown check
    if (handler.cooldownSeconds && handler.cooldownSeconds > 0) {
      const { onCooldown, remainingSeconds } = await checkCooldown(
        groupId,
        handler.name,
        handler.cooldownSeconds
      );
      if (onCooldown) {
        blocked('cooldown');
        const mins = Math.floor(remainingSeconds / 60);
        const secs = remainingSeconds % 60;
        const timeStr = mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
        await sendReply(
          sock,
          groupJid,
          groupText(language, `⏳ Arahan *${handler.name}* perlu menunggu. Cuba lagi dalam ${timeStr}.`,
            `⏳ Command *${handler.name}* is on cooldown. Try again in ${timeStr}.`),
          msg
        );
        return;
      }
    }

    // Persistent per-user protection for commands that explicitly opt in (AI).
    if (handler.userRateLimit) {
      const userRateLimit = handler.userRateLimit;
      const limit = await measureAIStage(aiTiming, 'rate_limit_db', () => consumeUserRateLimit(
        userId,
        handler.category,
        userRateLimit.maxUses,
        userRateLimit.windowSeconds
      ));
      if (!limit.allowed) {
        blocked('rate_limit');
        await sendReply(
          sock,
          groupJid,
          groupText(language, `⏳ Had penggunaan dicapai. Cuba lagi dalam ${limit.remainingSeconds} saat.`,
            `⏳ Usage limit reached. Try again in ${limit.remainingSeconds} seconds.`),
          msg, aiTiming
        );
        return;
      }
    }

    // Build context
    const ctx: CommandContext = {
      message: msg,
      args: parsed.isWakeWord ? parsed.args : parsed.args,
      sender: { waJid: senderJid, userId },
      group: { waGroupId: groupJid, groupId, settings: groupSettings },
      rawText: parsed.rawText,
      aiTiming,
    };

    // Attach the socket to the context for handlers that need it (admin commands)
    (ctx as any).sock = sock;

    logger.info(
      { command: handler.name, sender: maskJid(senderJid), group: maskJid(groupJid) },
      'Executing command'
    );

    tracked = { command: handler.name, started: Date.now(), media: handler.category === 'media' && Boolean(handler.mediaJobType) };
    // Status reactions are reserved for media conversion commands only.
    const usesProcessingReaction = handler.category === 'media' && handler.processingReaction === true;
    if (usesProcessingReaction) {
      processingReactionStarted = true;
      await sendStatusReaction(sock, groupJid, msg, '⏳');
    }

    // Execute the handler
    let result: CommandResult;
    let mediaJobId: number | undefined;
    if (handler.mediaJobType) {
      try {
        mediaJobId = await createMediaJob(userId, handler.mediaJobType);
        tracked.jobId = mediaJobId;
      } catch (err) {
        logger.warn({ err, jobType: handler.mediaJobType }, 'Could not create media job audit row');
      }
    }

    const executeTracked = async (): Promise<CommandResult> => {
      if (mediaJobId) {
        try { await setMediaJobStatus(mediaJobId, 'processing'); } catch (err) {
          logger.warn({ err, mediaJobId }, 'Could not mark media job as processing');
        }
      }
      try {
        const commandResult = await handler.execute(ctx);
        if (tracked) tracked.executedSuccess = commandResult.success;
        if (mediaJobId) {
          try {
            await setMediaJobStatus(mediaJobId, commandResult.success ? 'done' : 'failed');
          } catch (err) {
            logger.warn({ err, mediaJobId }, 'Could not finish media job audit row');
          }
        }
        return commandResult;
      } catch (err) {
        if (mediaJobId) {
          try { await setMediaJobStatus(mediaJobId, 'failed'); } catch {}
        }
        throw err;
      }
    };
    try {
      result = handler.category === 'media' && config.media.queueEnabled
        ? await mediaQueue.run(executeTracked)
        : await executeTracked();
    } catch (err) {
      if (!(err instanceof MediaQueueFullError)) throw err;
      if (mediaJobId) {
        try { await setMediaJobStatus(mediaJobId, 'failed'); } catch {}
      }
      result = {
        reply: groupText(language, '⏳ Mizuki sedang memproses terlalu banyak media. Cuba lagi sebentar nanti.',
          '⏳ Mizuki is processing too much media. Please try again shortly.'),
        success: false,
        error: err.message,
      };
    }

    if (!result.success) record(false, errorCategory(result.error));
    // Record cooldown if the command has one and succeeded
    if (handler.cooldownSeconds && handler.cooldownSeconds > 0 && result.success) {
      await recordUsage(groupId, handler.name);
    }

    // Carousel commands may return several media items from one post.
    const replies = Array.isArray(result.reply) ? result.reply : [result.reply];
    for (const reply of replies) {
      await sendReply(sock, groupJid, reply, msg, aiTiming);
    }

    if (usesProcessingReaction) {
      await sendStatusReaction(sock, groupJid, msg, result.success ? '✅' : '❌');
      processingReactionStarted = false;
    }

    aiOutcome = result.success ? 'success' : 'failed';
    record(result.success);
    // End response latency before the separate command-usage audit write.
    aiTiming?.finish(aiOutcome);
    // Log command usage (always, regardless of success)
    await logCommandUsage(groupId, userId, handler.name);

    if (!result.success && result.error) {
      logger.warn({ command: handler.name, error: result.error }, 'Command failed');
    }
  } catch (err) {
    aiOutcome = tracked?.executedSuccess ? 'delivery_failed' : 'failed';
    record(false, tracked?.executedSuccess ? 'delivery_failed' : errorCategory(err));
    // Top-level safety net — never let a handler crash the bot
    logger.error(
      {
        err,
        messageId: key.id,
        group: maskJid(key.remoteJid),
        sender: maskJid(key.participant),
      },
      'Unhandled error in message handler'
    );

    try {
      const jid = key.remoteJid;
      if (jid) {
        if (processingReactionStarted) {
          await sendStatusReaction(sock, jid, msg, '❌');
          processingReactionStarted = false;
        }
        await sendReply(sock, jid, groupText(language, '❌ Ada masalah berlaku. Sila cuba lagi sebentar nanti.',
          '❌ Something went wrong. Please try again later.'), msg, aiTiming);
      }
    } catch {
      // If even the error reply fails, just log and move on
    }
  } finally {
    aiTiming?.finish(aiOutcome);
  }
}
