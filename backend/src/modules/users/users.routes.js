const { Router, json } = require('express');
const { requireUser } = require('../auth/auth.middleware');
const { createUsersService } = require('./users.service');
const { createUsersController } = require('./users.controller');

function createUsersRouter({ repository, loadSession, csrf, clearCookie }) {
  const router = Router();
  const controller = createUsersController(createUsersService(repository));
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.get('/me', loadSession, requireUser, controller.getOwnProfile);
  router.patch('/me', loadSession, requireUser, csrf, json({ limit: '512kb' }), controller.updateOwnProfile);
  router.delete('/me', loadSession, requireUser, csrf, json({ limit: '1kb' }), async (req, res) => {
    if (!req.body || Array.isArray(req.body) || Object.keys(req.body).length !== 1 || req.body.confirmation !== 'DELETE') {
      return res.status(400).json({ error: 'Confirm account deletion by sending confirmation: DELETE.' });
    }
    if (!await repository.deleteAccount(req.auth.user.id)) return res.status(404).json({ error: 'Account not found.' });
    clearCookie(res);
    res.status(204).end();
  });
  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.status === 413) return res.status(413).json({ error: 'Request body is too large.' });
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Provide valid JSON.' });
    if ([400, 409].includes(error.status)) return res.status(error.status).json({ error: error.message });
    // Database errors may contain private data or connection information.
    return res.status(503).json({ error: 'Profile is temporarily unavailable. Please try again later.' });
  });
  return router;
}

module.exports = { createUsersRouter };
