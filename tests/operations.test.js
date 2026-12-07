const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execute = promisify(execFile);
const { config } = require('../dist/config');
const { gifToVideo, prepareStatusVideo, videoToAnimatedSticker } = require('../dist/media/videoProcessor');
const { RotatingLog } = require('../dist/services/rotatingLog');
const { createHash } = require('node:crypto');
const { isPairedSession } = require('../dist/services/sessionReadiness');
const { SourceWatcher } = require('../dist/services/sourceWatcher');

test('session readiness recognizes QR pairing without accepting incomplete phone-code pairing', () => {
  assert.equal(isPairedSession({ registered: false,
    me: { id: '60123456789:2@s.whatsapp.net' },
    account: { accountSignature: { type: 'Buffer', data: 'signed' } },
  }), true);
  assert.equal(isPairedSession({ registered: false, me: { id: '60123456789@s.whatsapp.net' } }), false);
  assert.equal(isPairedSession({ registered: false }), false);
  assert.equal(isPairedSession(null), false);
  assert.equal(isPairedSession({ registered: true }), true);
});

test('real media converts GIF, remuxes MP4, transcodes WebM and encodes animated WebP', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mizuki-media-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  async function generate(name, args) {
    const destination = path.join(directory, name);
    await execute(config.media.ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'testsrc2=size=64x64:rate=4', '-t', '1', ...args, destination],
      { timeout: 30000, windowsHide: true });
    return fs.readFileSync(destination);
  }
  async function probe(buffer, name) {
    const filename = path.join(directory, name);
    fs.writeFileSync(filename, buffer);
    const { stdout } = await execute(config.media.ffprobePath,
      ['-v', 'error', '-show_streams', '-of', 'json', filename], { timeout: 30000, windowsHide: true });
    return JSON.parse(stdout).streams;
  }
  const gif = await generate('source.gif', ['-vf', 'format=rgb8']);
  const converted = await gifToVideo(gif);
  assert.equal((await probe(converted, 'gif.mp4'))[0].codec_name, 'h264');

  const mp4 = await generate('source.mp4', ['-c:v', 'libx264', '-pix_fmt', 'yuv420p']);
  const remuxed = await prepareStatusVideo(mp4);
  assert.equal(remuxed.preservedOriginalQuality, true);
  assert.equal((await probe(remuxed.buffer, 'status.mp4'))[0].width, 64);

  const webm = await generate('source.webm', ['-c:v', 'libvpx-vp9']);
  const transcoded = await prepareStatusVideo(webm);
  assert.equal(transcoded.preservedOriginalQuality, false);
  assert.equal((await probe(transcoded.buffer, 'transcoded.mp4'))[0].codec_name, 'h264');

  const sticker = await videoToAnimatedSticker(mp4, 1);
  assert.equal(sticker.toString('ascii', 0, 4), 'RIFF');
  assert.equal(sticker.toString('ascii', 8, 12), 'WEBP');
  assert.ok(sticker.includes(Buffer.from('ANIM')));
  assert.ok(sticker.includes(Buffer.from('EXIF')));
  assert.ok(sticker.length <= config.media.maxAnimatedStickerSizeKB * 1024);
});

test('log rotation bounds oversized chunks and preserves unrelated files', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mizuki-log-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const filename = path.join(directory, 'bot.log');
  const unrelated = path.join(directory, 'keep.txt');
  fs.writeFileSync(unrelated, 'keep');
  const log = new RotatingLog(filename, 4, 2);
  log.write('abcdefghijklm');
  assert.equal(fs.readFileSync(filename, 'utf8'), 'm');
  assert.equal(fs.readFileSync(`${filename}.1`, 'utf8'), 'ijkl');
  assert.equal(fs.readFileSync(`${filename}.2`, 'utf8'), 'efgh');
  assert.equal(fs.existsSync(`${filename}.3`), false);
  new RotatingLog(filename, 4, 2).write('nopq');
  assert.equal(fs.readFileSync(`${filename}.1`, 'utf8'), 'mnop');
  assert.equal(fs.readFileSync(unrelated, 'utf8'), 'keep');
});

test('managed startup refuses an unpaired WhatsApp session', async (t) => {
  const root = path.resolve(__dirname, '..');
  if (fs.existsSync(path.join(root, 'auth_state/creds.json'))) {
    t.skip('A real WhatsApp session is present; do not start it during automated tests.');
    return;
  }
  const logs = fs.mkdtempSync(path.join(os.tmpdir(), 'mizuki-supervisor-test-'));
  t.after(() => fs.rmSync(logs, { recursive: true, force: true }));
  await assert.rejects(execute(process.execPath, [path.join(root, 'dist/tools/supervisor.js')], {
    cwd: root, env: { ...process.env, LOG_DIRECTORY: logs }, timeout: 10000, windowsHide: true,
  }), (err) => err.code === 2);
  assert.equal(fs.existsSync(path.join(root, 'auth_state')), false);
  assert.equal(fs.existsSync(path.join(root, '.mizuki-supervisor.lock')), false);
  assert.match(fs.readFileSync(path.join(logs, 'bot.log'), 'utf8'), /Pair dahulu/);
});

