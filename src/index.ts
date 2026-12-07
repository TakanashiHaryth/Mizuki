/**
 * Mizuki WhatsApp Bot — Entry Point
 *
 * Bootstraps the Baileys connection, wires up event listeners for messages and
 * group participant changes, connects to PostgreSQL, and starts the message router.
 */

import makeWASocket, { WASocket } from '@whiskeysockets/baileys';
import qrcode from 'qrcode-terminal';
import { loadAuthState, getLatestVersion } from './connection/session';
import { handleDisconnect, resetBackoff } from './connection/reconnect';
import { handleMessage, isActionableGroupMessage, notifyCommandQueueFull } from './router/router';
import { testConnection } from './data/db';
import { upsertUser } from './data/repositories/userRepo';
import { configuredAIProviders } from './llm/aiAdapter';
import { upsertGroup, upsertGroupMember, removeGroupMember } from './data/repositories/groupRepo';
import { logger, maskJid } from './services/logger';
import { config } from './config';
import { pruneOldLogs } from './data/repositories/logRepo';
import { botInstanceLock } from './services/singleInstance';
import { commandQueue, WorkQueueFullError } from './services/taskQueue';
import { ConsoleRuntime } from './services/consoleRuntime';
import { consoleBridge } from './services/consoleOperations';
import { mediaQueue } from './services/mediaQueue';

/** The active Baileys socket */
let sock: WASocket;
let shuttingDown = false;
const consoleRuntime = new ConsoleRuntime(() => ({ active: commandQueue.active, queued: commandQueue.queued }));

/**
 * Creates and starts the WhatsApp connection.
 */
