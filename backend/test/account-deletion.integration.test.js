const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { createAccountDeletion } = require('../src/modules/users/users.deletion');
const { createAuthRepository } = require('../src/modules/auth/auth.repository');

// Explicit opt-in; never loads backend/.env or its production connection.
const connectionString = process.env.TEST_DATABASE_URL;
async function fixture(t) {
  const url = new URL(connectionString);
  assert.ok(['localhost', '127.0.0.1'].includes(url.hostname), 'Use a disposable local PostgreSQL database.');
  const schema = `deletion_${randomUUID().replaceAll('-', '')}`;
  const setup = new Pool({ connectionString });
  await setup.query('CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public');
  await setup.query(`CREATE SCHEMA ${schema}`);
  const pool = new Pool({ connectionString, options: `-c search_path=${schema},public` });
  t.after(async () => { await pool.end(); await setup.query(`DROP SCHEMA ${schema} CASCADE`); await setup.end(); });
  const client = await pool.connect();
  try {
    for (const migration of ['001_initial_schema.sql', '002_auth_sessions.sql', '003_admin_verification.sql', '004_account_deletion.sql']) {
      await client.query(fs.readFileSync(path.join(__dirname, '../migrations', migration), 'utf8'));
    }
  } finally { client.release(); }
  await pool.query(`
    INSERT INTO users (first_name, last_name, email, role, google_subject, verification_status, calendar_id, calendar_credential_ref)
      VALUES ('PrivateOwner', 'Surname', 'owner@example.test', 'owner', 'owner-subject', 'approved', 'calendar-secret', 'credential-secret'),
      ('PrivateHelper', 'Surname', 'helper@example.test', 'helper', 'helper-subject', 'approved', NULL, NULL),
      ('Admin', 'Surname', 'admin@example.test', 'administrator', 'admin-subject', 'approved', NULL, NULL);
    INSERT INTO pets (owner_id, name, species, birth_date, care_notes, photo_url)
      VALUES (1, 'PrivatePet', 'dog', '2020-01-01', 'private pet note', 'https://private.test/pet');
    INSERT INTO service_listings (helper_id, service_type_id, description, rate, rate_unit, photo_url, latitude, longitude, status)
      VALUES (2, 1, 'private listing', 10, 'hour', 'https://private.test/listing', 45, 15, 'published');
    INSERT INTO bookings (listing_id, owner_id, pet_id, starts_at, ends_at, request_message, street, house_number, postal_code, city, country_code,
      latitude, longitude, status, agreed_rate, agreed_rate_unit, total_price, service_description, pet_care_notes)
      VALUES (1, 1, 1, '2026-01-01 10:00Z', '2026-01-01 11:00Z', 'private request', 'private street', '10', '10000', 'private city', 'HR',
        45, 15, 'completed', 10, 'hour', 10, 'private snapshot', 'private note');
    INSERT INTO booking_messages (booking_id, sender_id, message) VALUES (1, 1, 'private message'), (1, 2, 'private owner details');
    INSERT INTO reviews (booking_id, reviewer_id, rating, review_text) VALUES (1, 2, 5, 'private review');
    INSERT INTO disputes (booking_id, opened_by, description, status, resolved_by, resolution, resolved_at)
      VALUES (1, 1, 'private dispute', 'resolved', 3, 'private resolution', CURRENT_TIMESTAMP);
    INSERT INTO admin_actions (admin_id, user_id, action, reason) VALUES (3, 1, 'verification_approval', 'private reason');
    INSERT INTO notifications (user_id, message) VALUES (1, 'private notification');
    INSERT INTO calendar_events (booking_id, user_id, external_calendar_id) VALUES (1, 1, 'private calendar');
    INSERT INTO auth_sessions (token_hash, purpose, user_id, data, expires_at, absolute_expires_at)
      VALUES ('owner-session', 'authenticated', 1, '{}', CURRENT_TIMESTAMP + INTERVAL '1 hour', CURRENT_TIMESTAMP + INTERVAL '1 hour'),
        ('registration-session', 'registration', NULL, '{"identity":{"subject":"owner-subject"}}', CURRENT_TIMESTAMP + INTERVAL '1 hour', CURRENT_TIMESTAMP + INTERVAL '1 hour');
  `);
  return pool;
}

