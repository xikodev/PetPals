const test = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { createDatabaseConfig } = require('../src/db/config');
const { createAvailabilityRepository } = require('../src/modules/availability/availability.repository');
const { createListingsRepository } = require('../src/modules/listings/listings.repository');
const { isIntervalAvailable } = require('../src/modules/availability/availability.service');

test('PostgreSQL: migration, CRUD, visibility, rollback, booking intervals and concurrent overlap', {
  skip: process.env.AVAILABILITY_INTEGRATION !== '1', timeout: 60000,
}, async t => {
  require('../src/config/environment');
  const config = process.env.TEST_DATABASE_URL
    ? { connectionString: process.env.TEST_DATABASE_URL, connectionTimeoutMillis: 10000 }
    : createDatabaseConfig();
  const schema = 'availability_test_' + randomUUID().replaceAll('-', '');
  const admin = new Pool(config);
  let pool;
  let created = false;
  t.after(async () => {
    if (pool) await pool.end();
    try { if (created) await admin.query(`DROP SCHEMA "${schema}" CASCADE`); }
    finally { await admin.end(); }
  });
  // Never create extensions or touch application tables in the configured DB.
  const extension = await admin.query(`SELECT 1 FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
    WHERE e.extname = 'btree_gist' AND n.nspname = 'public'`);
  assert.equal(extension.rowCount, 1, 'Integration database must already have btree_gist installed in public.');
  await admin.query(`CREATE SCHEMA "${schema}"`);
  created = true;
  pool = new Pool({ ...config, max: 4, options: `-c search_path=${schema},public` });
  for (const migration of ['001_initial_schema.sql', '005_listing_availability.sql']) {
    await pool.query(await readFile(path.join(__dirname, '../migrations', migration), 'utf8'));
  }
  await pool.query(`INSERT INTO users (first_name, last_name, email, role, google_subject, verification_status)
    VALUES ('Test', 'Helper', 'helper@example.test', 'helper', 'helper', 'approved'),
    ('Test', 'Owner', 'owner@example.test', 'owner', 'owner', 'approved');`);
  const listings = createListingsRepository(pool);
  const listing = await listings.create(1, { service_type_id: 1, description: 'Integration test', rate: '12.00',
    rate_unit: 'hour', photo_url: 'https://example.test/photo.jpg', latitude: 0, longitude: 0, status: 'published' });
  const repo = createAvailabilityRepository(pool);
  const hour = n => `2027-01-10T${String(n).padStart(2, '0')}:00:00Z`;
  const period = (from, to, kind = 'available') => ({ starts_at: hour(from), ends_at: hour(to), kind });
  const range = period(0, 23);
  const read = helperId => repo.find(listing.id, helperId, range);
  assert.deepEqual(await read(null), { availability: [], booked: [] });
  await repo.replace(1, listing.id, [period(9, 12), period(12, 17), period(10, 11, 'blocked')]);
  let result = await read(null);
  assert.equal(result.availability.length, 3);
  assert.equal(isIntervalAvailable(result.availability, hour(9), hour(12)), false);
  const block = result.availability.find(p => p.kind === 'blocked');
  await repo.update(1, listing.id, block.id, period(17, 18, 'blocked'));
  result = await read(null);
  assert.equal(isIntervalAvailable(result.availability, hour(9), hour(17)), true);
  await repo.remove(1, listing.id, block.id);
  await assert.rejects(() => repo.remove(1, listing.id, block.id), { status: 404 });
  await assert.rejects(() => repo.create(2, listing.id, period(18, 19)), { status: 404 });
  await assert.rejects(() => repo.update(1, listing.id, 999, period(18, 19)), { status: 404 });
  const before = (await read(null)).availability;
  await assert.rejects(() => repo.replace(1, listing.id, [period(8, 12), period(10, 13)]), { status: 409 });
  assert.deepEqual((await read(null)).availability, before, 'failed replacement preserves old rows');
  await repo.replace(1, listing.id, []);
  const concurrent = await Promise.allSettled([
    repo.create(1, listing.id, period(9, 12)), repo.create(1, listing.id, period(10, 13)),
  ]);
  assert.equal(concurrent.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(concurrent.find(r => r.status === 'rejected').reason.status, 409);
  await repo.replace(1, listing.id, [period(9, 17)]);
  await pool.query("UPDATE users SET verification_status = 'pending' WHERE id = 1");
  await assert.rejects(() => read(null), { status: 404 });
  assert.equal((await read(1)).availability.length, 1);
  await pool.query("UPDATE users SET verification_status = 'approved', suspended_until = CURRENT_TIMESTAMP + interval '1 day' WHERE id = 1");
  await assert.rejects(() => read(null), { status: 404 });
  await pool.query('UPDATE users SET suspended_until = NULL WHERE id = 1');
  await pool.query('UPDATE service_types SET is_active = FALSE WHERE id = 1');
  await assert.rejects(() => read(null), { status: 404 });
  await pool.query('UPDATE service_types SET is_active = TRUE WHERE id = 1');
  await pool.query("UPDATE service_listings SET status = 'draft' WHERE id = $1", [listing.id]);
  await assert.rejects(() => read(null), { status: 404 });
  assert.equal((await read(1)).availability.length, 1);
  await pool.query("UPDATE service_listings SET status = 'published' WHERE id = $1", [listing.id]);
  await pool.query("INSERT INTO pets (owner_id, name, species, birth_date, photo_url) VALUES (2, 'Pet', 'dog', '2020-01-01', 'https://example.test/pet.jpg')");
  for (const [index, status] of ['requested', 'declined', 'accepted', 'in_progress', 'completed'].entries()) {
    await pool.query(`INSERT INTO bookings (listing_id, owner_id, pet_id, starts_at, ends_at, status,
      street, house_number, postal_code, city, country_code, latitude, longitude,
      agreed_rate, agreed_rate_unit, total_price, service_description)
      VALUES ($1, 2, 1, $2, $3, $4, 'Private street', '1', '10000', 'Zagreb', 'HR', 0, 0, 12, 'hour', 12, 'Care')`,
    [listing.id, hour(9 + index), hour(10 + index), status]);
  }
  result = await read(null);
  assert.equal(result.booked.length, 3);
  assert.deepEqual(Object.keys(result.booked[0]).sort(), ['ends_at', 'starts_at']);
  const occupied = result.booked.map(p => ({ ...p, kind: 'blocked' }));
  assert.equal(isIntervalAvailable([...result.availability, ...occupied], hour(11), hour(12)), false);
  assert.equal(isIntervalAvailable([...result.availability, ...occupied], hour(9), hour(10)), true);
  await repo.replace(1, listing.id, []);
  assert.equal((await read(null)).booked.length, 3, 'availability edits preserve reservations');
  await listings.remove(1, listing.id);
  await assert.rejects(() => read(1), { status: 404 });
  await assert.rejects(() => repo.replace(1, listing.id, []), { status: 404 });
});
