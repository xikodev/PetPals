const { Router, json } = require('express');
const { requireRole } = require('../auth/auth.middleware');
const { periodFields, readRange, scheduleFields, isIntervalAvailable } = require('./availability.service');

function createAvailabilityRouter({ repository, loadSession, csrf }) {
  const router = Router();
  router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  for (const name of ['listingId', 'periodId']) {
    router.param(name, (req, res, next, value) => {
      if (!/^[1-9]\d*$/.test(value) || Number(value) > 2147483647) return res.status(400).json({ error: 'Invalid ID.' });
      next();
    });
  }
  const path = '/:listingId/availability';
  for (const check of [false, true]) {
    router.get(path + (check ? '/check' : ''), loadSession, async (req, res) => {
      const range = readRange(req.query);
      const helperId = req.auth?.user?.role === 'helper' ? req.auth.user.id : null;
      const result = await repository.find(Number(req.params.listingId), helperId, range);
      const periods = [...result.availability, ...result.booked.map(p => ({ ...p, kind: 'blocked' }))];
      res.json(check ? { available: isIntervalAvailable(periods, range.starts_at, range.ends_at) } : result);
    });
  }
  router.put(path, loadSession, requireRole('helper'), csrf, json({ limit: '128kb' }), async (req, res) => {
    const availability = await repository.replace(req.auth.user.id, Number(req.params.listingId), scheduleFields(req.body));
    res.json({ availability });
  });
  router.post(path, loadSession, requireRole('helper'), csrf, json({ limit: '16kb' }), async (req, res) => {
    const period = await repository.create(req.auth.user.id, Number(req.params.listingId), periodFields(req.body));
    res.status(201).json({ period });
  });
  router.put(path + '/:periodId', loadSession, requireRole('helper'), csrf, json({ limit: '16kb' }), async (req, res) => {
    const period = await repository.update(req.auth.user.id, Number(req.params.listingId), Number(req.params.periodId), periodFields(req.body));
    res.json({ period });
  });
  router.delete(path + '/:periodId', loadSession, requireRole('helper'), csrf, async (req, res) => {
    await repository.remove(req.auth.user.id, Number(req.params.listingId), Number(req.params.periodId));
    res.status(204).end();
  });
  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Provide valid JSON.' });
    if (error.status === 413) return res.status(413).json({ error: 'Request body is too large.' });
    if ([400, 404, 409].includes(error.status)) return res.status(error.status).json({ error: error.message });
    res.status(503).json({ error: 'Availability is temporarily unavailable. Please try again later.' });
  });
  return router;
}

module.exports = { createAvailabilityRouter };
