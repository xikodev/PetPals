const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { periodFields, readRange, scheduleFields, isIntervalAvailable } = require('../src/modules/availability/availability.service');
const { createAvailabilityRouter } = require('../src/modules/availability/availability.routes');
const { createAvailabilityRepository } = require('../src/modules/availability/availability.repository');
const { createAuthHandlers } = require('../src/modules/auth/auth.routes');

const time = hour => `2027-01-10T${String(hour).padStart(2, '0')}:00:00Z`;
const period = (start = 9, end = 17, kind = 'available') => ({ starts_at: time(start), ends_at: time(end), kind });
const query = `?from=${time(0)}&to=${time(23)}`;

test('period validation requires real dates, explicit offsets and exact fields', () => {
  assert.deepEqual(periodFields({ ...period(), starts_at: '2027-01-10T10:00:00+01:00' }), {
    starts_at: '2027-01-10T09:00:00.000Z', ends_at: '2027-01-10T17:00:00.000Z', kind: 'available',
  });
  for (const body of [null, [], {}, { ...period(), listing_id: 2 }, period(10, 10), period(11, 10),
    { ...period(), kind: 'booked' }, ...['2027-02-29T10:00:00Z', '2027-02-30T10:00:00Z',
      '2027-01-10', '2027-01-10T10:00:00', '2027-13-10T10:00:00Z', '2027-01-10T24:00:00Z',
      '2027-01-10T10:00:00+24:00', '2027-01-10T10:00:00+01:60', null, 123]
      .map(starts_at => ({ ...period(), starts_at }))]) {
    assert.throws(() => periodFields(body), { status: 400 });
  }
  // Calendar days across a daylight-saving transition are not necessarily 24h.
  const dst = periodFields({ starts_at: '2027-03-28T00:00:00+01:00', ends_at: '2027-03-29T00:00:00+02:00', kind: 'blocked' });
  assert.equal(Date.parse(dst.ends_at) - Date.parse(dst.starts_at), 23 * 3600000);
  assert.throws(() => readRange({ from: time(0), to: time(23), extra: 'x' }), { status: 400 });
  assert.throws(() => readRange({ from: [time(0), time(1)], to: time(23) }), { status: 400 });
  assert.throws(() => readRange({ from: time(0), to: '2029-01-01T00:00:00Z' }), { status: 400 });
});

test('blocks win; gaps and empty calendars are unavailable; touching windows cover continuously', () => {
  assert.equal(isIntervalAvailable([], time(9), time(10)), false);
  assert.equal(isIntervalAvailable([period()], time(9), time(17)), true);
  assert.equal(isIntervalAvailable([period()], time(8), time(10)), false);
  assert.equal(isIntervalAvailable([period()], time(16), time(18)), false);
  assert.equal(isIntervalAvailable([period(9, 12), period(12, 17)], time(10), time(16)), true);
  assert.equal(isIntervalAvailable([period(9, 12), period(13, 17)], time(10), time(16)), false);
  for (const block of [period(8, 10, 'blocked'), period(16, 18, 'blocked'), period(11, 12, 'blocked'), period(8, 18, 'blocked')]) {
    assert.equal(isIntervalAvailable([period(), block], time(9), time(17)), false);
  }
  assert.equal(isIntervalAvailable([period(), period(8, 9, 'blocked'), period(17, 18, 'blocked')], time(9), time(17)), true);
  assert.equal(isIntervalAvailable([period()], time(10), time(10)), false);
});

test('bulk schedules allow empty and cross-kind overlap, reject same-kind overlap and excess data', () => {
  assert.deepEqual(scheduleFields({ periods: [] }), []);
  assert.equal(scheduleFields({ periods: [period(), period(10, 11, 'blocked')] }).length, 2);
  assert.equal(scheduleFields({ periods: [period(9, 12), period(12, 17)] }).length, 2);
  assert.throws(() => scheduleFields({ periods: [period(), period(10, 11)] }), { status: 409 });
  for (const body of [{}, [], { periods: [], helper_id: 3 }, { periods: Array(501).fill(period()) }]) {
    assert.throws(() => scheduleFields(body), { status: 400 });
  }
});

