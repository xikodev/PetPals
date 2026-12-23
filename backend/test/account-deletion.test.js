const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createUsersRouter } = require('../src/modules/users/users.routes');
const { createAuthHandlers } = require('../src/modules/auth/auth.routes');
const { createAuthRepository } = require('../src/modules/auth/auth.repository');
const { createAccountDeletion } = require('../src/modules/users/users.deletion');

async function fixture(t, options = {}) {
  const calls = [];
  let deleted = false;
  const auth = createAuthHandlers({ config: { cookieName: 'petpals', origin: 'https://petpals.example', secure: true }, repository: {
    async findSession(token) { return token === 'a'.repeat(43) && !deleted ? {
      purpose: 'authenticated', user_id: 12, data: { csrf: 'csrf' }, absolute_expires_at: new Date(Date.now() + 60000),
    } : null; },
    async findUserById() { return { id: 12, role: 'owner' }; },
    async touchSession() {},
  } });
  const app = express();
  app.use('/api/users', createUsersRouter({ ...auth, repository: {
    async deleteAccount(id) {
      calls.push(id);
      if (options.status) throw Object.assign(new Error(options.status === 409 ? 'Finish bookings first.' : 'private database details'), { status: options.status });
      if (options.missing) return false;
      deleted = true;
      return true;
    },
  } }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  return { calls, request: (body = { confirmation: 'DELETE' }, headers = {}, path = '/me') => fetch(
    `http://127.0.0.1:${server.address().port}/api/users${path}`, {
      method: 'DELETE', headers: { cookie: `petpals=${'a'.repeat(43)}`, origin: 'https://petpals.example',
        'x-csrf-token': 'csrf', 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
    }) };
}

test('deletion uses session identity, clears secure cookie and invalidates subsequent requests', async t => {
  const f = await fixture(t);
  const response = await f.request(undefined, {}, '/me?user_id=999');
  assert.equal(response.status, 204);
  assert.equal(await response.text(), '');
  const cookie = response.headers.get('set-cookie');
  assert.match(cookie, /petpals=;/);
  assert.match(cookie, /Expires=Thu, 01 Jan 1970/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  assert.match(cookie, /SameSite=Lax/);
  assert.deepEqual(f.calls, [12]);
  assert.equal((await f.request()).status, 401);
});

test('deletion requires auth, Origin, CSRF and explicit confirmation without extra fields', async t => {
  const f = await fixture(t);
  assert.equal((await f.request(undefined, { cookie: '' })).status, 401);
  for (const headers of [{ origin: '' }, { origin: 'https://evil.example' }, { 'x-csrf-token': '' }]) {
    assert.equal((await f.request(undefined, headers)).status, 403);
  }
  for (const body of [null, [], {}, { confirmation: 'delete' }, { confirmation: 'DELETE', user_id: 99 }]) {
    assert.equal((await f.request(body)).status, 400);
  }
  assert.equal((await f.request({ confirmation: 'x'.repeat(2000) })).status, 413);
  assert.equal((await f.request(undefined, {}, '/999')).status, 404);
  assert.deepEqual(f.calls, []);
});

test('deletion reports conflicts, missing accounts and safe failure messages', async t => {
  for (const [options, expected] of [[{ status: 409 }, 409], [{ status: 500 }, 503], [{ missing: true }, 404]]) {
    const f = await fixture(t, options);
    const response = await f.request();
    assert.equal(response.status, expected);
    assert.doesNotMatch(await response.text(), /private/);
    assert.doesNotMatch(response.headers.get('set-cookie') || '', /Expires=Thu, 01 Jan 1970/);
  }
});

function transactionFixture({ role = 'owner', otherAdmin = true, status = 'completed', missing = false, fail = false } = {}) {
  const calls = [];
  let released = false;
  const client = {
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.includes('SELECT id, role, google_subject')) return { rows: missing ? [] : [{ id: 12, role, google_subject: 'original-subject' }] };
      if (sql.includes("WHERE role = 'administrator'")) return { rows: otherAdmin ? [{ id: 13 }] : [] };
      if (sql.includes('SELECT booking.id')) return { rows: [{ id: 8, status }] };
      if (fail && sql.includes('UPDATE pets')) throw new Error('injected failure');
      return { rows: [] };
    },
    release() { released = true; },
  };
  return { calls, released: () => released, remove: createAccountDeletion({ async connect() { return client; } }) };
}

test('transaction scrubs profile and owned content, revokes sessions and preserves booking references', async () => {
  for (const role of ['owner', 'helper', 'administrator']) {
    const f = transactionFixture({ role });
    assert.equal(await f.remove(12), true);
    const sql = f.calls.map(call => call.sql).join('\n');
    assert.match(sql, /FOR UPDATE/);
    for (const table of ['bookings', 'reviews', 'disputes', 'admin_actions', 'service_listings', 'pets', 'users']) {
      assert.match(sql, new RegExp(`UPDATE ${table}`));
    }
    for (const table of ['auth_sessions', 'notifications', 'calendar_events', 'booking_messages', 'listing_availability']) {
      assert.match(sql, new RegExp(`DELETE FROM ${table}`));
    }
    assert.doesNotMatch(sql, /DELETE FROM (users|bookings|pets|service_listings)\b/);
    assert.match(sql, /calendar_credential_ref = NULL/);
    assert.match(sql, /deleted_at = CURRENT_TIMESTAMP/);
    const tombstone = f.calls.find(call => call.sql.startsWith('UPDATE users'));
    assert.equal(tombstone.values[0], 12);
    assert.match(tombstone.values[1], /^deleted-.*@deleted.invalid$/);
    assert.match(tombstone.values[2], /^deleted:/);
    assert.equal(f.calls.at(-1).sql, 'COMMIT');
    assert.ok(f.released());
  }
});

test('active bookings and last admin block deletion before any data mutation', async () => {
  for (const options of [{ status: 'requested' }, { status: 'accepted' }, { status: 'in_progress' }, { role: 'administrator', otherAdmin: false }]) {
    const f = transactionFixture(options);
    await assert.rejects(() => f.remove(12), { status: 409 });
    assert.equal(f.calls.at(-1).sql, 'ROLLBACK');
    assert.ok(f.calls.every(call => !/^(UPDATE|DELETE)/.test(call.sql)));
    assert.ok(f.released());
  }
});

test('cleanup failure rolls back; already deleted user is not scrubbed again', async () => {
  const failed = transactionFixture({ fail: true });
  await assert.rejects(() => failed.remove(12), /injected failure/);
  assert.equal(failed.calls.at(-1).sql, 'ROLLBACK');
  assert.ok(failed.released());
  const missing = transactionFixture({ missing: true });
  assert.equal(await missing.remove(12), false);
  assert.equal(missing.calls.at(-1).sql, 'COMMIT');
  assert.ok(missing.released());
});

test('both session lookup and Google subject lookup exclude deleted accounts', async () => {
  const calls = [];
  const repository = createAuthRepository({ async query(sql) { calls.push(sql); return { rows: [] }; } });
  assert.equal(await repository.findUserById(12), null);
  assert.equal(await repository.findUserBySubject('old-subject'), null);
  assert.ok(calls.every(sql => sql.includes('deleted_at IS NULL')));
});
