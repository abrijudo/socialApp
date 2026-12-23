const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createRequireAuth } = require('./auth');

function response() {
  const res = {};
  res.status = (status) => { res.code = status; return res; };
  res.json = (body) => { res.body = body; return res; };
  return res;
}
const reqWithToken = () => ({ method: 'GET', path: '/bootstrap', headers: { authorization: 'Bearer fixture' } });
test('auth accepts an authenticated session and calls the next handler', async () => {
  const req = reqWithToken();
  let called = false;
  await createRequireAuth(() => ({ auth: { getUser: async () => ({ data: { user: { id: 'guest' } } }) } }))(req, response(), () => { called = true; });
  assert.equal(req.userId, 'guest');
  assert.equal(called, true);
});
test('auth distinguishes a temporary outage from an expired session', async () => {
  for (const [status, expected] of [[503, 503], [429, 503], [401, 401]]) {
    const res = response();
    await createRequireAuth(() => ({ auth: { getUser: async () => ({ error: { status } }) } }))(reqWithToken(), res, () => assert.fail());
    assert.equal(res.code, expected);
  }
});
test('presence-offline beacon can keep its existing body credential', async () => {
  const req = { method: 'POST', path: '/presence/offline', headers: {}, body: { token: 'fixture' } };
  let used;
  await createRequireAuth(() => ({ auth: { getUser: async (token) => { used = token; return { data: { user: { id: 'guest' } } }; } } }))(req, response(), () => {});
  assert.equal(used, 'fixture');
});
