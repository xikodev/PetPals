const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const sharp = require('sharp');
const { createListingsRouter } = require('../src/modules/listings/listings.routes');
const { createListingsRepository } = require('../src/modules/listings/listings.repository');
const { createAuthHandlers } = require('../src/modules/auth/auth.routes');

const valid = { service_type_id: 1, description: ' Dog walking ', rate: '12.50', rate_unit: 'hour',
  photo_url: 'https://example.com/photo.jpg', latitude: 45.8, longitude: 15.9 };

async function fixture(t) {
  const listings = new Map();
  const helpers = new Map([[12, { status: 'pending', suspended: false }], [99, { status: 'approved', suspended: false }]]);
  let nextId = 1;
  const app = express();
  app.use('/api/listings', createListingsRouter({
    csrf: createAuthHandlers({ config: { origin: 'https://petpals.example' } }).csrf,
    loadSession(req, res, next) {
      req.auth = { user: req.headers.authorization ? { id: Number(req.headers.authorization), role: req.headers['x-test-role'] || 'helper' } : null,
        session: { data: { csrf: 'csrf' } } };
      next();
    },
    repository: {
      async findTypes() { return [{ id: 1, name: 'walking' }]; },
      async findPublic(limit, offset) {
        return [...listings.values()].filter(l => l.status === 'published' && helpers.get(l.helper_id)?.status === 'approved' && !helpers.get(l.helper_id)?.suspended).slice(offset, offset + limit);
      },
      async findOwn(id) { return [...listings.values()].filter(l => l.helper_id === id); },
      async create(id, fields) {
        if (fields.description === 'Failure') throw new Error('private database details');
        if (fields.service_type_id !== 1) throw Object.assign(new Error('Choose an active service type.'), { status: 400 });
        const listing = { id: nextId++, helper_id: id, ...fields };
        listings.set(listing.id, listing);
        return listing;
      },
      async update(helperId, id, fields) {
        const listing = listings.get(id);
        if (!listing || listing.helper_id !== helperId || listing.status === 'removed' || (fields.service_type_id && fields.service_type_id !== 1)) return null;
        Object.assign(listing, fields);
        return listing;
      },
      async remove(helperId, id) {
        const listing = listings.get(id);
        if (!listing || listing.helper_id !== helperId) return false;
        listing.status = 'removed';
        return true;
      },
    },
  }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  return { listings, helpers, request: (method = 'GET', path = '', body, headers = {}, raw = false) => fetch(
    `http://127.0.0.1:${server.address().port}/api/listings${path}`, {
      method, headers: { authorization: '12', origin: 'https://petpals.example', 'x-csrf-token': 'csrf', 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    }) };
}

test('helper creates a draft, reloads, edits, publishes and removes a listing', async t => {
  const f = await fixture(t);
  const response = await f.request('POST', '', valid);
  assert.equal(response.status, 201);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const { listing } = await response.json();
  assert.equal(listing.helper_id, 12);
  assert.equal(listing.description, 'Dog walking');
  assert.equal(listing.status, 'draft');
  assert.deepEqual((await (await f.request('GET', '/mine')).json()).listings, [listing]);
  const edited = await f.request('PATCH', '/1', { rate: '15.00', status: 'published' });
  assert.equal(edited.status, 200);
  assert.equal((await edited.json()).listing.rate, '15.00');
  assert.equal((await f.request('DELETE', '/1')).status, 204);
  assert.equal(f.listings.get(1).status, 'removed');
  assert.equal((await f.request('PATCH', '/1', { status: 'published' })).status, 404);
  assert.equal((await f.request('DELETE', '/1')).status, 204);
});

test('unverified helpers can save published listings but only approved unsuspended helpers are visible', async t => {
  const f = await fixture(t);
  assert.equal((await f.request('POST', '', { ...valid, status: 'published' })).status, 201);
  for (const status of ['pending', 'rejected']) {
    f.helpers.get(12).status = status;
    assert.deepEqual((await (await f.request()).json()).listings, []);
    assert.equal((await (await f.request('GET', '/mine')).json()).listings.length, 1);
  }
  f.helpers.get(12).status = 'approved';
  assert.equal((await (await f.request()).json()).listings.length, 1);
  f.helpers.get(12).suspended = true;
  assert.deepEqual((await (await f.request()).json()).listings, []);
  f.helpers.get(12).suspended = false;
  await f.request('PATCH', '/1', { status: 'draft' });
  assert.deepEqual((await (await f.request()).json()).listings, []);
  await f.request('PATCH', '/1', { status: 'published' });
  await f.request('DELETE', '/1');
  assert.deepEqual((await (await f.request()).json()).listings, []);
});

test('public types and browse are anonymous; management requires helper role and CSRF', async t => {
  const f = await fixture(t);
  for (const path of ['', '/types']) assert.equal((await f.request('GET', path, undefined, { authorization: '' })).status, 200);
  for (const role of ['owner', 'administrator', '']) {
    const headers = role ? { 'x-test-role': role } : { authorization: '' };
    for (const [method, path, body] of [['GET', '/mine'], ['POST', '', valid], ['PATCH', '/1', { rate: 1 }], ['DELETE', '/1']]) {
      assert.equal((await f.request(method, path, body, headers)).status, role ? 403 : 401);
    }
  }
  for (const method of ['POST', 'PATCH', 'DELETE']) {
    for (const headers of [{ 'x-csrf-token': '' }, { origin: '' }, { origin: 'https://evil.example' }]) {
      assert.equal((await f.request(method, method === 'POST' ? '' : '/1', method === 'DELETE' ? undefined : valid, headers)).status, 403);
    }
  }
  assert.equal(f.listings.size, 0);
});

test('helpers cannot read through mine, edit, remove or take over another helper listing', async t => {
  const f = await fixture(t);
  await f.request('POST', '', valid);
  assert.deepEqual((await (await f.request('GET', '/mine?helper_id=12', undefined, { authorization: '99' })).json()).listings, []);
  assert.equal((await f.request('PATCH', '/1', { description: 'Stolen' }, { authorization: '99' })).status, 404);
  assert.equal((await f.request('DELETE', '/1', undefined, { authorization: '99' })).status, 404);
  assert.equal((await f.request('PATCH', '/1', { helper_id: 99 })).status, 400);
  assert.equal(f.listings.get(1).status, 'draft');
});

test('validates required fields, location, money, types, status, IDs, pagination and JSON', async t => {
  const f = await fixture(t);
  for (const key of Object.keys(valid)) {
    const body = { ...valid }; delete body[key];
    assert.equal((await f.request('POST', '', body)).status, 400, key);
  }
  for (const change of [{ latitude: 90.01 }, { latitude: -90.01 }, { longitude: 180.01 }, { longitude: -180.01 },
    { latitude: null }, { latitude: '45' }, { longitude: true }, { rate: -1 }, { rate: '1.001' }, { rate: 100000000 },
    { rate: null }, { rate: 'NaN' }, { rate: '1e2' }, { rate_unit: 'week' }, { description: ' ' }, { description: 'x'.repeat(5001) },
    { service_type_id: '1' }, { service_type_id: 0 }, { service_type_id: 2147483648 }, { status: 'removed' },
    { status: 'active' }, { photo_url: null }, { photo_url: 'http://example.com/a' }, { photo_url: 'https://a:b@example.com/a' },
    { helper_id: 99 }, { photo_data: 'data:image/png;base64,AAAA' }]) {
    assert.equal((await f.request('POST', '', { ...valid, ...change })).status, 400, JSON.stringify(change));
  }
  for (const body of [null, [], {}]) assert.equal((await f.request('POST', '', body)).status, 400);
  for (const id of ['0', '-1', 'abc', '2147483648']) assert.equal((await f.request('PATCH', `/${id}`, { rate: 1 })).status, 400);
  for (const query of ['limit=0', 'limit=101', 'offset=-1', 'limit=1&limit=2', 'helper_id=12']) {
    assert.equal((await f.request('GET', `?${query}`)).status, 400);
  }
  assert.equal((await f.request('POST', '', '{', {}, true)).status, 400);
  assert.equal((await f.request('POST', '', { ...valid, description: 'x'.repeat(600000) })).status, 413);
  assert.equal(f.listings.size, 0);
  assert.equal((await f.request('POST', '', { ...valid, latitude: -90, longitude: 180, rate: 0 })).status, 201);
});

test('uploaded listing photos reuse raster validation and normalization', async t => {
  const f = await fixture(t);
  const png = await sharp({ create: { width: 640, height: 480, channels: 3, background: '#365d4d' } }).png().toBuffer();
  const body = { ...valid, photo_data: `data:image/png;base64,${png.toString('base64')}` };
  delete body.photo_url;
  const response = await f.request('POST', '', body);
  assert.equal(response.status, 201);
  const { listing } = await response.json();
  assert.match(listing.photo_url, /^data:image\/jpeg;base64,/);
  const metadata = await sharp(Buffer.from(listing.photo_url.split(',')[1], 'base64')).metadata();
  assert.equal(metadata.width, 384);
  assert.equal(metadata.height, 384);
  assert.equal((await f.request('PATCH', '/1', { photo_data: 'data:image/png;base64,AAAA' })).status, 400);
});

test('missing listings, inactive types and database errors return safe responses', async t => {
  const f = await fixture(t);
  assert.equal((await f.request('POST', '', { ...valid, service_type_id: 99 })).status, 400);
  assert.equal((await f.request('PATCH', '/999', { rate: 1 })).status, 404);
  assert.equal((await f.request('DELETE', '/999')).status, 404);
  const response = await f.request('POST', '', { ...valid, description: 'Failure' });
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /private/);
});

test('repository scopes writes, soft deletes and reads current verification for every public query', async () => {
  const calls = [];
  const repo = createListingsRepository({ async query(sql, values) { calls.push({ sql, values }); return { rows: [{ id: 1 }] }; } });
  await repo.findTypes();
  await repo.findPublic(20, 10);
  assert.match(calls[0].sql, /is_active = TRUE/);
  const sql = calls[1].sql;
  for (const pattern of [/listing.status = 'published'/, /helper.role = 'helper'/, /helper.verification_status = 'approved'/,
    /helper.suspended_until <= CURRENT_TIMESTAMP/, /category.is_active = TRUE/, /LIMIT \$1 OFFSET \$2/]) assert.match(sql, pattern);
  assert.deepEqual(calls[1].values, [20, 10]);
  await repo.findOwn(12);
  await repo.create(12, { ...valid, status: 'draft' });
  await repo.update(12, 1, { description: "Quote ' here", service_type_id: 1 });
  await repo.remove(12, 1);
  assert.deepEqual(calls[3].values, [12, 1, valid.description, valid.rate, 'hour', valid.photo_url, 45.8, 15.9, 'draft']);
  assert.match(calls[3].sql, /WHERE EXISTS .*service_types WHERE id = \$2 AND is_active = TRUE/);
  for (const index of [2, 4, 5]) assert.match(calls[index].sql, /WHERE helper_id = \$1/);
  assert.match(calls[4].sql, /AND id = \$2 AND status <> 'removed'/);
  assert.match(calls[4].sql, /service_types WHERE id = \$3 AND is_active = TRUE/);
  assert.deepEqual(calls[4].values, [12, 1, 1, "Quote ' here"]);
  assert.match(calls[5].sql, /SET status = 'removed'/);
  assert.doesNotMatch(calls[5].sql, /DELETE FROM/);
  const empty = createListingsRepository({ async query() { return { rows: [] }; } });
  await assert.rejects(() => empty.create(12, valid), { status: 400 });
  assert.equal(await empty.update(12, 1, { rate: 1 }), null);
  assert.equal(await empty.remove(12, 1), false);
});
