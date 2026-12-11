import express from 'express';
import session from 'express-session';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import { logger } from './logger.js';
import { loadProfiles } from './profiles.js';
import { getWorkerStates } from './dashboard.js';
import type { GlobalConfig, Profile } from '../types/index.js';
import { authRoutes } from './routes/auth.js';
import { jobRoutes } from './routes/jobs.js';
import { configRoutes } from './routes/config.js';
import { transcodeRoutes } from './routes/transcode.js';
import { logRoutes } from './routes/logs.js';
import { systemRoutes } from './routes/system.js';

// Augment express-session to include our custom fields
declare module 'express-session' {
  interface SessionData {
    authenticated?: boolean;
    username?: string;
  }
}

const PROJECT_ROOT = path.resolve(import.meta.dirname, '..', '..');

let cachedProfiles: Profile[] | null = null;

function getProfiles(): Profile[] {
  if (!cachedProfiles) {
    cachedProfiles = loadProfiles();
  }
  return cachedProfiles;
}

function invalidateProfileCache(): void {
  cachedProfiles = null;
}

/**
 * Check if request comes from localhost.
 */
function isLocalRequest(req: express.Request): boolean {
  const ip = req.ip || req.socket.remoteAddress || '';
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

/**
 * Authentication middleware.
 */
function authMiddleware(config: GlobalConfig) {
  return (req: express.Request, res: express.Response, next: express.NextFunction): void => {
    // Skip auth for login endpoint
    if (req.path === '/auth/login' || req.path === '/auth/status') {
      next();
      return;
    }

    // Allow local requests if localAllow is enabled
    if (config.localAllow && isLocalRequest(req)) {
      next();
      return;
    }

    // Check session
    if (req.session.authenticated) {
      next();
      return;
    }

    res.status(401).json({ error: 'Unauthorized' });
  };
}

/**
 * Create and configure the Express app.
 */
export function createApp(config: GlobalConfig): express.Express {
  const app = express();

  // Trust proxy for correct IP detection behind reverse proxies
  app.set('trust proxy', 'loopback');

  // CORS for development (Vite dev server on different port)
  app.use(cors({
    origin: true,
    credentials: true,
  }));

  app.use(express.json());

  // Session middleware
  app.use(session({
    secret: `transcorder-${config.webuiPassword}-${Date.now()}`,
    resave: false,
    saveUninitialized: false,
    cookie: {
      secure: false, // local tool, no HTTPS needed
      httpOnly: true,
      maxAge: 24 * 60 * 60 * 1000, // 24 hours
    },
  }));

  // Auth middleware for /api routes
  app.use('/api', authMiddleware(config));

  // Mount route modules
  app.use('/api', authRoutes(config));
  app.use('/api', jobRoutes(getProfiles));
  app.use('/api', configRoutes(getProfiles, invalidateProfileCache));
  app.use('/api', transcodeRoutes(getProfiles));
  app.use('/api', logRoutes());
  app.use('/api', systemRoutes(getProfiles));

  // Workers route (depends on dashboard import kept here)
  app.get('/api/workers', (_req, res) => {
    res.json(getWorkerStates());
  });

  // ─── Serve static frontend ─────────────────────────────────────────────

  const webDistPath = path.join(PROJECT_ROOT, 'web', 'dist');
  if (fs.existsSync(webDistPath)) {
    app.use(express.static(webDistPath));
    // SPA fallback: serve index.html for any non-API route
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(webDistPath, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.send(`
        <html>
          <body style="font-family: sans-serif; padding: 2rem; background: #1a1a2e; color: #e0e0e0;">
            <h1>TranscoRder Web UI</h1>
            <p>Frontend not built. Run <code>cd web && npm run build</code> to build the dashboard.</p>
            <p>API is available at <code>/api/*</code></p>
          </body>
        </html>
      `);
    });
  }

  return app;
}

/**
 * Start the web UI server.
 * Returns a cleanup function to close the server.
 */
export function startWebUI(config: GlobalConfig): () => void {
  const app = createApp(config);
  const host = '0.0.0.0';
  const port = config.webuiPort;

  const server = app.listen(port, host, () => {
    logger.success(`Web UI available at http://localhost:${port}`);
  });

  return () => {
    server.close();
  };
}
