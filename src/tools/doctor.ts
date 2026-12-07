/** Local readiness check for Mizuki's optional and required runtime capabilities. */

import { execFile } from 'child_process';
import { promises as fs } from 'fs';
import path from 'path';
import { config } from '../config';
import { closePool, testConnection } from '../data/db';

interface CheckResult { label: string; ok: boolean; detail: string }

function output(message: string): void {
  process.stdout.write(`${message}\n`);
}

async function postgresExecutable(name: 'pg_dump' | 'psql'): Promise<string> {
  const executable = process.platform === 'win32' ? `${name}.exe` : name;
  const candidates = [
    config.dbBackup.postgresBinDir && path.join(config.dbBackup.postgresBinDir, executable),
    ...[19, 18, 17, 16, 15, 14].map((version) =>
      process.platform === 'win32'
        ? path.join(`C:\\Program Files\\PostgreSQL\\${version}\\bin`, executable)
        : ''
    ),
  ].filter((candidate): candidate is string => Boolean(candidate));
  for (const candidate of candidates) {
    if (await fs.access(candidate).then(() => true, () => false)) return candidate;
  }
  return executable;
}

function checkExecutable(label: string, executable: string, args = ['--version']): Promise<CheckResult> {
  return new Promise((resolve) => {
    execFile(executable, args, { timeout: 10_000, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        resolve({ label, ok: false, detail: `${executable} tidak dapat dijalankan` });
        return;
      }
      const version = String(stdout || stderr).split(/\r?\n/, 1)[0].trim();
      resolve({ label, ok: true, detail: version || executable });
    });
  });
}

async function checkDatabase(): Promise<CheckResult> {
  try {
    await testConnection();
    return { label: 'PostgreSQL', ok: true, detail: 'sambungan database berjaya' };
  } catch (err) {
    const nested = err instanceof AggregateError
      ? [...err.errors].map((item) => item instanceof Error ? item.message : String(item)).filter(Boolean)
      : [];
    const detail = err instanceof Error && err.message.trim()
      ? err.message
      : nested.join('; ') || 'sambungan gagal';
    return { label: 'PostgreSQL', ok: false, detail };
  } finally {
    await closePool();
  }
}

async function duplicateEnvKeys(): Promise<string[]> {
  const envPath = path.resolve(process.cwd(), '.env');
  const content = await fs.readFile(envPath, 'utf8').catch(() => '');
  const counts = new Map<string, number>();

  for (const line of content.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    if (!match) continue;
    counts.set(match[1], (counts.get(match[1]) ?? 0) + 1);
  }

  return [...counts.entries()]
    .filter(([, count]) => count > 1)
    .map(([key]) => key)
    .sort();
}

async function main(): Promise<void> {
  const [pgDumpPath, psqlPath] = await Promise.all([
    postgresExecutable('pg_dump'),
    postgresExecutable('psql'),
  ]);
  const checks = await Promise.all([
    checkExecutable('FFmpeg', config.media.ffmpegPath, ['-version']),
    checkExecutable('FFprobe', config.media.ffprobePath, ['-version']),
    checkExecutable('yt-dlp', config.download.ytDlpPath),
    checkExecutable('gallery-dl', config.download.galleryDlPath),
    checkExecutable('pg_dump', pgDumpPath),
    checkExecutable('psql', psqlPath),
    checkDatabase(),
  ]);

  output(`Mizuki v${config.bot.version} — pemeriksaan runtime`);
  output(`Node.js: ${process.version}`);
  for (const check of checks) output(`${check.ok ? '✅' : '❌'} ${check.label}: ${check.detail}`);

  const authExists = await fs.access(path.resolve(process.cwd(), 'auth_state')).then(() => true, () => false);
  output(`${authExists ? '✅' : '⚠️'} Sesi WhatsApp: ${authExists ? 'folder auth_state tersedia' : 'belum dipautkan'}`);
  output(`${config.gemini.apiKey || config.openRouter.apiKey ? '✅' : '⚠️'} AI: ${
    config.gemini.apiKey || config.openRouter.apiKey ? 'sekurang-kurangnya satu provider dikonfigurasi' : 'tiada API key'
  }`);

  const duplicateKeys = await duplicateEnvKeys();
  output(`${duplicateKeys.length === 0 ? '✅' : '⚠️'} Konfigurasi .env: ${
    duplicateKeys.length === 0 ? 'tiada nama pemboleh ubah berulang' : `nama berulang: ${duplicateKeys.join(', ')}`
  }`);

  const missing = checks.filter((check) => !check.ok);
  if (missing.length > 0) {
    output('\nTetapkan laluan executable dalam .env atau pasang alat yang hilang.');
    process.exitCode = 1;
  }
}

main().catch((err) => {
  process.stderr.write(`❌ Pemeriksaan gagal: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
});
