/**
 * Repository: groups + group_members tables.
 * Auto-creates groups and memberships when the bot encounters them.
 */

import { getPool } from '../db';
import { QueryResultRow } from 'pg';
import { GroupSettings, GroupSettingKey } from '../../services/groupSettings';

export interface GroupRow extends QueryResultRow {
  id: number;
  wa_group_id: string;
  name: string | null;
  personality: string | null;
  personality_revision: number;
  ai_enabled: boolean;
  download_enabled: boolean;
  minigame_enabled: boolean;
  language: 'ms' | 'en';
  created_at: Date;
}

export interface GroupMemberRow extends QueryResultRow {
  id: number;
  group_id: number;
  user_id: number;
  role: 'member' | 'admin';
  joined_at: Date;
}

/**
 * Ensures a group exists. Creates on first encounter, updates name on every call.
 * Returns the group's internal ID.
 */
export async function upsertGroup(waGroupId: string, name?: string): Promise<number> {
  const pool = getPool();

  const { rows } = await pool.query<{ id: number } & QueryResultRow>(
    `INSERT INTO groups (wa_group_id, name)
     VALUES ($1, $2)
     ON CONFLICT (wa_group_id) DO UPDATE SET
       name = COALESCE(EXCLUDED.name, groups.name)
     RETURNING id`,
    [waGroupId, name || null]
  );
  return rows[0].id;
}

/**
 * Fetches a group by its WhatsApp group JID.
 */
export async function getGroupByWaId(waGroupId: string): Promise<GroupRow | null> {
  const pool = getPool();
  const { rows } = await pool.query<GroupRow>(
    'SELECT * FROM groups WHERE wa_group_id = $1',
    [waGroupId]
  );
  return (rows[0] as GroupRow) || null;
}

/** Returns this group's custom Mizuki traits, or null for the default. */
export async function getGroupPersonality(groupId: number): Promise<string | null> {
  const pool = getPool();
  const { rows } = await pool.query<{ personality: string | null } & QueryResultRow>(
    'SELECT personality FROM groups WHERE id = $1',
    [groupId]
  );
  return rows[0]?.personality ?? null;
}

/** Sets custom Mizuki traits; null restores the built-in default. */
export async function setGroupPersonality(
  groupId: number,
  personality: string | null
): Promise<number> {
  const pool = getPool();
  const { rows } = await pool.query<{ personality_revision: number } & QueryResultRow>(
    `UPDATE groups SET
       personality_revision = personality_revision + CASE WHEN personality IS DISTINCT FROM $1 THEN 1 ELSE 0 END,
       personality = $1
     WHERE id = $2 RETURNING personality_revision`,
    [personality, groupId]
  );
  if (!rows[0]) throw new Error('Group does not exist');
  return rows[0].personality_revision;
}

/** Read traits and their revision together so in-flight replies retain their original context. */
export async function getGroupPersonalityContext(groupId: number): Promise<{
  personality: string | null; revision: number;
}> {
  const { rows } = await getPool().query<{
    personality: string | null; personality_revision: number;
  } & QueryResultRow>(
    'SELECT personality, personality_revision FROM groups WHERE id = $1', [groupId],
  );
  if (!rows[0]) throw new Error('Group does not exist');
  return { personality: rows[0].personality, revision: rows[0].personality_revision };
}

type SettingsRow = {
  ai_enabled: boolean; download_enabled: boolean; minigame_enabled: boolean; language: 'ms' | 'en';
} & QueryResultRow;

function settingsFromRow(row: SettingsRow): GroupSettings {
  return { aiEnabled: row.ai_enabled, downloadEnabled: row.download_enabled,
    minigameEnabled: row.minigame_enabled, language: row.language };
}

const SETTINGS_COLUMNS = {
  ai: 'ai_enabled', download: 'download_enabled', minigame: 'minigame_enabled', language: 'language',
} as const;

