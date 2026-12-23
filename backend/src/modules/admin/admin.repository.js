const PROFILE_FIELDS = 'id, first_name, last_name, email, photo_url, role, verification_status, reviewed_by, reviewed_at, created_at';

function createAdminRepository(db) {
  async function findPending(limit, offset) {
    const result = await db.query(`SELECT ${PROFILE_FIELDS} FROM users
      WHERE deleted_at IS NULL AND verification_status = 'pending' AND role IN ('owner', 'helper')
      ORDER BY created_at, id LIMIT $1 OFFSET $2`, [limit, offset]);
    return result.rows;
  }

  async function review(userId, adminId, status, reason) {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      // Serialize competing reviews and profile updates on the target user.
      const target = await client.query(`SELECT role, verification_status FROM users
        WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [userId]);
      const user = target.rows[0];
      if (!user || !['owner', 'helper'].includes(user.role)) {
        throw Object.assign(new Error('Profile not found.'), { status: 404 });
      }
      if (user.verification_status !== 'pending') {
        throw Object.assign(new Error('Only pending profiles can be reviewed.'), { status: 409 });
      }
      const result = await client.query(`UPDATE users SET verification_status = $2,
        reviewed_by = $3, reviewed_at = CURRENT_TIMESTAMP WHERE id = $1
        RETURNING ${PROFILE_FIELDS}`, [userId, status, adminId]);
      await client.query(`INSERT INTO admin_actions (admin_id, user_id, action, reason)
        VALUES ($1, $2, $3, $4)`, [adminId, userId,
        status === 'approved' ? 'verification_approval' : 'verification_rejection', reason]);
      await client.query('COMMIT');
      return result.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
  return { findPending, review };
}

module.exports = { createAdminRepository };
