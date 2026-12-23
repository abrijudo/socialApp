const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function harness(responses) {
  const calls = [];
  const sb = { from(table) {
    assert.equal(table, 'profiles');
    const chain = {
      select() { return this; },
      eq(key, value) { calls.push(['eq', key, value]); return this; },
      update(patch) { calls.push(['update', { ...patch }]); return this; },
      upsert(row, options) { calls.push(['upsert', { ...row }, { ...options }]); return this; },
      async maybeSingle() { assert.ok(responses.length); return responses.shift(); },
    };
    return chain;
  } };
  const path = require.resolve('./bootstrapService');
  const context = {
    module: { exports: {} },
    require(name) {
      if (name === './supabaseAdmin') return { getSupabaseAdmin: () => sb };
      if (name === '../lib/apiHelpers') return {};
      throw Error('Unexpected module: ' + name);
    },
  };
  vm.runInNewContext(fs.readFileSync(path, 'utf8'), context, { filename: path });
  return { ensureProfile: context.module.exports.ensureProfile, calls };
}

const oldProfile = { user_id: 'user-id', username: 'owner', display_name: 'Nombre personal', status: 'dnd' };

test('bootstrap touches only last_login on an existing profile', async () => {
  const { ensureProfile, calls } = harness([{ data: oldProfile }]);
  assert.equal(await ensureProfile({ userId: 'user-id', username: 'old-name', touchLastLogin: true }), oldProfile);
  assert.deepEqual(Object.keys(calls[0][1]), ['last_login']);
  assert.deepEqual(calls[1], ['eq', 'user_id', 'user-id']);
});

test('other profile consumers perform no writes on existing rows', async () => {
  const { ensureProfile, calls } = harness([{ data: oldProfile }]);
  assert.equal(await ensureProfile({ userId: 'user-id', username: 'different' }), oldProfile);
  assert.deepEqual(calls, [['eq', 'user_id', 'user-id']]);
});

test('initial profile setup uses a non-overwriting insert', async () => {
  const { ensureProfile, calls } = harness([{ data: null }, { data: oldProfile }]);
  await ensureProfile({ userId: 'user-id', username: 'NewName' });
  assert.equal(calls[1][1].display_name, 'NewName');
  assert.equal(calls[1][1].username, 'newname');
  assert.deepEqual(calls[1][2], { onConflict: 'user_id', ignoreDuplicates: true });
});

test('concurrent setup uses the first stored profile', async () => {
  for (const insertResult of [{ data: null }, { error: { code: '23505' } }]) {
    const { ensureProfile } = harness([{ data: null }, insertResult, { data: oldProfile }]);
    assert.equal(await ensureProfile({ userId: 'user-id', username: 'different' }), oldProfile);
  }
});

test('username collision with another account stays an error', async () => {
  const { ensureProfile } = harness([{ data: null }, { error: { code: '23505' } }, { data: null }]);
  await assert.rejects(ensureProfile({ userId: 'user-id', username: 'taken' }), /nombre está escogido/);
});

test('bootstrap lists only member workspaces, opens preferred one, and ignores stale preferences', async () => {
  const calls = [];
  const servers = [{ id: 'one', name: 'One' }, { id: 'two', name: 'Two' }];
  const sb = { from(table) {
    const filters = {};
    let select;
    return {
      select(columns) { select = columns; return this; },
      update() { return this; },
      eq(key, value) { filters[key] = value; return this; },
      in(key, values) { filters[key] = values; return this; },
      order() { return this; },
      maybeSingle() { return Promise.resolve({ data: oldProfile }); },
      single() {
        return Promise.resolve({ data: table === 'servers'
          ? servers.find((item) => item.id === filters.id) : { role: 'member' } });
      },
      then(resolve) {
        calls.push({ table, select, filters });
        if (table === 'servers') return resolve({ data: servers.filter((item) => filters.id.includes(item.id)).reverse() });
        if (table === 'server_members' && select === 'server_id') return resolve({ data: [{ server_id: 'one' }, { server_id: 'two' }] });
        return resolve({ data: [] });
      },
    };
  } };
  const path = require.resolve('./bootstrapService');
  const context = {
    module: { exports: {} },
    require(name) {
      if (name === './supabaseAdmin') return { getSupabaseAdmin: () => sb };
      if (name === '../lib/apiHelpers') return { listDmChannelSummaries: async () => [{ id: 'dm' }] };
      throw Error('Unexpected module: ' + name);
    },
  };
  vm.runInNewContext(fs.readFileSync(path, 'utf8'), context, { filename: path });
  const bootstrap = context.module.exports.getBootstrapPayload;
  const preferred = await bootstrap({ userId: 'user-id', username: 'name', preferredServerId: 'two' });
  assert.equal(preferred.server.id, 'two');
  assert.equal(preferred.servers.map((item) => item.id).join(','), 'one,two');
  assert.equal(preferred.dmChannels[0].id, 'dm');
  assert.equal(calls.find((call) => call.table === 'server_members').filters.user_id, 'user-id');
  assert.equal(calls.find((call) => call.table === 'channels').filters.server_id, 'two');
  const fallback = await bootstrap({ userId: 'user-id', username: 'name', preferredServerId: 'nonmember' });
  assert.equal(fallback.server.id, 'one');
  const denied = await bootstrap({ userId: 'user-id', username: 'name', requestedServerId: 'nonmember' });
  assert.equal(denied.server, null);
  assert.equal(denied.channels.length, 0);
});
