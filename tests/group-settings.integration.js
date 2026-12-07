// Explicit local PostgreSQL check; creates and removes only uniquely named test rows.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { getPool, closePool } = require('../dist/data/db');
const { getGroupSettings, setGroupSetting } = require('../dist/data/repositories/groupRepo');
const { DEFAULT_GROUP_SETTINGS } = require('../dist/services/groupSettings');

async function main() {
  const ownedGroups = [];
  let ownedUser;
  try {
    const { rows: users } = await getPool().query(
      'INSERT INTO users (wa_jid, display_name) VALUES ($1, $2) RETURNING id',
      [`test-${randomUUID()}@s.whatsapp.net`, 'Settings integration fixture'],
    );
    ownedUser = users[0].id;
    for (let index = 0; index < 2; index++) {
      const { rows } = await getPool().query(
        'INSERT INTO groups (wa_group_id, name) VALUES ($1, $2) RETURNING id',
        [`test-${randomUUID()}@g.us`, 'Settings integration fixture'],
      );
      ownedGroups.push(rows[0].id);
    }
    const [first, second] = ownedGroups;
    assert.deepEqual(await getGroupSettings(first), DEFAULT_GROUP_SETTINGS);
    await setGroupSetting(first, ownedUser, 'ai', false);
    await setGroupSetting(first, ownedUser, 'download', false);
    await setGroupSetting(first, ownedUser, 'minigame', false);
    await setGroupSetting(first, ownedUser, 'language', 'en');
    assert.deepEqual(await getGroupSettings(second), DEFAULT_GROUP_SETTINGS);
    // Reopening connections proves settings do not rely on process memory.
    await closePool();
    assert.deepEqual(await getGroupSettings(first), {
      aiEnabled: false, downloadEnabled: false, minigameEnabled: false, language: 'en',
    });
    const { rows: audit } = await getPool().query(
      'SELECT details FROM admin_actions_log WHERE group_id = $1 AND action_type = $2 ORDER BY id',
      [first, 'group_settings'],
    );
    assert.equal(audit.length, 4);
    assert.deepEqual(audit[0].details, { setting: 'ai', before: true, after: false });
    const missingActor = -2147483648;
    assert.equal((await getPool().query('SELECT id FROM users WHERE id = $1', [missingActor])).rows.length, 0);
    await assert.rejects(setGroupSetting(first, missingActor, 'ai', true), /foreign key/i);
    assert.equal((await getGroupSettings(first)).aiEnabled, false);
    process.stdout.write('Group settings DB check passed: defaults, group isolation, persistence, audit and rollback.\n');
  } finally {
    if (ownedGroups.length) {
      await getPool().query('DELETE FROM groups WHERE id = ANY($1::integer[])', [ownedGroups]);
    }
    if (ownedUser) await getPool().query('DELETE FROM users WHERE id = $1', [ownedUser]);
    await closePool();
  }
}

main().catch(err => { process.stderr.write(`${err.message}\n`); process.exitCode = 1; });
