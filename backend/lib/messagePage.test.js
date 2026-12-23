const assert = require('node:assert/strict');
const { test } = require('node:test');
const { applyMessagePage, parseMessagePage } = require('./messagePage');

const before = '2026-12-15T00:00:00.123456+00:00';
const beforeId = 'c0d0e0f0-020a-4b2c-a102-010203040506';

function mockQuery() {
  const calls = [];
  const query = { calls };
  for (const method of ['or', 'lt', 'order', 'limit']) {
    query[method] = (...args) => { calls.push([method, ...args]); return query; };
  }
  return query;
}

test('history keeps microseconds and includes an id tiebreaker', () => {
  const page = parseMessagePage({ before, beforeId, limit: '2' });
  assert.deepEqual(page, { before, beforeId, limit: 2 });
  const result = applyMessagePage(mockQuery(), page);
  assert.deepEqual(result.calls, [
    ['order', 'created_at', { ascending: false }],
    ['order', 'id', { ascending: false }],
    ['limit', 3],
    ['or', `created_at.lt."${before}",and(created_at.eq."${before}",id.lt.${beforeId})`],
  ]);
});

test('older clients can send only the date and first pages need no cursor', () => {
  const result = applyMessagePage(mockQuery(), parseMessagePage({ before }));
  assert.deepEqual(result.calls.at(-1), ['lt', 'created_at', before]);
  assert.equal(applyMessagePage(mockQuery(), parseMessagePage({})).calls.length, 3);
});

test('missing cursor component and an out of range page size are rejected', () => {
  assert.equal(parseMessagePage({ beforeId }), null);
  assert.equal(parseMessagePage({ limit: '0' }), null);
  assert.equal(parseMessagePage({ limit: '101' }), null);
});
