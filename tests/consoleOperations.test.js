const test = require('node:test'); const assert = require('node:assert/strict');
const fs = require('node:fs/promises'); const os = require('node:os'); const path = require('node:path');
const { createHmac, randomUUID } = require('node:crypto');
const { ConsoleBridge, recordConsoleHistory, flushConsoleHistory, errorCategory } = require('../dist/services/consoleOperations');
const { WorkQueue } = require('../dist/services/taskQueue');
test('pause drains safely, resume starts waiting tasks and synchronous failures free capacity', async () => {
  const queue = new WorkQueue(1, 2); queue.pause(); let ran = 0;
  const first = queue.run(async () => { ran++; }); const second = queue.run(async () => { ran++; });
  assert.equal(ran, 0); assert.equal(queue.queued, 2); await assert.rejects(queue.run(async () => {}));
  queue.resume(); await Promise.all([first, second]); assert.equal(ran, 2);
  await assert.rejects(queue.run(() => { throw new Error('test'); }));
  await new Promise(resolve => setImmediate(resolve)); assert.equal(queue.active, 0);
});
test('signed controls reject forgery/expiry, retry once, require idle managed restart, and journal omits private fields', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mizuki-console-controls-'));
  const previous = process.env.MIZUKI_CONSOLE_HISTORY_DIR; process.env.MIZUKI_CONSOLE_HISTORY_DIR = path.join(directory, 'history');
  let paused = false; let busy = 0; let restarted = 0; let retried = 0;
  const bridge = new ConsoleBridge(path.join(directory, 'bridge'));
  try {
    await bridge.start({ pause: () => { paused = true; }, resume: () => { paused = false; }, paused: () => paused, busy: () => busy, canRetry: () => true, managed: true, restart: () => { restarted++; } });
    const key = (await fs.readFile(path.join(directory, 'bridge/key'), 'utf8')).trim();
    const request = async (action, extra = {}, forged = false) => {
      const payload = { id: randomUUID(), action, actor: 'qa_owner', createdAt: new Date().toISOString(), ...extra };
      const signature = forged ? '00'.repeat(32) : createHmac('sha256', key).update(JSON.stringify(payload)).digest('hex');
      await fs.writeFile(path.join(directory, 'bridge/requests', payload.id + '.json'), JSON.stringify({ ...payload, signature })); await bridge.poll();
      return JSON.parse(await fs.readFile(path.join(directory, 'bridge/results', payload.id + '.json'), 'utf8'));
    };
    assert.equal((await request('pause', {}, true)).code, 'invalid_signature'); assert.equal(paused, false);
    assert.equal((await request('pause', { createdAt: new Date(Date.now() - 70_000).toISOString() })).code, 'request_expired');
    assert.equal((await request('pause')).code, 'queue_paused'); assert.equal(paused, true);
    bridge.retainRetry(42, async () => { retried++; });
    assert.equal((await request('retry', { jobId: 42 })).code, 'queue_unavailable');
    assert.equal((await request('resume')).code, 'queue_resumed');
    assert.equal((await request('retry', { jobId: 42 })).code, 'retry_dispatched');
    assert.equal((await request('retry', { jobId: 42 })).code, 'retry_context_unavailable'); assert.equal(retried, 1);
    busy = 1; assert.equal((await request('restart')).code, 'queue_not_empty'); assert.equal(restarted, 0);
    busy = 0; assert.equal((await request('restart')).code, 'restart_requested'); assert.equal(restarted, 1);
    const obsolete = randomUUID(); const resultDirectory = path.join(directory, 'bridge/results');
    const index = Array.from({ length: 1000 }, (_, position) => ({ id: position === 0 ? obsolete : randomUUID(), action: 'pause', actor: 'qa_owner', createdAt: new Date().toISOString(), status: 'accepted', code: 'queue_paused' }));
    await fs.writeFile(path.join(resultDirectory, 'index.json'), JSON.stringify(index)); await fs.writeFile(path.join(resultDirectory, `${obsolete}.json`), '{}');
    assert.equal((await request('pause')).code, 'queue_paused'); await assert.rejects(fs.access(path.join(resultDirectory, `${obsolete}.json`)));
    bridge.retainRetry(50, async () => {}); bridge.clearRetries(); assert.deepEqual(bridge.snapshot().retryableJobs, []);
    recordConsoleHistory({ kind: 'command', command: 'sticker', outcome: 'failed', reason: errorCategory('secret API key in a provider error'), jobId: 42, message: 'private chat', apiKey: 'must-not-leak' });
    await flushConsoleHistory();
    const historyFiles = await fs.readdir(path.join(directory, 'history')); const text = (await Promise.all(historyFiles.map(name => fs.readFile(path.join(directory, 'history', name), 'utf8')))).join('');
    assert.equal(text.includes('must-not-leak'), false); assert.equal(text.includes('private chat'), false); assert.equal(text.includes('secret API'), false); assert.ok(text.includes('provider_unavailable'));
    assert.match(text, /"kind":"control"[^\n]*"outcome":"failed"[^\n]*"code":"invalid_signature"/); assert.match(text, /"kind":"control"[^\n]*"outcome":"success"/);
    const persisted = new ConsoleBridge(path.join(directory, 'bridge')); paused = false;
    await persisted.start({ pause: () => { paused = true; }, resume: () => {}, paused: () => paused, busy: () => 0, canRetry: () => true, managed: false, restart: () => {} }); await persisted.stop();
    assert.equal(paused, true); assert.equal(bridge.snapshot().managed, true);
  } finally {
    await bridge.stop(); if (previous === undefined) delete process.env.MIZUKI_CONSOLE_HISTORY_DIR; else process.env.MIZUKI_CONSOLE_HISTORY_DIR = previous;
    assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir())); await fs.rm(directory, { recursive: true, force: true });
  }
});
