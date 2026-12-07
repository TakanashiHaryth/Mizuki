const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { ConsoleRuntime } = require('../dist/services/consoleRuntime');
test('heartbeat persists latest connection and bounded events, shutdown flushes stopped state', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mizuki-heartbeat-'));
  try {
    const filename = path.join(directory, 'runtime.json');
    const runtime = new ConsoleRuntime(() => ({ active: 2, queued: 4 }), filename, () => {});
    runtime.start(); runtime.setConnection('connected');
    for (let i = 0; i < 40; i++) runtime.event('queue_full');
    await runtime.stop();
    const snapshot = JSON.parse(await fs.readFile(filename, 'utf8'));
    assert.equal(snapshot.schema, 1); assert.equal(snapshot.connection, 'stopped');
    assert.equal(snapshot.active, 2); assert.equal(snapshot.queued, 4);
    assert.equal(snapshot.events.length, 20);
    assert.equal(snapshot.events.at(-1).code, 'shutdown');
    assert.equal(typeof snapshot.updatedAt, 'string');
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});
