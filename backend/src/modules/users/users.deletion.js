const { randomUUID } = require('node:crypto');

function createAccountDeletion(db) {
  return async function deleteAccount(userId) {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      // Account deletions are rare. Serialize them to protect the last admin and
      // avoid conflicting cleanup of shared bookings between two participants.
      await client.query('SELECT pg_advisory_xact_lock(726381)');
      const result = await client.query(`SELECT id, role, google_subject FROM users
        WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [userId]);
      const user = result.rows[0];
      if (!user) {
        await client.query('COMMIT');
        return false;
      }
      if (user.role === 'administrator') {
        const admins = await client.query(`SELECT id FROM users
          WHERE role = 'administrator' AND deleted_at IS NULL AND id <> $1`, [userId]);
        if (!admins.rows.length) throw Object.assign(new Error('Another administrator must be appointed before you can delete your account.'), { status: 409 });
      }
      // Lock related listings to serialize with future booking inserts using FK checks.
      await client.query('SELECT id FROM service_listings WHERE helper_id = $1 FOR UPDATE', [userId]);
      const bookings = await client.query(`SELECT booking.id, booking.status FROM bookings booking
        LEFT JOIN service_listings listing ON listing.id = booking.listing_id
        WHERE booking.owner_id = $1 OR listing.helper_id = $1 FOR UPDATE OF booking`, [userId]);
      if (bookings.rows.some(booking => ['requested', 'accepted', 'in_progress'].includes(booking.status))) {
        throw Object.assign(new Error('Finish or resolve your pending and active bookings before deleting your account.'), { status: 409 });
      }
      const bookingIds = bookings.rows.map(booking => booking.id);
      await client.query(`UPDATE bookings SET request_message = NULL,
        street = '[deleted]', house_number = '[deleted]', postal_code = '[deleted]',
        city = '[deleted]', country_code = 'ZZ', latitude = 0, longitude = 0,
        service_description = '[deleted]', pet_care_notes = NULL WHERE id = ANY($1::int[])`, [bookingIds]);
      await client.query(`DELETE FROM booking_messages WHERE sender_id = $1 OR booking_id = ANY($2::int[])`, [userId, bookingIds]);
      await client.query(`UPDATE reviews SET review_text = '[deleted]'
        WHERE reviewer_id = $1 OR booking_id = ANY($2::int[])`, [userId, bookingIds]);
      await client.query(`UPDATE disputes SET description = '[deleted]',
        resolution = CASE WHEN resolution IS NULL THEN NULL ELSE '[deleted]' END
        WHERE opened_by = $1 OR resolved_by = $1 OR booking_id = ANY($2::int[])`, [userId, bookingIds]);
      await client.query(`UPDATE admin_actions SET reason = '[deleted]'
        WHERE user_id = $1 OR admin_id = $1
        OR listing_id IN (SELECT id FROM service_listings WHERE helper_id = $1)
        OR dispute_id IN (SELECT id FROM disputes WHERE booking_id = ANY($2::int[]))`, [userId, bookingIds]);
      await client.query(`DELETE FROM calendar_events WHERE user_id = $1 OR booking_id = ANY($2::int[])`, [userId, bookingIds]);
      await client.query('DELETE FROM notifications WHERE user_id = $1', [userId]);
      await client.query(`DELETE FROM listing_availability WHERE listing_id IN
        (SELECT id FROM service_listings WHERE helper_id = $1)`, [userId]);
      await client.query(`UPDATE service_listings SET status = 'removed', description = '[deleted]',
        photo_url = '', latitude = 0, longitude = 0 WHERE helper_id = $1`, [userId]);
      await client.query(`UPDATE pets SET name = '[deleted]', species = '[deleted]', breed = NULL,
        birth_date = '1970-01-01', care_notes = NULL, photo_url = '' WHERE owner_id = $1`, [userId]);
      await client.query(`DELETE FROM auth_sessions WHERE user_id = $1
        OR (purpose = 'registration' AND data->'identity'->>'subject' = $2)`, [userId, user.google_subject]);
      const anonymousId = randomUUID();
      await client.query(`UPDATE users SET first_name = 'Deleted', last_name = 'User',
        email = $2, google_subject = $3, photo_url = NULL, verification_status = 'rejected',
        reviewed_by = NULL, reviewed_at = NULL, suspended_until = NULL, created_by = NULL,
        calendar_id = NULL, calendar_credential_ref = NULL, deleted_at = CURRENT_TIMESTAMP
        WHERE id = $1`, [userId, `deleted-${anonymousId}@deleted.invalid`, `deleted:${anonymousId}`]);
      await client.query('COMMIT');
      return true;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  };
}

module.exports = { createAccountDeletion };
