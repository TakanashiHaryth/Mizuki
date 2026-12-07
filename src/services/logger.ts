/**
 * Structured JSON logger using pino.
 * All modules import this singleton — never use console.log directly.
 */

import pino from 'pino';
import { config } from '../config';

function redactKnownSecrets(value: unknown): string {
  let text = String(value ?? '');
  const secrets = [
    config.gemini.apiKey,
    config.openRouter.apiKey,
    config.db.password,
    config.db.connectionString,
    config.download.socialKitApiKey,
  ].filter((secret) => secret.length >= 4);
  for (const secret of secrets) text = text.split(secret).join('[REDACTED]');
  return text;
}

export const logger = pino({
  level: config.log.level,
  redact: {
    paths: [
      'password', '*.password', 'apiKey', '*.apiKey', 'token', '*.token',
      'authorization', '*.authorization', 'headers.authorization', 'req.headers.authorization',
      'DATABASE_URL', 'PGPASSWORD', 'GEMINI_API_KEY', 'OPENROUTER_API_KEY', 'SOCIALKIT_API_KEY',
    ],
    censor: '[REDACTED]',
  },
  transport:
    process.env.NODE_ENV !== 'production'
      ? { target: 'pino/file', options: { destination: 1 } }
      : undefined,
  formatters: {
    bindings: (bindings) => ({
      pid: bindings.pid,
      host: bindings.hostname,
    }),
  },
  serializers: {
    err: (value) => {
      const serialized = pino.stdSerializers.err(value);
      return {
        ...serialized,
        message: redactKnownSecrets(serialized.message),
        stack: redactKnownSecrets(serialized.stack),
      };
    },
  },
  timestamp: pino.stdTimeFunctions.isoTime,
});

/** Masks a WhatsApp user/group identifier before it reaches console logs. */
export function maskJid(jid: string | null | undefined): string {
  if (!jid) return 'unknown';
  const [local, domain] = jid.split('@');
  const visible = local.slice(0, Math.min(4, local.length));
  return `${visible}***${domain ? `@${domain}` : ''}`;
}
