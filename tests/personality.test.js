const test = require('node:test');
const assert = require('node:assert/strict');
const { buildMizukiSystemPrompt, DEFAULT_PERSONALITY } = require('../dist/services/personality');
const db = require('../dist/data/db');
const groups = require('../dist/data/repositories/groupRepo');
const memory = require('../dist/data/repositories/memoryRepo');

test('default friendly style is absent from custom personality prompts in both languages', () => {
  for (const language of ['ms', 'en']) {
    const custom = buildMizukiSystemPrompt('yandere, obsessive', language);
    assert.match(custom, /Sifat Mizuki: yandere, obsessive/);
    assert.doesNotMatch(custom, /gaya yang mesra|Keep the tone friendly|ceria, suka membantu dan periang/);
    assert.match(custom, /hormati privasi/);
    const defaultPrompt = buildMizukiSystemPrompt(null, language);
    assert.ok(defaultPrompt.includes(DEFAULT_PERSONALITY));
    assert.match(defaultPrompt, /gaya yang mesra|Keep the tone friendly/);
  }
});

test('memory queries and pruning stay within the exact personality revision', async (t) => {
  const queries = [];
  t.mock.method(db, 'getPool', () => ({ query: async (sql, values) => {
    queries.push({ sql, values }); return { rows: [] };
  } }));
  await memory.loadMemory(8, 9, 4);
  await memory.pruneMemory(8, 9, 4);
  assert.match(queries[0].sql, /personality_revision = \$4/);
  assert.equal(queries[0].values[3], 4);
  // Both the keep set and DELETE must be scoped, so archived revisions survive pruning.
  assert.equal((queries[1].sql.match(/personality_revision = \$4/g) || []).length, 2);
  assert.equal(queries[1].values[3], 4);
});

test('chat snapshots personality revision for history and an in-flight reply', async (t) => {
  const ai = require('../dist/llm/aiAdapter');
  const users = require('../dist/data/repositories/userRepo');
  const { aiChatHandler } = require('../dist/handlers/ai/chat');
  const originalProviders = [...ai.configuredAIProviders];
  if (!ai.configuredAIProviders.length) ai.configuredAIProviders.push({ name: 'test', model: 'fixture' });
  t.after(() => ai.configuredAIProviders.splice(0, ai.configuredAIProviders.length, ...originalProviders));
  let active = { personality: 'tsundere', revision: 4 };
  const saved = [];
  const loaded = [];
  const pruned = [];
  const prompts = [];
  t.mock.method(users, 'isMemoryOptedOut', async () => false);
  t.mock.method(groups, 'getGroupPersonalityContext', async () => ({ ...active }));
  t.mock.method(memory, 'loadMemory', async (userId, groupId, revision) => {
    loaded.push(revision);
    return revision === 4 ? [{ role: 'assistant', content: 'old tsundere context' }] : [];
  });
  t.mock.method(memory, 'addMemoryExchange', async (...args) => saved.push(args));
  t.mock.method(memory, 'pruneMemory', async (...args) => pruned.push(args));
  t.mock.method(ai.aiAdapter, 'chat', async params => {
    prompts.push(params);
    active = { personality: 'yandere, obsessive', revision: 5 };
    return 'fixture reply';
  });
  const context = { args: ['hello'], sender: { userId: 8 }, group: { groupId: 9 } };
  assert.equal((await aiChatHandler.execute(context)).success, true);
  assert.equal((await aiChatHandler.execute(context)).success, true);
  assert.deepEqual(loaded, [4, 5]);
  assert.equal(saved[0][4], 4);
  assert.equal(saved[1][4], 5);
  assert.deepEqual(pruned, [[8, 9, 4], [8, 9, 5]]);
  assert.match(prompts[0].systemPrompt, /Sifat Mizuki: tsundere/);
  assert.match(prompts[1].systemPrompt, /Sifat Mizuki: yandere, obsessive/);
  assert.deepEqual(prompts[1].history, []);
});
