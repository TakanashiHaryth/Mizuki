/**
 * Command: kick
 * Category: admin
 * Admin-only: yes
 * Removes a target member from the group.
 */

import { CommandHandler, CommandResult, CommandContext } from '../../types';
import { logAdminAction } from '../../data/repositories/logRepo';
import { upsertUser } from '../../data/repositories/userRepo';
import { removeGroupMember } from '../../data/repositories/groupRepo';
import { logger, maskJid } from '../../services/logger';
import { WASocket } from '@whiskeysockets/baileys';
import { config } from '../../config';
import { canonicalParticipantJid, findParticipant, isBotJid, jidsMatch } from '../../services/jid';

export const kickHandler: CommandHandler = {
  name: 'kick',
  category: 'admin',
  adminOnly: true,

  async execute(ctx: CommandContext): Promise<CommandResult> {
    const sock = (ctx as any).sock as WASocket;

    // Resolve target JID from mentions or quoted message
    const msg = ctx.message;
    const mentionedJids =
      msg.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
    const quotedParticipant =
      msg.message?.extendedTextMessage?.contextInfo?.participant;

    const requestedTarget = mentionedJids[0] || quotedParticipant;

    if (!requestedTarget) {
      return {
        reply: `⚠️ Please mention or reply to the member you want to kick.\nUsage: *${config.bot.prefix} kick @member*`,
        success: false,
        error: 'No target specified',
      };
    }

    try {
      const metadata = await sock.groupMetadata(ctx.group.waGroupId);
      const participant = findParticipant(metadata.participants, requestedTarget);
      if (!participant) {
        return { reply: '⚠️ Ahli tersebut tidak ditemui dalam kumpulan ini.', success: false };
      }
      const targetJid = participant.id;
      if (isBotJid(sock, targetJid)) {
        return { reply: '😅 Mizuki tidak boleh mengeluarkan diri sendiri.', success: false };
      }
      if (jidsMatch(ctx.sender.waJid, targetJid)) {
        return { reply: '⚠️ Anda tidak boleh menggunakan command kick pada diri sendiri.', success: false };
      }

      await sock.groupParticipantsUpdate(ctx.group.waGroupId, [targetJid], 'remove');

      // Log the admin action
      const targetUserId = await upsertUser(canonicalParticipantJid(participant));
      await logAdminAction(ctx.group.groupId, ctx.sender.userId, targetUserId, 'kick');
      await removeGroupMember(ctx.group.groupId, targetUserId);

      return { reply: `✅ Member has been removed from the group.`, success: true };
    } catch (err) {
      logger.error({ err, target: maskJid(requestedTarget) }, 'Kick failed');
      return {
        reply: '❌ Failed to kick the member. They might be an admin or I lack permissions.',
        success: false,
        error: String(err),
      };
    }
  },
};
