/**
 * Baileys auth state management.
 * Uses the multi-file auth state strategy — session data persists to auth_state/ on disk.
 */

import {
  useMultiFileAuthState,
  makeCacheableSignalKeyStore,
  fetchLatestBaileysVersion,
} from '@whiskeysockets/baileys';
import { logger } from '../services/logger';
import path from 'path';
import { promises as fs } from 'fs';

const AUTH_DIR = path.join(process.cwd(), 'auth_state');
let cachedVersion: Awaited<ReturnType<typeof fetchLatestBaileysVersion>> | undefined;
let versionCheckedAt = 0;

async function protectAuthStateFiles(): Promise<void> {
  // Windows ignores POSIX permission bits; keeping this directory private to
  // the bot's OS account and out of Git remains essential there.
  if (process.platform === 'win32') return;

  await fs.mkdir(AUTH_DIR, { recursive: true, mode: 0o700 });
  await fs.chmod(AUTH_DIR, 0o700);
  const entries = await fs.readdir(AUTH_DIR, { withFileTypes: true });
  await Promise.all(
    entries
      .filter((entry) => entry.isFile())
      .map((entry) => fs.chmod(path.join(AUTH_DIR, entry.name), 0o600))
  );
}

/**
 * Loads or creates auth state for the Baileys connection.
 * Returns the state and saveCreds callback required by Baileys.
 */
export async function loadAuthState() {
  await fs.mkdir(AUTH_DIR, { recursive: true });
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  await protectAuthStateFiles();

  const saveProtectedCreds = async () => {
    await saveCreds();
    await protectAuthStateFiles();
  };

  logger.info({ authDir: AUTH_DIR }, 'Auth state loaded');

  return {
    state: {
      ...state,
      keys: makeCacheableSignalKeyStore(state.keys, logger as any, undefined),
    },
    saveCreds: saveProtectedCreds,
  };
}

/**
 * Fetches the latest Baileys/WA Web version info.
 */
export async function getLatestVersion(fetchVersion = fetchLatestBaileysVersion) {
  // Avoid repeating a network lookup for every reconnect. Failed lookups remain
  // eligible for refresh, and Baileys supplies its bundled version on timeout.
  if (cachedVersion && Date.now() - versionCheckedAt < 5 * 60_000) {
    return { version: cachedVersion.version, isLatest: cachedVersion.isLatest };
  }
  const result = await fetchVersion({ timeout: 5000, signal: AbortSignal.timeout(5000) });
  const { version, isLatest } = result;
  if (isLatest) { cachedVersion = result; versionCheckedAt = Date.now(); }
  logger.info({ version, isLatest }, 'WhatsApp Web version info');
  return { version, isLatest };
}