async function startBot(): Promise<void> {
  consoleRuntime.setConnection('connecting');
  logger.info('🚀 Starting Mizuki Bot...');

  // Test DB connection first — fail fast if PostgreSQL is unavailable.
  try {
    await testConnection();
  } catch (err) {
    consoleRuntime.event('database_unavailable');
    logger.error({ err }, 'Failed to connect to PostgreSQL. Check DATABASE_URL or PG settings.');
    throw err;
  }

  try {
    const deletedRows = await pruneOldLogs(config.privacy.logRetentionDays);
    if (deletedRows > 0) {
      logger.info({ deletedRows }, 'Expired audit-log rows removed');
    }
  } catch (err) {
    // Log cleanup should not prevent WhatsApp from connecting.
    logger.warn({ err }, 'Could not prune expired audit logs');
  }

  // Load auth state (or create fresh for first-time QR scan)
  const { state, saveCreds } = await loadAuthState();
  const { version } = await getLatestVersion();

  // Create the Baileys socket
  sock = makeWASocket({
    version,
    auth: state,
    logger: logger as any,
    browser: ['Mizuki Bot', 'Chrome', config.bot.version],
    generateHighQualityLinkPreview: false,
    syncFullHistory: false,
  });

  // ─── Connection state events ───

  sock.ev.on('connection.update', (update: any) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      consoleRuntime.event('pairing_required');
      qrcode.generate(qr, { small: true });
      logger.info('📱 Scan the QR code above with WhatsApp to connect!');
    }

    if (connection === 'open') {
      consoleRuntime.setConnection('connected');
      logger.info('✅ Connected to WhatsApp successfully!');
      resetBackoff();
    }

    if (connection === 'close') {
      consoleRuntime.setConnection('disconnected');
      if (shuttingDown) return;
      const shouldReconnect = handleDisconnect(lastDisconnect, startBot);
      if (!shouldReconnect) {
        logger.error('💀 Session is dead. Delete auth_state/ folder and restart to re-scan QR.');
        void shutdown('SESSION_EXPIRED', 2);
      }
    }
  });

  // ─── Save credentials on update ───

  sock.ev.on('creds.update', saveCreds);

  // ─── Message handling ───

  sock.ev.on('messages.upsert', (upsert: any) => {
    // Only process new messages (not history sync)
    if (upsert.type !== 'notify') return;

    for (const msg of upsert.messages) {
      if (!isActionableGroupMessage(msg)) continue;
      // Bounded parallel processing keeps the socket responsive without
      // allowing a message burst to exhaust DB/API connections.
      const enqueuedAt = performance.now();
      void commandQueue.run(() => handleMessage(sock, msg, undefined, enqueuedAt)).catch((err) => {
        if (err instanceof WorkQueueFullError) {
          consoleRuntime.event('queue_full');
          logger.warn(
            { queued: commandQueue.queued, active: commandQueue.active },
            'Incoming command rejected because the command queue is full'
          );
          void notifyCommandQueueFull(sock, msg).catch((sendErr) => {
            logger.warn({ err: sendErr }, 'Could not send busy-queue notification');
          });
          return;
        }
        consoleRuntime.event('task_failed');
        logger.error({ err }, 'Unhandled message task failure');
      });
    }
  });

  // ─── Group participant updates (auto-register members) ───

  sock.ev.on('group-participants.update', async (update: any) => {
    try {
      const groupId = await upsertGroup(update.id);

      for (const participant of update.participants) {
        const userId = await upsertUser(participant);

        switch (update.action) {
          case 'add':
            await upsertGroupMember(groupId, userId, 'member');
            logger.info({ participant: maskJid(participant), group: maskJid(update.id) }, 'Member joined group');
            break;

          case 'remove':
            await removeGroupMember(groupId, userId);
            logger.info({ participant: maskJid(participant), group: maskJid(update.id) }, 'Member left/removed from group');
            break;

          case 'promote':
            await upsertGroupMember(groupId, userId, 'admin');
            logger.info({ participant: maskJid(participant), group: maskJid(update.id) }, 'Member promoted to admin');
            break;

          case 'demote':
            await upsertGroupMember(groupId, userId, 'member');
            logger.info({ participant: maskJid(participant), group: maskJid(update.id) }, 'Admin demoted to member');
            break;
        }
      }
    } catch (err) {
      logger.error(
        {
          err,
          action: update.action,
          group: maskJid(update.id),
          participants: update.participants.map(maskJid),
        },
        'Failed to process group participant update'
      );
    }
  });

  logger.info(`🤖 Mizuki Bot v${config.bot.version} initialized; waiting for WhatsApp connection`);
  logger.info(`📝 Prefix: "${config.bot.prefix}" | Wake-word: "${config.bot.wakeWord}"`);
  const aiModels = configuredAIProviders.map(({ name, model }) => `${name}: ${model}`).join(' -> ');
  logger.info(`🧠 AI Model: ${aiModels || 'not configured'} | Memory window: ${config.bot.memoryWindow} exchanges`);
}

// ─── Graceful shutdown ───

async function shutdown(signal: string, exitCode = 0): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  resetBackoff();
  logger.info({ signal }, 'Shutting down Mizuki Bot...');
  await consoleBridge.stop();
  await consoleRuntime.stop();
  try {
    sock?.end(undefined);
    const { closePool } = await import('./data/db');
    await closePool();
  } catch {}
  process.exit(exitCode);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('message', (message) => {
  if (message === 'shutdown') void shutdown('WATCH_RELOAD');
});
process.on('exit', () => {
  try { botInstanceLock.release(); } catch {}
});

// ─── Start! ───

try {
  botInstanceLock.acquire();
  consoleRuntime.start();
} catch (err) {
  logger.error({ err }, 'Mizuki startup blocked to protect the WhatsApp session');
  process.exit(1);
}

consoleBridge.start({ pause: () => commandQueue.pause(), resume: () => commandQueue.resume(), paused: () => commandQueue.paused,
  busy: () => commandQueue.active + commandQueue.queued + mediaQueue.active + mediaQueue.queued, canRetry: () => commandQueue.canAccept,
  managed: process.env.MIZUKI_CONSOLE_MANAGED === '1' && typeof process.send === 'function', restart: () => { process.send?.('console-restart'); }
}).then(() => startBot()).catch(async (err) => {
  consoleRuntime.event('startup_failed');
  logger.error({ err }, 'Fatal error during startup');
  await consoleBridge.stop();
  await consoleRuntime.stop();
  process.exit(1);
});
