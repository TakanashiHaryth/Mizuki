/**
 * Shared type definitions for the Mizuki bot.
 * All handler interfaces, context types, and result types live here.
 */

import { proto } from '@whiskeysockets/baileys';
import type { MediaJobType } from './data/repositories/mediaJobRepo';
import type { GroupFeature, GroupSettings } from './services/groupSettings';
import type { AIRequestTiming } from './services/aiTiming';

/** Categories that a command can belong to */
export type CommandCategory = 'admin' | 'general' | 'utility' | 'minigame' | 'media' | 'ai';

/** The context object passed to every command handler's execute() */
export interface CommandContext {
  /** Raw Baileys message object */
  message: proto.IWebMessageInfo;
  /** Parsed command arguments (everything after the command name) */
  args: string[];
  /** Info about who sent the command */
  sender: {
    waJid: string;
    userId: number;
  };
  /** Info about the group the command was sent in */
  group: {
    waGroupId: string;
    groupId: number;
    /** Loaded by the router for this group; omitted only in direct handler tests. */
    settings?: GroupSettings;
  };
  /** The full raw text of the message */
  rawText: string;
  /** Safe per-request latency collector; no chat/identity data is recorded. */
  aiTiming?: AIRequestTiming;
}

/** A media reply (image, video, sticker, etc.) */
export interface MediaReply {
  type: 'image' | 'video' | 'audio' | 'sticker';
  buffer: Buffer;
  mimetype?: string;
  caption?: string;
  /** Render an MP4 video as an auto-playing WhatsApp GIF */
  gifPlayback?: boolean;
  /** Send audio as a normal music/audio message rather than a voice note. */
  ptt?: boolean;
}

/** A text reply with optional WhatsApp mentions */
export interface TextReply {
  type: 'text';
  text: string;
  mentions?: string[];
}

/** A native WhatsApp poll reply */
export interface PollReply {
  type: 'poll';
  name: string;
  options: string[];
  selectableCount: number;
}

/** WhatsApp interactive command list with a guaranteed plain-text fallback. */
export interface ListReply {
  type: 'list';
  title: string;
  text: string;
  footer: string;
  buttonText: string;
  sections: Array<{
    title: string;
    rows: Array<{ title: string; description?: string; rowId: string }>;
  }>;
  fallbackText: string;
}

export type CommandReply = string | TextReply | MediaReply | PollReply | ListReply;

/** The result returned by every handler's execute() */
export interface CommandResult {
  /** One reply, or several media replies from a carousel post. */
  reply: CommandReply | CommandReply[];
  /** Whether the command succeeded */
  success: boolean;
  /** Internal error message (never shown to user) */
  error?: string;
}

/** The contract every command handler must implement */
export interface CommandHandler {
  /** Command name (e.g. "kick", "ping", "flipcoin") */
  name: string;
  /** Which category this command belongs to */
  category: CommandCategory;
  /** If true, only group admins can use this command */
  adminOnly: boolean;
  /** Group-level feature switch. Privacy/memory controls remain available with AI off. */
  feature?: GroupFeature;
  /** Admin command also needs the bot itself to be admin (defaults to true). */
  requiresBotAdmin?: boolean;
  /** Cooldown in seconds (omit or 0 = no cooldown) */
  cooldownSeconds?: number;
  /** Persistent per-user usage limit for expensive commands */
  userRateLimit?: {
    maxUses: number;
    windowSeconds: number;
  };
  /** Reacts with processing/success/failure status for longer-running commands. */
  processingReaction?: boolean;
  /** Persistent job category for media observability. */
  mediaJobType?: MediaJobType;
  /** Execute the command and return a result */
  execute(ctx: CommandContext): Promise<CommandResult>;
}

/** LLM adapter interface — provider-agnostic */
export interface LLMAdapter {
  chat(params: {
    systemPrompt: string;
    history: { role: 'user' | 'assistant'; content: string }[];
    userMessage: string;
    /** Applied by the provider router; adapters must forward cancellation. */
    timeoutMs?: number;
    signal?: AbortSignal;
    timing?: AIRequestTiming;
  }): Promise<string>;
}
