const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createAdminRouter } = require('../src/modules/admin/admin.routes');
const { createAdminRepository } = require('../src/modules/admin/admin.repository');
const { createAuthHandlers } = require('../src/modules/auth/auth.routes');

// Exercise the real repository and HTTP routes with a transactional database double.
function database() {
  const users = [
    { id: 1, role: 'owner', verification_status: 'pending', created_at: '2026-01-01' },
    { id: 2, role: 'helper', verification_status: 'pending', created_at: '2026-01-02' },
    { id: 3, role: 'owner', verification_status: 'approved' },
    { id: 9, role: 'administrator', verification_status: 'pending' },
  ];
  const db = { users, actions: [], calls: [], releases: 0, failAudit: false };
  db.query = async (sql, values) => {
    db.calls.push({ sql, values });
    assert.match(sql, /verification_status = 'pending' AND role IN \('owner', 'helper'\)/);
    assert.match(sql, /ORDER BY created_at, id LIMIT \$1 OFFSET \$2/);
    return { rows: users.filter(u => u.verification_status === 'pending' && u.role !== 'administrator')
      .slice(values[1], values[1] + values[0]) };
  };
  db.connect = async () => {
    let snapshot;
    return {
      release() { db.releases++; },
      async query(sql, values) {
        db.calls.push({ sql, values });
        if (sql === 'BEGIN') snapshot = structuredClone({ users, actions: db.actions });
        else if (sql === 'ROLLBACK') {
          users.splice(0, users.length, ...snapshot.users);
          db.actions = snapshot.actions;
        } else if (sql.startsWith('SELECT')) {
          assert.match(sql, /WHERE id = \$1 AND deleted_at IS NULL FOR UPDATE/);
          return { rows: users.filter(u => u.id === values[0]) };
        } else if (sql.startsWith('UPDATE')) {
          assert.match(sql, /reviewed_by = \$3, reviewed_at = CURRENT_TIMESTAMP WHERE id = \$1/);
          const user = users.find(u => u.id === values[0]);
          Object.assign(user, { verification_status: values[1], reviewed_by: values[2], reviewed_at: '2026-12-16T12:00:00Z' });
          return { rows: [user] };
        } else if (sql.startsWith('INSERT')) {
          if (db.failAudit) throw new Error('private database details');
          db.actions.push(values);
        }
        return { rows: [] };
      },
    };
  };
  return db;
}

async function fixture(t) {
  const db = database();
  const app = express();
  app.use('/api/admin', createAdminRouter({ repository: createAdminRepository(db),
    csrf: createAuthHandlers({ config: { origin: 'https://petpals.example' } }).csrf,
    loadSession(req, res, next) {
      req.auth = { user: req.headers.authorization ? { id: 9, role: req.headers.authorization } : null,
        session: { data: { csrf: 'csrf' } } };
      next();
    },
  }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  return { db, request: (path = '', body, headers = {}, raw = false) => fetch(
    `http://127.0.0.1:${server.address().port}/api/admin/verifications${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: 'administrator', origin: 'https://petpals.example',
        'x-csrf-token': 'csrf', 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    }) };
}

test('pending queue is paginated, excludes admins and completed reviews, and is not cached', async t => {
  const f = await fixture(t);
  const response = await f.request('?limit=1&offset=1');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { profiles: [f.db.users[1]], limit: 1, offset: 1 });
  assert.equal((await (await f.request()).json()).profiles.length, 2);
});

test('anonymous users get 401 and owners/helpers get 403 on all verification endpoints', async t => {
  const f = await fixture(t);
  for (const role of ['', 'owner', 'helper']) {
    for (const [path, body] of [['', undefined], ['/1/approve', {}], ['/1/reject', { reason: 'Mismatch' }]]) {
      assert.equal((await f.request(path, body, { authorization: role })).status, role ? 403 : 401);
    }
  }
  assert.equal(f.db.calls.length, 0);
});

test('approve and reject persist session reviewer, time and audit action, removing profiles from queue', async t => {
  const f = await fixture(t);
  for (const [id, action, reason] of [[1, 'approve', undefined], [2, 'reject', ' Name mismatch ']]) {
    const response = await f.request(`/${id}/${action}`, reason ? { reason } : {});
    assert.equal(response.status, 200);
    const { profile } = await response.json();
    assert.equal(profile.verification_status, action === 'approve' ? 'approved' : 'rejected');
    assert.equal(profile.reviewed_by, 9);
    assert.ok(profile.reviewed_at);
  }
  assert.deepEqual(f.db.actions, [[9, 1, 'verification_approval', 'Profile approved.'],
    [9, 2, 'verification_rejection', 'Name mismatch']]);
  assert.deepEqual((await (await f.request()).json()).profiles, []);
  assert.equal(f.db.releases, 2);
});

test('review writes require CSRF token and trusted Origin', async t => {
  const f = await fixture(t);
  for (const action of ['approve', 'reject']) {
    for (const headers of [{ 'x-csrf-token': '' }, { 'x-csrf-token': 'wrong' },
      { origin: '' }, { origin: 'https://evil.example' }]) {
      assert.equal((await f.request(`/1/${action}`, { reason: 'Review' }, headers)).status, 403);
    }
  }
  assert.equal(f.db.calls.length, 0);
});

test('invalid IDs, pagination, privileged fields, reasons and malformed JSON fail before DB access', async t => {
  const f = await fixture(t);
  for (const id of ['0', '-1', 'abc', '1.5', '2147483648']) {
    assert.equal((await f.request(`/${id}/approve`, {})).status, 400);
  }
  for (const query of ['limit=0', 'limit=101', 'offset=-1', 'offset=2147483648', 'limit=1&limit=2', 'status=approved']) {
    assert.equal((await f.request(`?${query}`)).status, 400);
  }
  for (const body of [[], null, { reviewed_by: 4 }, { verification_status: 'approved' },
    { reason: '' }, { reason: ' ' }, { reason: 1 }, { reason: 'x'.repeat(1001) }]) {
    assert.equal((await f.request('/1/approve', body)).status, 400);
  }
  assert.equal((await f.request('/1/reject', {})).status, 400);
  assert.equal((await f.request('/1/approve', '{', {}, true)).status, 400);
  assert.equal((await f.request('/1/approve', { reason: 'x'.repeat(20000) })).status, 413);
  assert.equal(f.db.calls.length, 0);
});

test('missing/admin targets and repeated reviews do not create audit entries', async t => {
  const f = await fixture(t);
  for (const id of [9, 999]) assert.equal((await f.request(`/${id}/approve`, {})).status, 404);
  assert.equal((await f.request('/3/reject', { reason: 'No' })).status, 409);
  await f.request('/1/approve', {});
  assert.equal((await f.request('/1/reject', { reason: 'No' })).status, 409);
  assert.equal(f.db.actions.length, 1);
  assert.equal(f.db.releases, 5);
});

test('audit insertion failure rolls back the status change and returns a safe error', async t => {
  const f = await fixture(t);
  f.db.failAudit = true;
  const response = await f.request('/1/approve', {});
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /private/);
  assert.equal(f.db.users[0].verification_status, 'pending');
  assert.equal(f.db.users[0].reviewed_by, undefined);
  assert.deepEqual(f.db.actions, []);
  assert.equal(f.db.calls.at(-1).sql, 'ROLLBACK');
  assert.equal(f.db.releases, 1);
});
