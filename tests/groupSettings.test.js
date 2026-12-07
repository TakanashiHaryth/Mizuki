const test = require('node:test');
const assert = require('node:assert/strict');
const { config } = require('../dist/config');
const groupRepo = require('../dist/data/repositories/groupRepo');
const userRepo = require('../dist/data/repositories/userRepo');
const logRepo = require('../dist/data/repositories/logRepo');
const limiter = require('../dist/services/rateLimit');
const mediaRepo = require('../dist/data/repositories/mediaJobRepo');
const database = require('../dist/data/db');
const { handleMessage, allHandlers } = require('../dist/router/router');
const { settingsHandler } = require('../dist/handlers/admin/settings');
const { DEFAULT_GROUP_SETTINGS } = require('../dist/services/groupSettings');
const { buildMizukiSystemPrompt } = require('../dist/services/personality');

function fakeRouter(t, settings = DEFAULT_GROUP_SETTINGS, admin = false) {
  t.mock.method(userRepo, 'upsertUser', async () => 7);
  t.mock.method(groupRepo, 'upsertGroup', async () => 11);
  t.mock.method(groupRepo, 'upsertGroupMember', async () => {});
  t.mock.method(groupRepo, 'getGroupSettings', async () => ({ ...settings }));
  t.mock.method(logRepo, 'logCommandUsage', async () => {});
  t.mock.method(limiter, 'waitForSendToken', async () => {});
  const sends = [];
  const sock = {
    sendMessage: async (_jid, payload) => { sends.push(payload); },
    groupMetadata: async () => ({ participants: [{ id: 'member@s.whatsapp.net', admin: admin ? 'admin' : null }] }),
  };
  return {
    sends,
    run: (text) => handleMessage(sock, {
      key: { remoteJid: 'group@g.us', participant: 'member@s.whatsapp.net', fromMe: false, id: 'settings-test' },
      message: { conversation: text },
    }),
  };
}

test('disabled group features reject prefix, wake word, audio and alias commands before work', async (t) => {
  const router = fakeRouter(t, { aiEnabled: false, downloadEnabled: false, minigameEnabled: false, language: 'en' });
  let expensiveWork = 0;
  t.mock.method(limiter, 'consumeUserRateLimit', async () => { expensiveWork++; return { allowed: true }; });
  t.mock.method(mediaRepo, 'createMediaJob', async () => { expensiveWork++; return 1; });
  for (const name of ['ai', 'yt', 'tt', 'ig', 'x', 'dice', 'flipcoin']) {
    t.mock.method(allHandlers.find(handler => handler.name === name), 'execute', async () => { expensiveWork++; });
  }
  for (const command of ['ai hello', 'yt audio https://youtu.be/test', 'tt test', 'ig test', 'instagram test', 'x test', 'dice', 'flipcoin']) {
    await router.run(`${config.bot.prefix} ${command}`);
  }
  await router.run('Mizuki hello');
  assert.equal(expensiveWork, 0);
  assert.equal(router.sends.length, 9);
  assert.ok(router.sends.every(payload => /disabled in this group/.test(payload.text)));
});

test('disabled AI/downloader leaves memory privacy controls and conversion commands available', async (t) => {
  const router = fakeRouter(t, { ...DEFAULT_GROUP_SETTINGS, aiEnabled: false, downloadEnabled: false });
  const names = ['forgetme', 'rememberme', 'sticker'];
  const executed = [];
  for (const name of names) {
    t.mock.method(allHandlers.find(handler => handler.name === name), 'execute', async () => {
      executed.push(name); return { reply: 'ok', success: true };
    });
  }
  t.mock.method(mediaRepo, 'createMediaJob', async () => 0);
  for (const name of names) await router.run(`${config.bot.prefix} ${name}`);
  assert.deepEqual(executed, names);
});

