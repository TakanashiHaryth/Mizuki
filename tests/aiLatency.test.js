const test = require('node:test');
const assert = require('node:assert/strict');
const { config } = require('../dist/config');
const { logger } = require('../dist/services/logger');
const { AIRequestTiming } = require('../dist/services/aiTiming');
const { createFallbackAdapter } = require('../dist/llm/aiAdapter');
const { LLMTimeoutError, LLMTransientError } = require('../dist/llm/providerErrors');

const params = () => ({ systemPrompt: 'PRIVATE_PROMPT', history: [], userMessage: 'PRIVATE_MESSAGE' });
const provider = (name, chat) => ({ name, model: 'fixture', adapter: { chat } });
function capture(t) {
  const summaries = [];
  t.mock.method(logger, 'info', (record) => { if (record?.event === 'ai_latency') summaries.push(record); });
  t.mock.method(logger, 'warn', () => {});
  t.mock.method(logger, 'error', () => {});
  return summaries;
}

test('primary deadline aborts a hung provider and starts fallback without waiting for it to settle', async (t) => {
  const summaries = capture(t);
  let primarySignal, primaryBudget, fallbackBudget, rejectLate;
  const adapter = createFallbackAdapter([
    provider('Gemini', async p => {
      primarySignal = p.signal; primaryBudget = p.timeoutMs;
      return new Promise((_resolve, reject) => { rejectLate = reject; });
    }),
    provider('OpenRouter', async p => { fallbackBudget = p.timeoutMs; return 'fallback reply'; }),
  ], { timeoutMs: 200, primaryTimeoutMs: 10 });
  const timing = new AIRequestTiming();
  assert.equal(await adapter.chat({ ...params(), timing }), 'fallback reply');
  assert.equal(primarySignal.aborted, true);
  assert.equal(primaryBudget, 10);
  assert.equal(fallbackBudget, 200);
  // A late failure must be consumed by the deadline race, not crash the process.
  rejectLate(new Error('late failure with PRIVATE_PROVIDER_ERROR'));
  await new Promise(resolve => setImmediate(resolve));
  timing.finish('success');
  assert.deepEqual(summaries[0].providers.map(p => p.outcome), ['timeout', 'success']);
  assert.equal(JSON.stringify(summaries).includes('PRIVATE_'), false);
});

test('both hung providers finish with a timeout and both cancellation signals are aborted', async (t) => {
  const summaries = capture(t);
  const signals = [];
  const hang = p => { signals.push(p.signal); return new Promise(() => {}); };
  const adapter = createFallbackAdapter([provider('Gemini', hang), provider('OpenRouter', hang)],
    { timeoutMs: 20, primaryTimeoutMs: 10 });
  const timing = new AIRequestTiming();
  await assert.rejects(adapter.chat({ ...params(), timing }), LLMTimeoutError);
  timing.finish('failed');
  assert.equal(signals.length, 2);
  assert.ok(signals.every(signal => signal.aborted));
  assert.deepEqual(summaries[0].providers.map(p => p.outcome), ['timeout', 'timeout']);
});

test('single providers keep the full timeout; a primary budget cannot exceed the full timeout', async (t) => {
  capture(t);
  const limits = { timeoutMs: 200, primaryTimeoutMs: 10 };
  for (const name of ['Gemini', 'OpenRouter']) {
    const adapter = createFallbackAdapter([provider(name, async p => {
      assert.equal(p.timeoutMs, 200); assert.equal(p.signal.aborted, false); return 'ok';
    })], limits);
    assert.equal(await adapter.chat(params()), 'ok');
  }
  const capped = createFallbackAdapter([
    provider('Gemini', async p => { assert.equal(p.timeoutMs, 50); throw new LLMTransientError(); }),
    provider('OpenRouter', async p => { assert.equal(p.timeoutMs, 50); return 'ok'; }),
  ], { timeoutMs: 50, primaryTimeoutMs: 100 });
  assert.equal(await capped.chat(params()), 'ok');
});

test('a permanent primary failure never invokes fallback and records only a safe error category', async (t) => {
  const summaries = capture(t);
  const timing = new AIRequestTiming();
  const error = new Error('PRIVATE_PROVIDER_ERROR');
  const adapter = createFallbackAdapter([
    provider('Gemini', async () => { throw error; }),
    provider('OpenRouter', async () => assert.fail('fallback must not run')),
  ]);
  await assert.rejects(adapter.chat({ ...params(), timing }), error);
  timing.finish('failed');
  assert.deepEqual(summaries[0].providers.map(p => p.outcome), ['error']);
  assert.equal(JSON.stringify(summaries).includes('PRIVATE_'), false);
});

