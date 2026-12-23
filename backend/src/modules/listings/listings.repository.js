const FIELDS = 'id, helper_id, service_type_id, description, rate, rate_unit, photo_url, latitude, longitude, status';
const PUBLIC_FIELDS = FIELDS.split(', ').map(field => `listing.${field}`).join(', ');
const VISIBLE = `listing.status = 'published' AND helper.role = 'helper'
  AND helper.verification_status = 'approved' AND helper.deleted_at IS NULL
  AND (helper.suspended_until IS NULL OR helper.suspended_until <= CURRENT_TIMESTAMP)
  AND category.is_active = TRUE`;

function createListingsRepository(db) {
  async function findTypes() {
    return (await db.query('SELECT id, name FROM service_types WHERE is_active = TRUE ORDER BY id')).rows;
  }
  async function findPublic(limit, offset) {
    return (await db.query(`SELECT ${PUBLIC_FIELDS} FROM service_listings listing
      JOIN users helper ON helper.id = listing.helper_id
      JOIN service_types category ON category.id = listing.service_type_id
      WHERE ${VISIBLE} ORDER BY listing.id DESC LIMIT $1 OFFSET $2`, [limit, offset])).rows;
  }
  async function findOwn(helperId) {
    return (await db.query(`SELECT ${FIELDS} FROM service_listings WHERE helper_id = $1 ORDER BY id DESC`, [helperId])).rows;
  }
  async function create(helperId, fields) {
    const result = await db.query(`INSERT INTO service_listings
      (helper_id, service_type_id, description, rate, rate_unit, photo_url, latitude, longitude, status)
      SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9
      WHERE EXISTS (SELECT 1 FROM service_types WHERE id = $2 AND is_active = TRUE)
      RETURNING ${FIELDS}`, [helperId, fields.service_type_id, fields.description, fields.rate,
      fields.rate_unit, fields.photo_url, fields.latitude, fields.longitude, fields.status]);
    if (!result.rows.length) throw Object.assign(new Error('Choose an active service type.'), { status: 400 });
    return result.rows[0];
  }
  async function update(helperId, id, fields) {
    const allowed = ['service_type_id', 'description', 'rate', 'rate_unit', 'photo_url', 'latitude', 'longitude', 'status'];
    const keys = allowed.filter(key => Object.hasOwn(fields, key));
    if (!keys.length) throw new Error('No listing fields to update.');
    const assignments = keys.map((key, index) => `${key} = $${index + 3}`);
    // Check active type in the same statement as the ownership-scoped update.
    const typeIndex = keys.indexOf('service_type_id');
    const typeGuard = typeIndex < 0 ? '' : `AND EXISTS (SELECT 1 FROM service_types WHERE id = $${typeIndex + 3} AND is_active = TRUE)`;
    const result = await db.query(`UPDATE service_listings SET ${assignments.join(', ')}
      WHERE helper_id = $1 AND id = $2 AND status <> 'removed' ${typeGuard} RETURNING ${FIELDS}`,
    [helperId, id, ...keys.map(key => fields[key])]);
    return result.rows[0] || null;
  }
  async function remove(helperId, id) {
    const result = await db.query(`UPDATE service_listings SET status = 'removed'
      WHERE helper_id = $1 AND id = $2 RETURNING id`, [helperId, id]);
    return result.rows.length > 0;
  }
  return { findTypes, findPublic, findOwn, create, update, remove };
}

module.exports = { createListingsRepository };
