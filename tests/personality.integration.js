// Local PostgreSQL acceptance using only owned, uniquely named fixture rows.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { getPool, closePool } = require('../dist/data/db');
const { getGroupPersonalityContext, setGroupPersonality } = require('../dist/data/repositories/groupRepo');
const { loadMemory, addMemoryExchange, pruneMemory, deleteAllMemory } = require('../dist/data/repositories/memoryRepo');

async function main() {
  let groupId;
  let userId;
  try {
    userId = (await getPool().query('INSERT INTO users (wa_jid) VALUES ($1) RETURNING id',
      [`test-${randomUUID()}@s.whatsapp.net`])).rows[0].id;
    groupId = (await getPool().query('INSERT INTO groups (wa_group_id) VALUES ($1) RETURNING id',
      [`test-${randomUUID()}@g.us`])).rows[0].id;
    assert.deepEqual(await getGroupPersonalityContext(groupId), { personality: null, revision: 0 });
    await addMemoryExchange(userId, groupId, 'default question', 'default answer', 0);
    assert.equal(await setGroupPersonality(groupId, 'tsundere'), 1);
    assert.deepEqual(await loadMemory(userId, groupId, 1), []);
    await addMemoryExchange(userId, groupId, 'tsundere question', 'tsundere answer', 1);
    assert.equal(await setGroupPersonality(groupId, 'tsundere'), 1);
    assert.equal((await loadMemory(userId, groupId, 1)).length, 2);
    assert.equal(await setGroupPersonality(groupId, 'yandere, obsessive'), 2);
    // An old reply completed after the new personality was selected.
    await addMemoryExchange(userId, groupId, 'late tsundere question', 'late tsundere answer', 1);
    assert.deepEqual(await loadMemory(userId, groupId, 2), []);
    await addMemoryExchange(userId, groupId, 'new yandere question', 'new yandere answer', 2);
    await pruneMemory(userId, groupId, 2);
    assert.equal((await loadMemory(userId, groupId, 0)).length, 2);
    assert.equal((await loadMemory(userId, groupId, 1)).length, 4);
    assert.equal((await loadMemory(userId, groupId, 2)).length, 2);
    // Re-selecting tsundere must not revive its prior history.
    assert.equal(await setGroupPersonality(groupId, 'tsundere'), 3);
    assert.deepEqual(await loadMemory(userId, groupId, 3), []);
    assert.equal(await setGroupPersonality(groupId, null), 4);
    assert.deepEqual(await loadMemory(userId, groupId, 4), []);
    await closePool();
    assert.deepEqual(await getGroupPersonalityContext(groupId), { personality: null, revision: 4 });
    await deleteAllMemory(userId);
    assert.equal((await getPool().query('SELECT count(*)::integer AS count FROM ai_memory WHERE user_id = $1',
      [userId])).rows[0].count, 0);
    process.stdout.write('Personality DB check passed: revisions, isolated history, late replies, reset, persistence and forgetme.\n');
  } finally {
    if (groupId) await getPool().query('DELETE FROM groups WHERE id = $1', [groupId]);
    if (userId) await getPool().query('DELETE FROM users WHERE id = $1', [userId]);
    await closePool();
  }
}
main().catch(err => { process.stderr.write(`${err.message}\n`); process.exitCode = 1; });
