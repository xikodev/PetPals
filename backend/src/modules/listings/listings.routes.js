const { Router, json } = require('express');
const { requireRole } = require('../auth/auth.middleware');
const { listingFields } = require('./listings.service');

function createListingsRouter({ repository, loadSession, csrf }) {
  const router = Router();
  router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  router.get('/types', async (req, res) => res.json({ service_types: await repository.findTypes() }));
  router.get('/', async (req, res) => {
    const { limit = '50', offset = '0' } = req.query;
    if (Object.keys(req.query).some(key => !['limit', 'offset'].includes(key))
        || typeof limit !== 'string' || !/^[1-9]\d*$/.test(limit) || Number(limit) > 100
        || typeof offset !== 'string' || !/^(0|[1-9]\d*)$/.test(offset) || Number(offset) > 2147483647) {
      return res.status(400).json({ error: 'Use limit 1–100 and a non-negative integer offset.' });
    }
    res.json({ listings: await repository.findPublic(Number(limit), Number(offset)), limit: Number(limit), offset: Number(offset) });
  });
  router.use(loadSession, requireRole('helper'));
  router.param('id', (req, res, next, value) => {
    if (!/^[1-9]\d*$/.test(value) || Number(value) > 2147483647) return res.status(400).json({ error: 'Invalid listing ID.' });
    next();
  });
  router.get('/mine', async (req, res) => res.json({ listings: await repository.findOwn(req.auth.user.id) }));
  router.post('/', csrf, json({ limit: '512kb' }), async (req, res) => {
    const fields = await listingFields(req.body);
    res.status(201).json({ listing: await repository.create(req.auth.user.id, fields) });
  });
  router.patch('/:id', csrf, json({ limit: '512kb' }), async (req, res) => {
    const fields = await listingFields(req.body, true);
    const listing = await repository.update(req.auth.user.id, Number(req.params.id), fields);
    if (!listing) return res.status(404).json({ error: 'Editable listing or active service type not found.' });
    res.json({ listing });
  });
  router.delete('/:id', csrf, async (req, res) => {
    if (!await repository.remove(req.auth.user.id, Number(req.params.id))) return res.status(404).json({ error: 'Listing not found.' });
    res.status(204).end();
  });
  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.status === 413) return res.status(413).json({ error: 'Photo upload is too large.' });
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Provide valid JSON.' });
    if (error.status === 400) return res.status(400).json({ error: error.message });
    res.status(503).json({ error: 'Listings are temporarily unavailable. Please try again later.' });
  });
  return router;
}

module.exports = { createListingsRouter };
