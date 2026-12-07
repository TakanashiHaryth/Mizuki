/** Re-enables per-user, per-group AI memory after forgetme. */

import { CommandContext, CommandHandler, CommandResult } from '../../types';
import { setMemoryOptOut } from '../../data/repositories/userRepo';
import { logger } from '../../services/logger';

export const rememberMeHandler: CommandHandler = {
  name: 'rememberme',
  category: 'ai',
  adminOnly: false,

  async execute(ctx: CommandContext): Promise<CommandResult> {
    try {
      await setMemoryOptOut(ctx.sender.userId, false);
      return {
        reply: '✅ Memori AI telah dihidupkan semula. Mizuki akan mengingati perbualan baharu mengikut kumpulan; sejarah lama yang dipadam tidak boleh dipulihkan.',
        success: true,
      };
    } catch (err) {
      logger.error({ err }, 'RememberMe failed');
      return {
        reply: '❌ Tetapan memori anda tidak dapat diubah sekarang. Sila cuba lagi.',
        success: false,
        error: String(err),
      };
    }
  },
};
