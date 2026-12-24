const { VISIBLE } = require('../listings/listings.repository');
const FIELDS = 'id, listing_id, starts_at, ends_at, kind';
const missing = () => Object.assign(new Error('Listing or availability period not found.'), { status: 404 });

function createAvailabilityRepository(db) {
  async function find(listingId, helperId, range) {
    // One snapshot for visibility and periods; owners of drafts can read their own.
    const result = await db.query(`SELECT listing.id,
      (SELECT COALESCE(json_agg(period ORDER BY period.starts_at, period.id), '[]'::json)
       FROM (SELECT ${FIELDS} FROM listing_availability
         WHERE listing_id = listing.id AND starts_at < $4 AND ends_at > $3) period) AS availability,
      (SELECT COALESCE(json_agg(reservation ORDER BY reservation.starts_at, reservation.ends_at), '[]'::json)
       FROM (SELECT starts_at, ends_at FROM bookings
         WHERE listing_id = listing.id AND status IN ('accepted', 'in_progress', 'completed')
         AND starts_at < $4 AND ends_at > $3) reservation) AS booked
      FROM service_listings listing
      JOIN users helper ON helper.id = listing.helper_id
      JOIN service_types category ON category.id = listing.service_type_id
      WHERE listing.id = $1 AND ((${VISIBLE}) OR
        (listing.helper_id = $2 AND listing.status <> 'removed'))`,
    [listingId, helperId, range.starts_at, range.ends_at]);
    if (!result.rows[0]) throw missing();
    return { availability: result.rows[0].availability, booked: result.rows[0].booked };
  }

  async function mutate(helperId, listingId, id, fields, remove = false, periods = null) {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      // Serializes all availability edits for a listing, including deletes.
      // Future booking writers must take this lock before checking availability.
      const listing = await client.query(`SELECT id FROM service_listings
        WHERE id = $1 AND helper_id = $2 AND status <> 'removed' FOR UPDATE`, [listingId, helperId]);
      if (!listing.rows[0]) throw missing();
      let result;
      if (periods !== null) {
        await client.query('DELETE FROM listing_availability WHERE listing_id = $1', [listingId]);
        result = await client.query(`INSERT INTO listing_availability (listing_id, starts_at, ends_at, kind)
          SELECT $1, p.starts_at, p.ends_at, p.kind
          FROM json_to_recordset($2::json) AS p(starts_at timestamptz, ends_at timestamptz, kind text)
          RETURNING ${FIELDS}`, [listingId, JSON.stringify(periods)]);
      } else if (remove) {
        result = await client.query('DELETE FROM listing_availability WHERE listing_id = $1 AND id = $2 RETURNING id', [listingId, id]);
      } else if (id !== null) {
        result = await client.query(`UPDATE listing_availability SET starts_at = $3, ends_at = $4, kind = $5
          WHERE listing_id = $1 AND id = $2 RETURNING ${FIELDS}`,
        [listingId, id, fields.starts_at, fields.ends_at, fields.kind]);
      } else {
        result = await client.query(`INSERT INTO listing_availability (listing_id, starts_at, ends_at, kind)
          VALUES ($1, $2, $3, $4) RETURNING ${FIELDS}`,
        [listingId, fields.starts_at, fields.ends_at, fields.kind]);
      }
      if (periods === null && !result.rows[0]) throw missing();
      await client.query('COMMIT');
      return periods !== null ? result.rows : result.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      if (error.code === '23P01') throw Object.assign(new Error('This period overlaps another period of the same kind.'), { status: 409 });
      throw error;
    } finally {
      client.release();
    }
  }

  return { find,
    replace: (helperId, listingId, periods) => mutate(helperId, listingId, null, null, false, periods),
    create: (helperId, listingId, fields) => mutate(helperId, listingId, null, fields),
    update: (helperId, listingId, id, fields) => mutate(helperId, listingId, id, fields),
    remove: (helperId, listingId, id) => mutate(helperId, listingId, id, null, true),
  };
}

module.exports = { createAvailabilityRepository };