test('supervisor recovers a crashed child and stops after a clean exit', async (t) => {
  const root = path.resolve(__dirname, '..');
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'mizuki-crash-test-'));
  t.after(() => fs.rmSync(fixture, { recursive: true, force: true }));
  for (const relative of ['dist/tools/supervisor.js', 'dist/services/rotatingLog.js',
    'dist/services/singleInstance.js', 'dist/services/sessionReadiness.js',
    'dist/services/sourceWatcher.js', 'dist/config.js']) {
    const destination = path.join(fixture, relative);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(path.join(root, relative), destination);
  }
  fs.mkdirSync(path.join(fixture, 'auth_state'));
  fs.writeFileSync(path.join(fixture, 'auth_state/creds.json'), JSON.stringify({ registered: true }));
  fs.writeFileSync(path.join(fixture, 'dist/index.js'), `
    const fs = require('node:fs');
    if (!fs.existsSync('crashed-once')) {
      fs.writeFileSync('crashed-once', 'yes');
      process.exit(1);
    }
    process.stdout.write('recovered-child\\n');
    process.exit(0);
  `);
  await execute(process.execPath, [path.join(fixture, 'dist/tools/supervisor.js')], {
    cwd: fixture, timeout: 15000, windowsHide: true,
    env: { ...process.env, NODE_PATH: path.join(root, 'node_modules'), LOG_DIRECTORY: 'logs' },
  });
  const log = fs.readFileSync(path.join(fixture, 'logs/bot.log'), 'utf8');
  assert.match(log, /Cuba semula dalam 2 saat/);
  assert.match(log, /recovered-child/);
  assert.equal(fs.existsSync(path.join(fixture, '.mizuki-supervisor.lock')), false);
});

test('watch builds safely, preserves live output on errors and skips superseded builds', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mizuki-watch-test-'));
  let watcher;
  t.after(() => { watcher?.stop(); fs.rmSync(root, { recursive: true, force: true }); });
  fs.mkdirSync(path.join(root, 'src'));
  fs.mkdirSync(path.join(root, 'dist'));
  fs.mkdirSync(path.join(root, 'node_modules/typescript/bin'), { recursive: true });
  // Delegate to the real installed compiler while keeping all fixture output isolated.
  fs.writeFileSync(path.join(root, 'node_modules/typescript/bin/tsc'),
    `require(${JSON.stringify(require.resolve('typescript/lib/tsc.js'))});`);
  fs.writeFileSync(path.join(root, 'tsconfig.json'), JSON.stringify({
    compilerOptions: { target: 'ES2022', module: 'commonjs', rootDir: 'src',
      outDir: 'dist', strict: true, types: [] }, include: ['src/**/*.ts'],
  }));
  const source = path.join(root, 'src/index.ts');
  const live = path.join(root, 'dist/index.js');
  fs.writeFileSync(source, 'export const version: number = 1;');
  fs.writeFileSync(live, 'old-running-output');
  const applied = [];
  const reports = [];
  let editDuringBuild = false;
  watcher = new SourceWatcher(root, async (directory) => {
    const content = fs.readFileSync(path.join(directory, 'index.js'), 'utf8');
    applied.push(content);
    fs.writeFileSync(live, content);
  }, (message) => {
    reports.push(message);
    if (editDuringBuild && message.includes('build berasingan dimulakan')) {
      editDuringBuild = false;
      fs.writeFileSync(source, 'export const version: number = 4;');
    }
  }, 20, 50);
  async function waitFor(predicate) {
    const end = Date.now() + 20000;
    while (!predicate()) {
      if (Date.now() >= end) throw new Error(`Watch fixture timed out: ${reports.join('\n')}`);
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  }
  watcher.start();
  fs.writeFileSync(source, 'export const version: number = 2;');
  await waitFor(() => applied.length === 1);
  assert.match(applied[0], /version = 2/);
  const goodOutput = fs.readFileSync(live, 'utf8');
  fs.writeFileSync(source, 'export const version: number = "invalid";');
  await waitFor(() => reports.some(message => message.includes('Build gagal; bot versi lama')));
  assert.equal(fs.readFileSync(live, 'utf8'), goodOutput);
  assert.equal(applied.length, 1);
  editDuringBuild = true;
  fs.writeFileSync(source, 'export const version: number = 3;');
  await waitFor(() => applied.length === 2);
  assert.match(applied[1], /version = 4/);
  assert.ok(reports.some(message => message.includes('Kod berubah semasa build')));
});

test('backup verification rejects corrupt gzip even when checksum matches', async (t) => {
  const root = path.resolve(__dirname, '..');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mizuki-backup-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const filename = path.join(directory, 'corrupt.pg.sql.gz');
  const data = Buffer.from('this is not gzip data');
  fs.writeFileSync(filename, data);
  fs.writeFileSync(`${filename}.sha256`, createHash('sha256').update(data).digest('hex'));
  await assert.rejects(execute(process.execPath, [path.join(root, 'dist/tools/database.js'), 'verify', filename],
    { cwd: root, timeout: 10000, windowsHide: true }), (err) => {
      assert.equal(err.code, 1);
      assert.match(err.stdout, /Checksum backup sah/);
      assert.doesNotMatch(err.stdout, /Backup boleh dibaca/);
      return true;
    });
});
