import type { CommandHandler } from '../types';

export type GroupLanguage = 'ms' | 'en';
export type GroupFeature = 'ai' | 'download' | 'minigame';
export type GroupSettingKey = GroupFeature | 'language';

export interface GroupSettings {
  aiEnabled: boolean;
  downloadEnabled: boolean;
  minigameEnabled: boolean;
  language: GroupLanguage;
}

export const DEFAULT_GROUP_SETTINGS: Readonly<GroupSettings> = Object.freeze({
  aiEnabled: true, downloadEnabled: true, minigameEnabled: true, language: 'ms',
});

export function commandFeature(handler: CommandHandler): GroupFeature | undefined {
  return handler.feature ?? (handler.category === 'minigame' ? 'minigame' : undefined);
}

export function isFeatureEnabled(settings: GroupSettings, feature: GroupFeature): boolean {
  return ({ ai: settings.aiEnabled, download: settings.downloadEnabled,
    minigame: settings.minigameEnabled })[feature];
}

export function groupText(language: GroupLanguage, malay: string, english: string): string {
  return language === 'en' ? english : malay;
}
