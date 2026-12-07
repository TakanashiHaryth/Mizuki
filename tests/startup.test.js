const test = require('node:test');
const assert = require('node:assert/strict');
const { handleDisconnect, resetBackoff } = require('../dist/connection/reconnect');
const { DisconnectReason } = require('@whiskeysockets/baileys');
async function settle() { for (let n = 0; n < 8; n++) await Promise.resolve(); }

test('reconnect caps recovery delay at 15 seconds, retries async failures and cancels on shutdown', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  resetBackoff(); t.after(resetBackoff);
  let attempts = 0;
  const reconnect = async () => { attempts++; throw new Error('temporary database outage'); };
  handleDisconnect(undefined, reconnect);
  for (const delay of [2000, 4000, 8000, 15000, 15000]) {
    const before = attempts; t.mock.timers.tick(delay - 1); await settle(); assert.equal(attempts, before);
    t.mock.timers.tick(1); await settle(); assert.equal(attempts, before + 1);
  }
  resetBackoff(); t.mock.timers.tick(60000); await settle(); assert.equal(attempts, 5);
  handleDisconnect(undefined, reconnect); resetBackoff(); t.mock.timers.tick(2000); await settle(); assert.equal(attempts, 5);
  assert.equal(handleDisconnect({ error: { output: { statusCode: DisconnectReason.loggedOut } } }, reconnect), false);
});

test('version lookup is bounded, reuses successful results and refreshes after a failed lookup', async () => {
  const sessionPath = require.resolve('../dist/connection/session');
  delete require.cache[sessionPath];
  const { getLatestVersion } = require(sessionPath);
  let calls = 0;
  const fetchVersion = async options => {
    calls++; assert.equal(options.timeout, 5000); assert.ok(options.signal instanceof AbortSignal);
    return { version: [2, 3000, 123], isLatest: calls > 1 };
  };
  assert.equal((await getLatestVersion(fetchVersion)).isLatest, false);
  assert.equal((await getLatestVersion(fetchVersion)).isLatest, true);
  assert.equal((await getLatestVersion(fetchVersion)).isLatest, true);
  assert.equal(calls, 2);
});