test('Gemini forwards the per-attempt budget, cancellation and no-retry setting to its SDK', async (t) => {
  capture(t);
  const { Chats } = require('@google/genai');
  const { geminiAdapter } = require('../dist/llm/geminiAdapter');
  const signal = new AbortController().signal;
  let captured;
  t.mock.method(Chats.prototype, 'create', options => {
    captured = options;
    return { sendMessage: async () => ({ text: 'fixture reply' }) };
  });
  assert.equal(await geminiAdapter.chat({ ...params(), timeoutMs: 1234, signal }), 'fixture reply');
  assert.equal(captured.config.httpOptions.timeout, 1234);
  assert.equal(captured.config.httpOptions.retryOptions.attempts, 1);
  assert.equal(captured.config.abortSignal, signal);
});

test('OpenRouter forwards cancellation and still waits for the response body inside the deadline', async (t) => {
  capture(t);
  const { openRouterAdapter } = require('../dist/llm/openRouterAdapter');
  let signal;
  t.mock.method(global, 'fetch', async (_url, options) => {
    signal = options.signal;
    return { ok: true, text: () => new Promise(() => {}) };
  });
  const adapter = createFallbackAdapter([{ name: 'OpenRouter', model: 'fixture', adapter: openRouterAdapter }],
    { timeoutMs: 10, primaryTimeoutMs: 5 });
  await assert.rejects(adapter.chat(params()), LLMTimeoutError);
  assert.equal(signal.aborted, true);
});

test('stage timing survives failures, adds repeated stages and emits a single safe summary', async (t) => {
  const summaries = capture(t);
  const timing = new AIRequestTiming();
  timing.add('command_queue', 11);
  timing.add('command_queue', 12);
  await assert.rejects(timing.measure('memory_load', async () => { throw new Error('PRIVATE_DB_ERROR'); }));
  timing.provider('PRIVATE_MODEL_OR_ID', 5, 100, 'error');
  timing.finish('failed'); timing.finish('success');
  assert.equal(summaries.length, 1);
  assert.equal(summaries[0].stagesMs.command_queue, 23);
  assert.ok(summaries[0].stagesMs.memory_load >= 0);
  assert.equal(summaries[0].providers[0].provider, 'Other');
  assert.equal(JSON.stringify(summaries).includes('PRIVATE_'), false);
});

function fakeRouter(t, { blocked = false, failSend = false } = {}) {
  const groups = require('../dist/data/repositories/groupRepo');
  const users = require('../dist/data/repositories/userRepo');
  const memory = require('../dist/data/repositories/memoryRepo');
  const logs = require('../dist/data/repositories/logRepo');
  const limiter = require('../dist/services/rateLimit');
  const ai = require('../dist/llm/aiAdapter');
  const { handleMessage } = require('../dist/router/router');
  const { DEFAULT_GROUP_SETTINGS } = require('../dist/services/groupSettings');
  const originalProviders = [...ai.configuredAIProviders];
  if (!originalProviders.length) ai.configuredAIProviders.push(provider('Gemini', async () => 'unused'));
  t.after(() => ai.configuredAIProviders.splice(0, ai.configuredAIProviders.length, ...originalProviders));
  t.mock.method(users, 'upsertUser', async () => 7);
  t.mock.method(groups, 'upsertGroup', async () => 11);
  t.mock.method(groups, 'upsertGroupMember', async () => {});
  t.mock.method(groups, 'getGroupSettings', async () => ({ ...DEFAULT_GROUP_SETTINGS, aiEnabled: !blocked }));
  t.mock.method(groups, 'getGroupPersonalityContext', async () => ({ personality: 'tsundere', revision: 4 }));
  t.mock.method(users, 'isMemoryOptedOut', async () => false);
  t.mock.method(memory, 'loadMemory', async () => []);
  t.mock.method(memory, 'addMemoryExchange', async () => {});
  t.mock.method(memory, 'pruneMemory', async () => {});
  t.mock.method(logs, 'logCommandUsage', async () => {});
  t.mock.method(limiter, 'consumeUserRateLimit', async () => ({ allowed: true }));
  t.mock.method(limiter, 'waitForSendToken', async () => {});
  t.mock.method(ai.aiAdapter, 'chat', async p => {
    assert.ok(p.timing);
    p.timing.provider('Gemini', 5, 10000, 'success');
    return 'PRIVATE_REPLY';
  });
  const sends = [];
  const sock = {
    sendPresenceUpdate: () => assert.fail('must not send typing notifications'),
    sendMessage: async (_jid, payload) => {
      sends.push(payload);
      if (failSend && sends.length === 1) throw new Error('send failed');
    },
  };
  return { sends, run: () => handleMessage(sock, {
    key: { remoteJid: 'PRIVATE_GROUP@g.us', participant: 'PRIVATE_USER@s.whatsapp.net', id: 'PRIVATE_ID' },
    message: { conversation: `${config.bot.prefix} ai PRIVATE_MESSAGE` },
  }, undefined, performance.now() - 50) };
}

