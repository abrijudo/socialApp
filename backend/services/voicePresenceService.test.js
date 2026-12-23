const test = require('node:test');
const assert = require('node:assert/strict');
const { createVoicePresenceService } = require('./voicePresenceService');

const user = 'cf3d9b21-4c19-48a5-98a1-59a36a121a39';

test('voice presence distinguishes missing rooms from an unavailable provider', async () => {
  const calls = [];
  const read = createVoicePresenceService({ createClient: () => ({
    async listParticipants(room) {
      calls.push(room);
      if (room.endsWith('empty')) throw Object.assign(new Error(), { status: 404, code: 'not_found' });
      if (room.endsWith('failed')) throw Object.assign(new Error(), { status: 404 });
      return [{ identity: user, name: 'Usuario', tracks: [{ source: 2, muted: true }] },
        { identity: '', name: 'Robot de prueba' }];
    },
  }) });
  const result = await read('server', ['empty', 'loaded', 'failed']);
  assert.deepEqual(result.unavailableChannelIds, ['failed']);
  assert.deepEqual(result.byChannel.empty, []);
  assert.equal(result.byChannel.failed, undefined);
  assert.deepEqual(result.byChannel.loaded, [{
    identity: user, name: 'Usuario', micMuted: true,
    hasCamera: false, hasScreenShare: false, isSpeaking: false,
  }]);
  assert.deepEqual(calls, ['server:empty', 'server:failed', 'server:loaded']);
});

test('missing configuration is unavailable and zero channels need no client', async () => {
  let clientCalls = 0;
  const read = createVoicePresenceService({ createClient: () => { clientCalls++; return null; } });
  assert.deepEqual(await read('server', []), { byChannel: {}, unavailableChannelIds: [] });
  assert.equal(clientCalls, 0);
  assert.deepEqual(await read('server', ['one']), { byChannel: {}, unavailableChannelIds: ['one'] });
});

test('cache coalesces, expires, and is keyed by server and its current channel set', async () => {
  let now = 0;
  let calls = 0;
  const read = createVoicePresenceService({
    now: () => now,
    createClient: () => ({ async listParticipants() { calls++; return []; } }),
  });
  const a = read('one', ['b', 'a', 'a']);
  const b = read('one', ['a', 'b']);
  assert.equal(await a, await b);
  assert.equal(calls, 2);
  now = 3999;
  await read('one', ['a', 'b']);
  assert.equal(calls, 2);
  await read('two', ['a', 'b']);
  await read('one', ['a']);
  assert.equal(calls, 5);
  now = 4000;
  await read('one', ['a', 'b']);
  assert.equal(calls, 7);
});

test('failed lookups do not cache an empty answer', async () => {
  let fail = true;
  const read = createVoicePresenceService({ createClient: () => ({
    async listParticipants() { if (fail) throw new Error('test outage'); return []; },
  }) });
  assert.deepEqual(await read('server', ['voice']), { byChannel: {}, unavailableChannelIds: ['voice'] });
  fail = false;
  assert.deepEqual(await read('server', ['voice']), { byChannel: { voice: [] }, unavailableChannelIds: [] });
});
