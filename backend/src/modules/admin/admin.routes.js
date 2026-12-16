const { Router, json } = require('express');
const { requireRole } = require('../auth/auth.middleware');

function createAdminRouter({ repository, loadSession, csrf }) {
  const router = Router();
  router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  router.use(loadSession, requireRole('administrator'));
  router.param('id', (req, res, next, value) => {
    if (!/^[1-9]\d*$/.test(value) || Number(value) > 2147483647) {
      return res.status(400).json({ error: 'Invalid user ID.' });
    }
    next();
  });
  router.get('/verifications', async (req, res) => {
    const { limit = '50', offset = '0' } = req.query;
    if (Object.keys(req.query).some(key => !['limit', 'offset'].includes(key))
        || typeof limit !== 'string' || !/^[1-9]\d*$/.test(limit) || Number(limit) > 100
        || typeof offset !== 'string' || !/^(0|[1-9]\d*)$/.test(offset) || Number(offset) > 2147483647) {
      return res.status(400).json({ error: 'Use limit 1–100 and a non-negative integer offset.' });
    }
    res.json({ profiles: await repository.findPending(Number(limit), Number(offset)),
      limit: Number(limit), offset: Number(offset) });
  });
  for (const [action, status] of [['approve', 'approved'], ['reject', 'rejected']]) {
    router.post(`/verifications/:id/${action}`, csrf, json({ limit: '16kb' }), async (req, res) => {
      const body = req.body;
      if (!body || typeof body !== 'object' || Array.isArray(body)
          || Object.keys(body).some(key => key !== 'reason')
          || (body.reason !== undefined && (typeof body.reason !== 'string'
            || !body.reason.trim() || body.reason.trim().length > 1000))
          || (action === 'reject' && body.reason === undefined)) {
        return res.status(400).json({ error: 'Provide a JSON object with a reason of 1–1000 characters; reason is required for rejection.' });
      }
      const profile = await repository.review(Number(req.params.id), req.auth.user.id,
        status, body.reason?.trim() || 'Profile approved.');
      res.json({ profile });
    });
  }
  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Provide valid JSON.' });
    if (error.status === 413) return res.status(413).json({ error: 'Request body is too large.' });
    if ([404, 409].includes(error.status)) return res.status(error.status).json({ error: error.message });
    res.status(503).json({ error: 'Verification is temporarily unavailable. Please try again later.' });
  });
  return router;
}

module.exports = { createAdminRouter };
