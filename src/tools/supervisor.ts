import { spawn, execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { config } from '../config';
import { SingleInstanceLock } from '../services/singleInstance';
import { RotatingLog } from '../services/rotatingLog';
import { isPairedSession } from '../services/sessionReadiness';
import { SourceWatcher } from '../services/sourceWatcher';

const workspace = path.resolve(__dirname, '../..');
process.chdir(workspace);
const backupMode = process.argv.includes('--backup');
const lock = new SingleInstanceLock(path.join(workspace, backupMode ? '.mizuki-backup.lock' : '.mizuki-supervisor.lock'));
const log = new RotatingLog(path.resolve(workspace, config.log.directory,
  backupMode ? 'backup.log' : 'bot.log'), config.log.maxFileSizeMB * 1024 * 1024, config.log.archives);
let child: ReturnType<typeof spawn> | undefined;
let stopping = false;
let restartTimer: NodeJS.Timeout | undefined;
let retryDelay = 2000;
let watcher: SourceWatcher | undefined;
let reloading = false;

function event(message: string): void {
  log.write(`${new Date().toISOString()} ${message}\n`);
}

function hasSession(): boolean {
  try {
    const credentials = JSON.parse(fs.readFileSync(path.join(workspace, 'auth_state/creds.json'), 'utf8'));
    return isPairedSession(credentials);
  } catch { return false; }
}

function start(): void {
  if (!backupMode && !hasSession()) {
    event('Sesi WhatsApp tiada atau tamat. Pair dahulu dengan npm start.');
    process.exitCode = 2;
    watcher?.stop();
    return;
  }
  const startedAt = Date.now();
  const entry = backupMode ? 'tools/database.js' : 'index.js';
  child = spawn(process.execPath, [path.join(workspace, 'dist', entry), ...(backupMode ? ['backup'] : [])], {
    cwd: workspace, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: { ...process.env, NODE_ENV: 'production', MIZUKI_CONSOLE_MANAGED: '1' },
  });
  event(`Proses ${backupMode ? 'backup' : 'bot'} dimulakan (PID ${child.pid ?? 'unknown'}).`);
  child.stdout?.on('data', (data: Buffer) => log.write(data));
  child.stderr?.on('data', (data: Buffer) => log.write(data));
  child.on('message', (message) => {
    if (message !== 'console-restart' || backupMode || stopping || reloading) return;
    reloading = true;
    if (restartTimer) clearTimeout(restartTimer);
    void stopChild().then(() => { if (!stopping) start(); }).catch(() => event('Console restart failed.')).finally(() => { reloading = false; });
  });
  child.on('error', (err) => event(`Proses gagal dimulakan: ${err.message}`));
  child.on('close', (code, signal) => {
    child = undefined;
    event(`Proses berhenti: exit=${code}, signal=${signal}.`);
    if (stopping || reloading) return;
    if (backupMode || code === 0 || code === 2) {
      process.exitCode = code ?? 1;
      watcher?.stop();
      return;
    }
    if (Date.now() - startedAt >= 60_000) retryDelay = 2000;
    event(`Cuba semula dalam ${retryDelay / 1000} saat.`);
    restartTimer = setTimeout(start, retryDelay);
    retryDelay = Math.min(retryDelay * 2, 15_000);
  });
}

async function stopChild(): Promise<void> {
  const current = child;
  if (!current?.pid) return;
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      if (process.platform === 'win32') {
        execFile('taskkill.exe', ['/PID', String(current.pid), '/T', '/F'], { windowsHide: true },
          (err) => { if (err && current.exitCode === null) reject(err); });
      } else current.kill('SIGKILL');
    }, 15_000);
    current.once('close', () => { clearTimeout(timeout); resolve(); });
    if (current.connected) current.send('shutdown', () => {});
    else current.kill('SIGTERM');
  });
}

async function applyBuild(directory: string): Promise<void> {
  if (stopping) return;
  reloading = true;
  if (restartTimer) clearTimeout(restartTimer);
  const live = path.join(workspace, 'dist');
  const previous = path.join(workspace, '.mizuki-build', `previous-${Date.now()}`);
  let moved = false;
  try {
    await stopChild();
    if (stopping) return;
    fs.renameSync(live, previous);
    moved = true;
    try { fs.renameSync(directory, live); }
    catch (err) { fs.renameSync(previous, live); moved = false; throw err; }
  } finally {
    reloading = false;
    if (!stopping && !child) start();
    if (moved && path.dirname(previous) === path.join(workspace, '.mizuki-build')) {
      try { fs.rmSync(previous, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); }
      catch (err) { event(`Build lama tidak dapat dibersihkan: ${String(err)}`); }
    }
  }
}

function stop(): void {
  if (stopping) return;
  stopping = true;
  watcher?.stop();
  if (restartTimer) clearTimeout(restartTimer);
  if (!child?.pid) return;
  const pid = child.pid;
  if (process.platform === 'win32') {
    // End only the child tree owned by this supervisor, including active media tools.
    execFile('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => {});
  } else {
    child.kill('SIGTERM');
  }
}

process.on('SIGINT', stop);
process.on('SIGTERM', stop);
process.on('exit', () => lock.release());

try {
  lock.acquire();
  if (!backupMode) {
    const botLock = path.join(workspace, '.mizuki.lock');
    if (fs.existsSync(botLock)) {
      const pid = Number(fs.readFileSync(botLock, 'utf8'));
      if (Number.isInteger(pid) && pid > 0) {
        let running = false;
        try { process.kill(pid, 0); running = true; }
        catch (err) { running = (err as NodeJS.ErrnoException).code === 'EPERM'; }
        if (running) throw new Error('Mizuki sudah berjalan; hentikan proses manual dahulu.');
      }
    }
  }
  if (!backupMode && config.operations.watchEnabled && hasSession() && fs.existsSync(path.join(workspace, 'src'))) {
    watcher = new SourceWatcher(workspace, applyBuild, event);
    watcher.start();
  }
  start();
} catch (err) {
  event(err instanceof Error ? err.message : String(err));
  watcher?.stop();
  process.exitCode = 1;
}