async function fixture(t) {
  let periods = [];
  let nextId = 1;
  const state = { visible: true, removed: false, booked: [] };
  const missing = () => Object.assign(new Error('Not found'), { status: 404 });
  function own(helperId, listingId) {
    if (helperId !== 12 || listingId !== 1 || state.removed) throw missing();
  }
  const app = express();
  app.use('/api/listings', createAvailabilityRouter({
    csrf: createAuthHandlers({ config: { origin: 'https://petpals.example' } }).csrf,
    loadSession(req, res, next) {
      req.auth = { user: req.headers.authorization ? { id: Number(req.headers.authorization), role: req.headers['x-role'] || 'helper' } : null,
        session: { data: { csrf: 'csrf' } } };
      next();
    },
    repository: {
      async find(listingId, helperId) {
        if (listingId === 500) throw new Error('private database detail');
        if (listingId !== 1 || state.removed || (!state.visible && helperId !== 12)) throw missing();
        return { availability: periods, booked: state.booked };
      },
      async replace(helperId, listingId, values) {
        own(helperId, listingId);
        periods = values.map(value => ({ id: nextId++, listing_id: listingId, ...value }));
        return periods;
      },
      async create(helperId, listingId, value) {
        own(helperId, listingId);
        scheduleFields({ periods: [...periods.map(({ starts_at, ends_at, kind }) => ({ starts_at, ends_at, kind })), value] });
        const row = { id: nextId++, listing_id: listingId, ...value };
        periods.push(row);
        return row;
      },
      async update(helperId, listingId, id, value) {
        own(helperId, listingId);
        const row = periods.find(p => p.id === id);
        if (!row) throw missing();
        Object.assign(row, value);
        return row;
      },
      async remove(helperId, listingId, id) {
        own(helperId, listingId);
        if (!periods.some(p => p.id === id)) throw missing();
        periods = periods.filter(p => p.id !== id);
      },
    },
  }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  return { state, request: (method = 'GET', path = '/1/availability' + query, body, headers = {}, raw = false) => fetch(
    `http://127.0.0.1:${server.address().port}/api/listings${path}`, {
      method, headers: { authorization: '12', origin: 'https://petpals.example', 'x-csrf-token': 'csrf', 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    }) };
}

test('HTTP save, read, block, check, edit, unblock, replace and clear schedule', async t => {
  const f = await fixture(t);
  const path = '/1/availability';
  const saved = await f.request('PUT', path, { periods: [period()] });
  assert.equal(saved.status, 200);
  assert.equal(saved.headers.get('cache-control'), 'no-store');
  assert.equal((await (await f.request()).json()).availability.length, 1);
  const check = () => f.request('GET', path + `/check?from=${time(10)}&to=${time(11)}`).then(r => r.json());
  assert.deepEqual(await check(), { available: true });
  const blocked = await f.request('POST', path, period(10, 11, 'blocked'));
  assert.equal(blocked.status, 201);
  const id = (await blocked.json()).period.id;
  assert.deepEqual(await check(), { available: false });
  assert.equal((await f.request('PUT', path + '/' + id, period(11, 12, 'blocked'))).status, 200);
  assert.deepEqual(await check(), { available: true });
  assert.equal((await f.request('DELETE', path + '/' + id)).status, 204);
  assert.equal((await f.request('DELETE', path + '/' + id)).status, 404);
  f.state.booked = [{ starts_at: time(10), ends_at: time(11) }];
  assert.deepEqual(await check(), { available: false });
  assert.deepEqual((await (await f.request()).json()).booked, f.state.booked);
  assert.equal((await f.request('PUT', path, { periods: [] })).status, 200);
  f.state.booked = [];
  assert.deepEqual(await check(), { available: false });
});

test('HTTP visibility, role, ownership and CSRF apply to every operation', async t => {
  const f = await fixture(t);
  const path = '/1/availability';
  assert.equal((await f.request('GET', path + query, undefined, { authorization: '' })).status, 200);
  f.state.visible = false;
  assert.equal((await f.request()).status, 200);
  for (const headers of [{ authorization: '' }, { authorization: '99' }, { 'x-role': 'owner' }]) {
    assert.equal((await f.request('GET', path + query, undefined, headers)).status, 404);
  }
  const writes = [['POST', path, period()], ['PUT', path, { periods: [] }], ['PUT', path + '/1', period()], ['DELETE', path + '/1']];
  for (const [method, url, body] of writes) {
    for (const [headers, expected] of [[{ authorization: '' }, 401], [{ 'x-role': 'owner' }, 403],
      [{ 'x-role': 'administrator' }, 403], [{ authorization: '99' }, 404],
      [{ 'x-csrf-token': '' }, 403], [{ origin: 'https://evil.example' }, 403], [{ origin: '' }, 403]]) {
      assert.equal((await f.request(method, url, body, headers)).status, expected, method);
    }
  }
  f.state.removed = true;
  assert.equal((await f.request()).status, 404);
  assert.equal((await f.request('POST', path, period())).status, 404);
});

test('HTTP rejects malformed inputs and hides unexpected database errors', async t => {
  const f = await fixture(t);
  const path = '/1/availability';
  for (const id of ['0', '-1', 'abc', '2147483648']) assert.equal((await f.request('GET', `/${id}/availability${query}`)).status, 400);
  for (const suffix of ['', '?from=bad&to=bad', query + '&from=' + time(1), query + '&helper_id=99']) {
    assert.equal((await f.request('GET', path + suffix)).status, 400);
  }
  assert.equal((await f.request('POST', path, '{', {}, true)).status, 400);
  assert.equal((await f.request('POST', path, { ...period(), extra: 'x' })).status, 400);
  assert.equal((await f.request('POST', path, { ...period(), kind: 'x'.repeat(17000) })).status, 413);
  assert.equal((await f.request('PUT', path, { periods: [period(), period(10, 11)] })).status, 409);
  const failure = await f.request('GET', '/500/availability' + query);
  assert.equal(failure.status, 503);
  assert.doesNotMatch(await failure.text(), /private database/);
});

test('repository uses one visibility snapshot and exposes only booked intervals', async () => {
  let sql;
  let values;
  const repo = createAvailabilityRepository({ async query(text, params) {
    sql = text; values = params;
    return { rows: [{ availability: [], booked: [] }] };
  } });
  assert.deepEqual(await repo.find(1, null, period()), { availability: [], booked: [] });
  assert.deepEqual(values, [1, null, time(9), time(17)]);
  for (const pattern of [/verification_status = 'approved'/, /suspended_until <= CURRENT_TIMESTAMP/,
    /category.is_active = TRUE/, /listing.status = 'published'/, /listing.helper_id = \$2/,
    /SELECT starts_at, ends_at FROM bookings/, /'accepted', 'in_progress', 'completed'/,
    /starts_at < \$4 AND ends_at > \$3/]) assert.match(sql, pattern);
  assert.doesNotMatch(sql, /street|owner_id|pet_id|email/);
});

test('repository locks the owned listing, rolls back failures, and releases connections', async () => {
  for (const scenario of ['success', 'missing', 'overlap', 'failure', 'empty']) {
    const calls = [];
    let released = false;
    const repo = createAvailabilityRepository({ async connect() { return {
      async query(sql) {
        calls.push(sql);
        if (sql.includes('FOR UPDATE')) return { rows: scenario === 'missing' ? [] : [{ id: 1 }] };
        if (sql.startsWith('INSERT')) {
          if (scenario === 'overlap') throw Object.assign(new Error('constraint detail'), { code: '23P01' });
          if (scenario === 'failure') throw new Error('connection lost');
          return { rows: scenario === 'empty' ? [] : [{ id: 1 }] };
        }
        return { rows: [] };
      },
      release() { released = true; },
    }; } });
    const action = () => repo.replace(12, 1, scenario === 'empty' ? [] : [period()]);
    if (scenario === 'success' || scenario === 'empty') {
      assert.deepEqual(await action(), scenario === 'empty' ? [] : [{ id: 1 }]);
      assert.equal(calls.at(-1), 'COMMIT');
    } else {
      await assert.rejects(action, scenario === 'missing' ? { status: 404 } : scenario === 'overlap' ? { status: 409 } : /connection lost/);
      assert.equal(calls.at(-1), 'ROLLBACK');
    }
    assert.match(calls[1], /helper_id = \$2 AND status <> 'removed' FOR UPDATE/);
    assert.equal(released, true);
  }
});
