const assert = require('node:assert/strict');
const { after, before, beforeEach, test } = require('node:test');

/** Sustituye auth, base de datos y almacenamiento: nada sale de este proceso. */
function stub(path, exports) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

const MESSAGE = '11111111-1111-4111-8111-111111111111';
const MAX_SIZE = 25 * 1024 * 1024;
let role;
let permissions;
let writes;
let uploaded;
let signed;

function query(table) {
  let single = false;
  let filters = {};
  const builder = {
    select: () => builder,
    order: () => builder,
    in: () => builder,
    eq: (key, value) => { filters = { ...filters, [key]: value }; return builder; },
    maybeSingle: () => { single = true; return builder; },
    single: () => { single = true; return builder; },
    insert: (row) => { writes.push({ table, row }); filters = { id: MESSAGE }; return builder; },
    upsert: (row) => { writes.push({ table, row }); return builder; },
    then: (resolve) => resolve({ data: rows(table, single, filters), error: null }),
  };
  return builder;
}
function rows(table, single, filters) {
  if (table === 'server_members') return single ? (role ? { role } : null) : [{ user_id: 'friend', role: 'member' }];
  if (table === 'messages') return filters.id === MESSAGE ? { channel_id: 'channel' } : null;
  if (table === 'channel_permissions') return permissions;
  if (table === 'channels') return { id: 'channel', server_id: 'server' };
  return single ? null : [];
}

stub('./services/supabaseAdmin', { getSupabaseAdmin: () => ({ from: query }) });
stub('./services/storageService', {
  MAX_SIZE,
  ALLOWED_TYPES: ['image/'],
  createMediaUpload: async (input) => { signed.push(input); return { uploadUrl: 'https://example.test/put', url: 'https://example.test/file' }; },
  uploadMedia: async ({ buffer }) => { uploaded = buffer.length; return 'https://example.test/file'; },
});
stub('./middleware/auth', {
  requireAuth: (req, res, next) => {
    if (!req.headers.authorization) return res.status(401).json({ error: 'No autorizado.' });
    req.userId = 'me';
    return next();
  },
});

let server;
let base;
before(async () => {
  server = require('./app').listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => { server.close(); server.closeAllConnections(); });
beforeEach(() => { role = null; permissions = null; writes = []; uploaded = null; signed = []; });

function send(method, path, body, headers = { authorization: 'Bearer fixture' }) {
  return fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body && JSON.stringify(body),
  });
}

test('malformed friend requests get a 400 and leave the server running', async () => {
  assert.equal((await send('POST', '/friends/request', { targetUsername: 123 })).status, 400);
  assert.equal((await send('PATCH', '/friends/respond', { friendshipId: 'x' })).status, 400);
  assert.equal((await send('GET', '/health')).status, 200);
});

test('only members can list the members of a server', async () => {
  assert.equal((await send('GET', '/servers/server/members')).status, 403);
  role = 'member';
  const res = await send('GET', '/servers/server/members');
  assert.equal(res.status, 200);
  assert.equal((await res.json())[0].user_id, 'friend');
});

test('only members of the channel can react to its messages', async () => {
  const path = `/messages/${MESSAGE}/reactions`;
  assert.equal((await send('POST', path, { emoji: '👍' })).status, 403);
  assert.equal(writes.length, 0);
  role = 'member';
  assert.equal((await send('POST', path, { emoji: '👍' })).status, 200);
  assert.equal(writes.length, 1);
  assert.equal((await send('POST', '/messages/22222222-2222-4222-8222-222222222222/reactions', { emoji: '👍' })).status, 404);
});

test('uploads accept files up to the advertised size, other routes stay at 1 MB', async () => {
  const data = Buffer.alloc(MAX_SIZE).toString('base64');
  assert.equal((await send('POST', '/upload', { data, mimeType: 'image/png' })).status, 200);
  assert.equal(uploaded, MAX_SIZE);
  assert.equal((await send('POST', '/messages', { text: 'x'.repeat(1_100_000) })).status, 413);
});

test('uploads are rejected before reading the body without a session', async () => {
  assert.equal((await send('POST', '/upload', { data: 'AAAA' }, {})).status, 401);
});

test('direct uploads are only signed for allowed types and sizes', async () => {
  const file = { mimeType: 'image/png', fileName: 'foto.png', size: MAX_SIZE };
  assert.equal((await send('POST', '/upload/sign', { ...file, mimeType: 'text/html' })).status, 400);
  assert.equal((await send('POST', '/upload/sign', { ...file, size: MAX_SIZE + 1 })).status, 413);
  assert.equal((await send('POST', '/upload/sign', { mimeType: 'image/png' })).status, 400);
  assert.equal((await send('POST', '/upload/sign', file, {})).status, 401);
  assert.equal(signed.length, 0);
  const res = await send('POST', '/upload/sign', file);
  assert.deepEqual(await res.json(), { uploadUrl: 'https://example.test/put', url: 'https://example.test/file' });
  assert.deepEqual(signed, [{ fileName: 'foto.png', userId: 'me' }]);
});

test('sending a message honours the channel permission of the role', async () => {
  const message = { channelId: 'channel', text: 'hola' };
  assert.equal((await send('POST', '/messages', message)).status, 403);
  role = 'member';
  permissions = { can_send_message: false };
  assert.equal((await send('POST', '/messages', message)).status, 403);
  assert.equal(writes.length, 0);
  for (const allowed of [null, { can_send_message: null }, { can_send_message: true }]) {
    permissions = allowed;
    assert.equal((await send('POST', '/messages', message)).status, 200);
  }
  assert.equal(writes.length, 3);
});

test('invalid input is a readable 400, not a 500', async () => {
  const res = await send('POST', '/messages', { channelId: 'channel', text: 'x'.repeat(1001) });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: 'Datos no válidos: revisa «text».' });
  role = 'member';
  assert.equal((await send('POST', '/messages', { channelId: 'channel', messageType: 'image', text: 'x' })).status, 400);
});