export async function getGroupSettings(groupId: number): Promise<GroupSettings> {
  const { rows } = await getPool().query<SettingsRow>(
    'SELECT ai_enabled, download_enabled, minigame_enabled, language FROM groups WHERE id = $1', [groupId],
  );
  if (!rows[0]) throw new Error('Group does not exist');
  return settingsFromRow(rows[0]);
}

/** Atomically changes one allowed setting and records its before/after audit data. */
export async function setGroupSetting(groupId: number, actorUserId: number,
  key: GroupSettingKey, value: boolean | 'ms' | 'en'): Promise<GroupSettings> {
  if (!Object.hasOwn(SETTINGS_COLUMNS, key)) throw new Error('Unknown group setting');
  if (key === 'language' ? !['ms', 'en'].includes(String(value)) : typeof value !== 'boolean') {
    throw new Error('Invalid group setting value');
  }
  const column = SETTINGS_COLUMNS[key]; // Identifiers come exclusively from the fixed allowlist.
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const previous = await client.query<SettingsRow>(
      'SELECT ai_enabled, download_enabled, minigame_enabled, language FROM groups WHERE id = $1 FOR UPDATE', [groupId],
    );
    if (!previous.rows[0]) throw new Error('Group does not exist');
    const { rows } = await client.query<SettingsRow>(
      `UPDATE groups SET ${column} = $1 WHERE id = $2 RETURNING ai_enabled, download_enabled, minigame_enabled, language`,
      [value, groupId],
    );
    await client.query(
      `INSERT INTO admin_actions_log (group_id, actor_user_id, target_user_id, action_type, details)
       VALUES ($1, $2, NULL, 'group_settings', $3::jsonb)`,
      [groupId, actorUserId, JSON.stringify({ setting: key, before: previous.rows[0][column], after: value })],
    );
    await client.query('COMMIT');
    return settingsFromRow(rows[0]);
  } catch (err) { await client.query('ROLLBACK'); throw err; }
  finally { client.release(); }
}

/**
 * Ensures a user is recorded as a member of a group.
 * Updates role if it has changed.
 */
export async function upsertGroupMember(
  groupId: number,
  userId: number,
  role?: 'member' | 'admin'
): Promise<void> {
  const pool = getPool();
  await pool.query(
    `INSERT INTO group_members (group_id, user_id, role)
     VALUES ($1, $2, COALESCE($3::varchar, 'member'))
     ON CONFLICT (group_id, user_id) DO UPDATE SET
       role = COALESCE($3::varchar, group_members.role)`,
    [groupId, userId, role || null]
  );
}

/**
 * Removes a member from a group.
 */
export async function removeGroupMember(groupId: number, userId: number): Promise<void> {
  const pool = getPool();
  await pool.query(
    'DELETE FROM group_members WHERE group_id = $1 AND user_id = $2',
    [groupId, userId]
  );
}

/**
 * Gets all members of a group.
 */
export async function getGroupMembers(groupId: number): Promise<GroupMemberRow[]> {
  const pool = getPool();
  const { rows } = await pool.query<GroupMemberRow>(
    'SELECT * FROM group_members WHERE group_id = $1',
    [groupId]
  );
  return rows as GroupMemberRow[];
}

/**
 * Gets a specific group member record.
 */
export async function getGroupMember(
  groupId: number,
  userId: number
): Promise<GroupMemberRow | null> {
  const pool = getPool();
  const { rows } = await pool.query<GroupMemberRow>(
    'SELECT * FROM group_members WHERE group_id = $1 AND user_id = $2',
    [groupId, userId]
  );
  return (rows[0] as GroupMemberRow) || null;
}

/**
 * Counts total members in a group.
 */
export async function getGroupMemberCount(groupId: number): Promise<number> {
  const pool = getPool();
  const { rows } = await pool.query<{ count: string } & QueryResultRow>(
    'SELECT COUNT(*) AS count FROM group_members WHERE group_id = $1',
    [groupId]
  );
  return Number(rows[0].count);
}