test('AI router records queue, DB, memory, provider and send stages without typing or private data', async (t) => {
  const summaries = capture(t);
  const router = fakeRouter(t);
  await router.run();
  assert.equal(router.sends.length, 1);
  assert.equal(router.sends[0].text, 'PRIVATE_REPLY');
  assert.equal(summaries.length, 1);
  const record = summaries[0];
  assert.equal(record.outcome, 'success');
  for (const stage of ['command_queue', 'router_db', 'rate_limit_db', 'ai_queue', 'context_db',
    'memory_load', 'memory_save', 'memory_prune', 'send_queue', 'whatsapp_send']) {
    assert.ok(record.stagesMs[stage] >= 0, stage);
  }
  assert.ok(record.stagesMs.command_queue >= 50);
  assert.equal(record.providers[0].outcome, 'success');
  assert.equal(JSON.stringify(record).includes('PRIVATE_'), false);
});

test('blocked AI commands have a timing summary but never invoke a provider', async (t) => {
  const summaries = capture(t);
  const router = fakeRouter(t, { blocked: true });
  await router.run();
  assert.equal(summaries.length, 1);
  assert.equal(summaries[0].outcome, 'blocked');
  assert.deepEqual(summaries[0].providers, []);
  assert.equal(router.sends.length, 1);
});

test('AI send failures are distinguished from generation failures', async (t) => {
  const summaries = capture(t);
  const router = fakeRouter(t, { failSend: true });
  await router.run();
  assert.equal(summaries.length, 1);
  assert.equal(summaries[0].outcome, 'delivery_failed');
  assert.ok(summaries[0].stagesMs.whatsapp_send >= 0);
});

test('same-user questions remain serialized and their AI queue wait is measured', async (t) => {
  const summaries = capture(t);
  const router = fakeRouter(t);
  const ai = require('../dist/llm/aiAdapter');
  let entered, release, calls = 0;
  const firstEntered = new Promise(resolve => { entered = resolve; });
  const firstBlocked = new Promise(resolve => { release = resolve; });
  t.mock.method(ai.aiAdapter, 'chat', async () => {
    calls++;
    if (calls === 1) { entered(); await firstBlocked; }
    return 'reply';
  });
  const first = router.run();
  await firstEntered;
  const second = router.run();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(calls, 1);
  release();
  await Promise.all([first, second]);
  assert.equal(calls, 2);
  assert.equal(summaries.length, 2);
  assert.ok(summaries[1].stagesMs.ai_queue >= 10);
});

test('memory opt-out skips all history reads/writes while retaining stage telemetry', async (t) => {
  const summaries = capture(t);
  const router = fakeRouter(t);
  const users = require('../dist/data/repositories/userRepo');
  const memory = require('../dist/data/repositories/memoryRepo');
  t.mock.method(users, 'isMemoryOptedOut', async () => true);
  for (const method of ['loadMemory', 'addMemoryExchange', 'pruneMemory']) {
    t.mock.method(memory, method, async () => assert.fail('opt-out must not access memory'));
  }
  await router.run();
  assert.equal(summaries[0].outcome, 'success');
  assert.equal('memory_load' in summaries[0].stagesMs, false);
  assert.equal('memory_save' in summaries[0].stagesMs, false);
  assert.equal(router.sends[0].text, 'PRIVATE_REPLY');
});

test('DB failure before generation records its failing stage and no provider attempt', async (t) => {
  const summaries = capture(t);
  const router = fakeRouter(t);
  const memory = require('../dist/data/repositories/memoryRepo');
  t.mock.method(memory, 'loadMemory', async () => { throw new Error('PRIVATE_DB_ERROR'); });
  await router.run();
  assert.equal(summaries[0].outcome, 'failed');
  assert.ok(summaries[0].stagesMs.memory_load >= 0);
  assert.deepEqual(summaries[0].providers, []);
  assert.equal(JSON.stringify(summaries).includes('PRIVATE_'), false);
});

test('a failed memory save still delivers a successful AI reply and records save latency', async (t) => {
  const summaries = capture(t);
  const router = fakeRouter(t);
  const memory = require('../dist/data/repositories/memoryRepo');
  t.mock.method(memory, 'addMemoryExchange', async () => { throw new Error('PRIVATE_DB_ERROR'); });
  await router.run();
  assert.equal(summaries[0].outcome, 'success');
  assert.ok(summaries[0].stagesMs.memory_save >= 0);
  assert.equal('memory_prune' in summaries[0].stagesMs, false);
  assert.equal(router.sends[0].text, 'PRIVATE_REPLY');
});
