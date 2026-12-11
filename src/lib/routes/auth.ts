import { Router } from 'express';
import type { GlobalConfig } from '../../types/index.js';

export function authRoutes(config: GlobalConfig): Router {
  const router = Router();

  router.post('/auth/login', (req, res) => {
    const { username, password } = req.body;
    if (username === config.webuiUsername && password === config.webuiPassword) {
      req.session.authenticated = true;
      req.session.username = username;
      res.json({ ok: true, username });
    } else {
      res.status(401).json({ error: 'Invalid credentials' });
    }
  });

  router.post('/auth/logout', (req, res) => {
    req.session.destroy(() => {
      res.json({ ok: true });
    });
  });

  router.get('/auth/status', (req, res) => {
    const ip = req.ip || req.socket.remoteAddress || '';
    const isLocal = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
    const localAllowed = config.localAllow && isLocal;
    res.json({
      authenticated: req.session.authenticated || localAllowed,
      username: req.session.username || (localAllowed ? 'local' : null),
      localAllow: localAllowed,
    });
  });

  return router;
}