test('PostgreSQL: migration and anonymization preserve history and erase linked personal fields', { skip: !connectionString }, async t => {
  const db = await fixture(t);
  const remove = createAccountDeletion(db);
  assert.equal(await remove(1), true);
  const user = (await db.query('SELECT * FROM users WHERE id = 1')).rows[0];
  assert.equal(user.first_name, 'Deleted');
  assert.equal(user.last_name, 'User');
  assert.equal(user.calendar_id, null);
  assert.equal(user.calendar_credential_ref, null);
  assert.ok(user.deleted_at);
  assert.notEqual(user.google_subject, 'owner-subject');
  assert.notEqual(user.email, 'owner@example.test');
  const auth = createAuthRepository(db);
  assert.equal(await auth.findUserById(1), null);
  assert.equal(await auth.findUserBySubject('owner-subject'), null);
  const booking = (await db.query('SELECT * FROM bookings')).rows[0];
  assert.equal(booking.status, 'completed');
  assert.equal(booking.total_price, '10.00');
  assert.equal(booking.street, '[deleted]');
  assert.equal(booking.request_message, null);
  for (const table of ['auth_sessions', 'notifications', 'calendar_events', 'booking_messages']) {
    assert.equal((await db.query(`SELECT count(*)::int AS count FROM ${table}`)).rows[0].count, 0, table);
  }
  for (const [table, column] of [['pets', 'name'], ['reviews', 'review_text'], ['disputes', 'resolution'], ['admin_actions', 'reason']]) {
    assert.equal((await db.query(`SELECT ${column} FROM ${table}`)).rows[0][column], '[deleted]');
  }
  assert.equal(await remove(1), false);
  assert.equal(await remove(2), true);
  const listing = (await db.query('SELECT * FROM service_listings')).rows[0];
  assert.equal(listing.status, 'removed');
  assert.equal(listing.photo_url, '');
  assert.equal(listing.description, '[deleted]');
  assert.equal((await db.query('SELECT count(*)::int AS count FROM bookings')).rows[0].count, 1);
});

test('PostgreSQL: conflicts and mid-transaction failures leave original account and data intact', { skip: !connectionString }, async t => {
  const db = await fixture(t);
  const remove = createAccountDeletion(db);
  await assert.rejects(() => remove(3), { status: 409 });
  await db.query("UPDATE bookings SET status = 'accepted'");
  await assert.rejects(() => remove(1), { status: 409 });
  await assert.rejects(() => remove(2), { status: 409 });
  await db.query("UPDATE bookings SET status = 'completed'");
  await db.query(`CREATE FUNCTION fail_cleanup() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test cleanup failure'; END; $$;
    CREATE TRIGGER fail_cleanup BEFORE UPDATE ON pets FOR EACH ROW EXECUTE FUNCTION fail_cleanup();`);
  await assert.rejects(() => remove(1), /test cleanup failure/);
  assert.equal((await db.query('SELECT first_name FROM users WHERE id = 1')).rows[0].first_name, 'PrivateOwner');
  assert.equal((await db.query('SELECT street FROM bookings')).rows[0].street, 'private street');
  assert.equal((await db.query('SELECT count(*)::int AS count FROM booking_messages')).rows[0].count, 2);
});

test('PostgreSQL: stale writes and authenticated sessions cannot restore a deleted account', { skip: !connectionString }, async t => {
  const db = await fixture(t);
  await createAccountDeletion(db)(1);
  await assert.rejects(() => db.query("UPDATE pets SET name = 'restored' WHERE owner_id = 1"), { code: '23514' });
  await assert.rejects(() => db.query(`INSERT INTO service_listings (helper_id, service_type_id, description, rate, rate_unit, photo_url, latitude, longitude)
    VALUES (1, 1, 'restored', 1, 'hour', '', 0, 0)`), { code: '23514' });
  await assert.rejects(() => createAuthRepository(db).createSession('authenticated', {}, 1), { code: '23514' });
  await db.query(`INSERT INTO users (first_name, last_name, email, role, google_subject)
    VALUES ('Other', 'Admin', 'other@example.test', 'administrator', 'other-admin-subject')`);
  await createAccountDeletion(db)(3);
  await assert.rejects(() => db.query(`INSERT INTO admin_actions (admin_id, user_id, action, reason)
    VALUES (3, 2, 'verification_approval', 'stale admin request')`), { code: '23514' });
});

test('PostgreSQL: a session creation racing deletion is rejected after the deletion commits', { skip: !connectionString }, async t => {
  const db = await fixture(t);
  let signal;
  let resume;
  const reachedCommit = new Promise(resolve => { signal = resolve; });
  const proceed = new Promise(resolve => { resume = resolve; });
  const remove = createAccountDeletion({ async connect() {
    const client = await db.connect();
    return {
      async query(sql, values) {
        if (sql === 'COMMIT') { signal(); await proceed; }
        return client.query(sql, values);
      },
      release() { client.release(); },
    };
  } });
  const deletion = remove(1);
  await reachedCommit;
  const staleSession = createAuthRepository(db).createSession('authenticated', {}, 1);
  const rejected = assert.rejects(() => staleSession, { code: '23514' });
  resume();
  assert.equal(await deletion, true);
  await rejected;
  assert.equal((await db.query('SELECT count(*)::int AS count FROM auth_sessions WHERE user_id = 1')).rows[0].count, 0);
});
