import { CommandContext, CommandHandler, CommandResult } from '../../types';
import { config } from '../../config';
import { getGroupSettings, setGroupSetting } from '../../data/repositories/groupRepo';
import { GroupSettings, GroupSettingKey, GroupLanguage, groupText } from '../../services/groupSettings';
import { logger } from '../../services/logger';

function renderSettings(settings: GroupSettings): string {
  const english = settings.language === 'en';
  const state = (enabled: boolean) => enabled ? 'ON ✅' : 'OFF ⛔';
  const prefix = `${config.bot.prefix} settings`;
  return [
    english ? '⚙️ *Mizuki group settings*' : '⚙️ *Tetapan kumpulan Mizuki*',
    `AI: ${state(settings.aiEnabled)}`,
    `Downloader: ${state(settings.downloadEnabled)}`,
    `Minigame: ${state(settings.minigameEnabled)}`,
    `${english ? 'Language' : 'Bahasa'}: ${settings.language === 'ms' ? 'Bahasa Melayu (ms)' : 'English (en)'}`,
    '', `${prefix} ai on|off`, `${prefix} download on|off`, `${prefix} minigame on|off`,
    `${prefix} language ms|en`, '',
    english ? 'Only group admins can change settings. Changes apply to new commands in this group.'
      : 'Hanya admin kumpulan boleh ubah tetapan. Perubahan terpakai pada arahan baharu dalam kumpulan ini.',
  ].join('\n');
}

export const settingsHandler: CommandHandler = {
  name: 'settings', category: 'admin', adminOnly: true, requiresBotAdmin: false,
  async execute(ctx: CommandContext): Promise<CommandResult> {
    let language: GroupLanguage = ctx.group.settings?.language ?? 'ms';
    try {
      if (ctx.args.length === 0 || (ctx.args.length === 1 && ctx.args[0].toLowerCase() === 'show')) {
        return { reply: renderSettings(await getGroupSettings(ctx.group.groupId)), success: true };
      }
      const keyInput = ctx.args[0].toLowerCase();
      const key = (keyInput === 'downloader' ? 'download' : keyInput) as GroupSettingKey;
      const input = ctx.args[1]?.toLowerCase();
      const validKey = ['ai', 'download', 'minigame', 'language'].includes(key);
      const validValue = key === 'language' ? ['ms', 'en'].includes(input) : ['on', 'off'].includes(input);
      if (ctx.args.length !== 2 || !validKey || !validValue) {
        return { reply: groupText(language,
          `⚠️ Tetapan tidak sah. Gunakan *${config.bot.prefix} settings* untuk melihat pilihan.`,
          `⚠️ Invalid setting. Use *${config.bot.prefix} settings* to see available options.`),
          success: false, error: 'Invalid group settings input' };
      }
      const value = key === 'language' ? input as GroupLanguage : input === 'on';
      const updated = await setGroupSetting(ctx.group.groupId, ctx.sender.userId, key, value);
      language = updated.language;
      return { reply: groupText(language, '✅ Tetapan disimpan untuk kumpulan ini sahaja.',
        '✅ Settings saved for this group only.') + '\n\n' + renderSettings(updated), success: true };
    } catch (err) {
      logger.error({ err, groupId: ctx.group.groupId }, 'Group settings update failed');
      return { reply: groupText(language, '❌ Tetapan gagal dibaca atau disimpan. Cuba lagi sebentar nanti.',
        '❌ Could not read or save settings. Please try again shortly.'), success: false, error: String(err) };
    }
  },
};