test('live group admin permission prevents members from changing or reading settings', async (t) => {
  const router = fakeRouter(t);
  let writes = 0;
  t.mock.method(groupRepo, 'setGroupSetting', async () => { writes++; });
  await router.run(`${config.bot.prefix} settings ai off`);
  assert.equal(writes, 0);
  assert.match(router.sends[0].text, /admin kumpulan sahaja/);
});

test('group admin changes one setting without requiring the bot to be admin', async (t) => {
  const router = fakeRouter(t, DEFAULT_GROUP_SETTINGS, true);
  const writes = [];
  t.mock.method(groupRepo, 'setGroupSetting', async (...args) => {
    writes.push(args); return { ...DEFAULT_GROUP_SETTINGS, language: 'en' };
  });
  await router.run(`${config.bot.prefix} settings language en`);
  assert.deepEqual(writes, [[11, 7, 'language', 'en']]);
  assert.match(router.sends[0].text, /Settings saved for this group only/);
  assert.equal(settingsHandler.requiresBotAdmin, false);
});

test('invalid settings values and extra arguments do not change database settings', async (t) => {
  let writes = 0;
  t.mock.method(groupRepo, 'setGroupSetting', async () => { writes++; });
  const base = { sender: { userId: 7 }, group: { groupId: 11, settings: DEFAULT_GROUP_SETTINGS } };
  for (const args of [['ai', 'maybe'], ['language', 'fr'], ['database', 'off'], ['ai', 'off', 'extra']]) {
    const result = await settingsHandler.execute({ ...base, args });
    assert.equal(result.success, false);
  }
  assert.equal(writes, 0);
});

test('group setting update uses a scoped parameterized update and atomic audit transaction', async (t) => {
  const queries = [];
  const before = { ai_enabled: true, download_enabled: true, minigame_enabled: true, language: 'ms' };
  let released = false;
  t.mock.method(database, 'getPool', () => ({ connect: async () => ({
    query: async (sql, values) => {
      queries.push({ sql, values });
      return { rows: sql.startsWith('UPDATE') ? [{ ...before, ai_enabled: false }] : [before] };
    },
    release: () => { released = true; },
  }) }));
  const updated = await groupRepo.setGroupSetting(11, 7, 'ai', false);
  assert.equal(updated.aiEnabled, false);
  assert.equal(queries[0].sql, 'BEGIN');
  const update = queries.find(query => query.sql.startsWith('UPDATE'));
  assert.match(update.sql, /WHERE id = \$2/);
  assert.deepEqual(update.values, [false, 11]);
  const audit = queries.find(query => query.sql.includes('INSERT INTO admin_actions_log'));
  assert.deepEqual(JSON.parse(audit.values[2]), { setting: 'ai', before: true, after: false });
  assert.equal(queries.at(-1).sql, 'COMMIT');
  assert.equal(released, true);
  await assert.rejects(groupRepo.setGroupSetting(11, 7, 'ai_enabled; DROP TABLE groups', false), /Unknown group setting/);
});

test('settings update rolls back when audit cannot be saved', async (t) => {
  const queries = [];
  t.mock.method(database, 'getPool', () => ({ connect: async () => ({
    query: async (sql) => {
      queries.push(sql);
      if (sql.includes('INSERT INTO admin_actions_log')) throw new Error('audit failed');
      return { rows: [{ ai_enabled: true, download_enabled: true, minigame_enabled: true, language: 'ms' }] };
    }, release() {},
  }) }));
  await assert.rejects(groupRepo.setGroupSetting(11, 7, 'ai', false), /audit failed/);
  assert.equal(queries.at(-1), 'ROLLBACK');
  assert.equal(queries.includes('COMMIT'), false);
});

test('group language changes the AI prompt without changing the default Malay personality', () => {
  assert.match(buildMizukiSystemPrompt(null, 'en'), /Use English for your replies/);
  assert.doesNotMatch(buildMizukiSystemPrompt(null, 'en'), /Utamakan Bahasa Melayu/);
  assert.match(buildMizukiSystemPrompt(null, 'ms'), /Utamakan Bahasa Melayu/);
});
