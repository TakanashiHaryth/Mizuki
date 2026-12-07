/**
 * Command: delete
 * Category: admin
 * Deletes a quoted group message for everyone.
 */

import { WASocket } from '@whiskeysockets/baileys';
import { CommandHandler, CommandContext, CommandResult } from '../../types';
import { logger } from '../../services/logger';
import { config } from '../../config';
import { logAdminAction } from '../../data/repositories/logRepo';
import { upsertUser } from '../../data/repositories/userRepo';
import { isBotJid } from '../../services/jid';

export const deleteHandler: CommandHandler = {
  name: 'delete',
  category: 'admin',
  adminOnly: true,

  async execute(ctx: CommandContext): Promise<CommandResult> {
    const sock = (ctx as any).sock as WASocket;
    const contextInfo = ctx.message.message?.extendedTextMessage?.contextInfo;
    const messageId = contextInfo?.stanzaId;

    if (!messageId) {
      return {
        reply: `⚠️ Reply pada mesej yang mahu dipadam dengan *${config.bot.prefix} delete*.`,
        success: false,
        error: 'No quoted message found',
      };
    }

    const participant = contextInfo?.participant;
    const fromMe = participant ? isBotJid(sock, participant) : false;

    try {
      await sock.sendMessage(ctx.group.waGroupId, {
        delete: {
          remoteJid: ctx.group.waGroupId,
          fromMe,
          id: messageId,
          participant,
        },
      });

      const targetUserId = participant ? await upsertUser(participant) : null;
      await logAdminAction(ctx.group.groupId, ctx.sender.userId, targetUserId, 'delete');

      return { reply: '✅ Mesej telah dipadam.', success: true };
    } catch (err) {
      logger.error({ err, messageId }, 'Delete message failed');
      return {
        reply:
          '❌ Gagal memadam mesej. Pastikan Mizuki ialah admin dan mesej masih boleh dipadam oleh WhatsApp.',
        success: false,
        error: String(err),
      };
    }
  },
};
