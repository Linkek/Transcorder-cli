/**
 * Tests for src/lib/webui.ts
 *
 * Covers: auth flow, all API endpoints, SSE logs, queue control.
 * Uses supertest to make HTTP requests against the Express app.
 */

import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from 'vitest';
import type { Express } from 'express';

// ── Mocks ──────────────────────────────────────────────────────────────────────

vi.mock('../src/lib/logger.js', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), success: vi.fn() },
  getLogEntries: vi.fn(() => []),
  subscribeToLogs: vi.fn(() => vi.fn()), // returns unsubscribe function
}));

const mockGetStats = vi.fn(() => ({ total: 10, completed: 5, failed: 2, pending: 1, skipped: 2, savedBytes: 1000 }));
const mockGetAllJobs = vi.fn(() => []);
const mockGetJobsByStatus = vi.fn(() => []);
const mockDeleteJob = vi.fn();
const mockClearJobs = vi.fn();

vi.mock('../src/lib/db.js', () => ({
  getAllJobs: (...args: unknown[]) => mockGetAllJobs(...args),
  getStats: (...args: unknown[]) => mockGetStats(...args),
  deleteJob: (...args: unknown[]) => mockDeleteJob(...args),
  getJobsByStatus: (...args: unknown[]) => mockGetJobsByStatus(...args),
  clearJobs: (...args: unknown[]) => mockClearJobs(...args),
}));

const mockGetQueueStatus = vi.fn(() => ({ active: 0, pending: 0, paused: false }));
const mockPauseQueue = vi.fn();
const mockResumeQueue = vi.fn();
const mockIsQueuePaused = vi.fn(() => false);
const mockQueueFile = vi.fn();

vi.mock('../src/lib/queue.js', () => ({
  getQueueStatus: (...args: unknown[]) => mockGetQueueStatus(...args),
  pauseQueue: (...args: unknown[]) => mockPauseQueue(...args),
  resumeQueue: (...args: unknown[]) => mockResumeQueue(...args),
  isQueuePaused: (...args: unknown[]) => mockIsQueuePaused(...args),
  queueFile: (...args: unknown[]) => mockQueueFile(...args),
}));

vi.mock('../src/lib/dashboard.js', () => ({
  getWorkerStates: vi.fn(() => []),
}));

vi.mock('../src/lib/profiles.js', () => ({
  loadProfiles: vi.fn(() => [
    { name: 'series', sourceFolders: ['/media/series'], priority: 10 },
    { name: 'movies', sourceFolders: ['/media/movies'], priority: 5 },
  ]),
}));

vi.mock('node:fs', () => ({
  default: {
    existsSync: vi.fn(() => false), // No web dist for tests
  },
}));

import supertest from 'supertest';
import { createApp } from '../src/lib/webui.js';
import type { GlobalConfig } from '../src/types/index.js';

function makeConfig(overrides: Partial<GlobalConfig> = {}): GlobalConfig {
  return {
    webui: true,
    webuiPort: 9800,
    webuiUsername: 'admin',
    webuiPassword: 'secret',
    localAllow: false,
    pauseOnStartup: false,
    workers: 2,
    rescanIntervalHours: 24,
    ...overrides,
  };
}

describe('webui', () => {
  let app: Express;
  let agent: ReturnType<typeof supertest.agent>;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('auth', () => {
    beforeAll(() => {
      app = createApp(makeConfig());
      agent = supertest.agent(app);
    });

    it('POST /api/auth/login with valid credentials returns 200', async () => {
      const res = await agent
        .post('/api/auth/login')
        .send({ username: 'admin', password: 'secret' });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ ok: true, username: 'admin' });
    });

    it('POST /api/auth/login with invalid credentials returns 401', async () => {
      const res = await supertest(app)
        .post('/api/auth/login')
        .send({ username: 'admin', password: 'wrong' });

      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: 'Invalid credentials' });
    });

    it('GET /api/auth/status returns auth state', async () => {
      const res = await agent.get('/api/auth/status');

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('authenticated');
      expect(res.body).toHaveProperty('localAllow');
    });

    it('protected routes return 401 without auth', async () => {
      const res = await supertest(app).get('/api/stats');
      expect(res.status).toBe(401);
    });

    it('POST /api/auth/logout destroys session', async () => {
      // Login first
      const loginAgent = supertest.agent(app);
      await loginAgent
        .post('/api/auth/login')
        .send({ username: 'admin', password: 'secret' });

      // Logout
      const logoutRes = await loginAgent.post('/api/auth/logout');
      expect(logoutRes.status).toBe(200);
      expect(logoutRes.body).toEqual({ ok: true });

      // Should be unauthorized after logout
      const statsRes = await loginAgent.get('/api/stats');
      expect(statsRes.status).toBe(401);
    });
  });

  describe('localhost bypass', () => {
    let localApp: Express;

    beforeAll(() => {
      localApp = createApp(makeConfig({ localAllow: true }));
    });

    it('allows unauthenticated requests from localhost when localAllow is true', async () => {
      const res = await supertest(localApp).get('/api/stats');
      // supertest uses 127.0.0.1 by default
      expect(res.status).toBe(200);
    });
  });

  describe('stats and workers', () => {
    let authedAgent: ReturnType<typeof supertest.agent>;

    beforeAll(async () => {
      app = createApp(makeConfig({ localAllow: true }));
      authedAgent = supertest.agent(app);
    });

    it('GET /api/stats returns merged stats and queue status', async () => {
      const res = await authedAgent.get('/api/stats');

      expect(res.status).toBe(200);
      expect(mockGetStats).toHaveBeenCalled();
      expect(mockGetQueueStatus).toHaveBeenCalled();
      expect(res.body).toHaveProperty('total');
      expect(res.body).toHaveProperty('active');
    });

    it('GET /api/workers returns worker states', async () => {
      const res = await authedAgent.get('/api/workers');
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
    });
  });

  describe('jobs', () => {
    let authedAgent: ReturnType<typeof supertest.agent>;

    beforeAll(async () => {
      app = createApp(makeConfig({ localAllow: true }));
      authedAgent = supertest.agent(app);
    });

    it('GET /api/jobs returns all jobs', async () => {
      mockGetAllJobs.mockReturnValueOnce([{ id: 1 }, { id: 2 }]);
      const res = await authedAgent.get('/api/jobs');

      expect(res.status).toBe(200);
      expect(mockGetAllJobs).toHaveBeenCalled();
    });

    it('GET /api/jobs?status=failed,completed filters by status', async () => {
      mockGetJobsByStatus.mockReturnValueOnce([{ id: 1 }]);
      const res = await authedAgent.get('/api/jobs?status=failed,completed');

      expect(res.status).toBe(200);
      expect(mockGetJobsByStatus).toHaveBeenCalledWith(['failed', 'completed']);
    });

    it('DELETE /api/jobs/:id deletes a job', async () => {
      const res = await authedAgent.delete('/api/jobs/42');

      expect(res.status).toBe(200);
      expect(mockDeleteJob).toHaveBeenCalledWith(42);
    });

    it('DELETE /api/jobs/invalid returns 400', async () => {
      const res = await authedAgent.delete('/api/jobs/notanumber');
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: 'Invalid job ID' });
    });

    it('POST /api/jobs/:id/retry re-queues a failed job', async () => {
      mockGetJobsByStatus.mockReturnValueOnce([
        { id: 5, sourcePath: '/media/movie.mkv', profileName: 'series' },
      ]);

      const res = await authedAgent.post('/api/jobs/5/retry');

      expect(res.status).toBe(200);
      expect(mockQueueFile).toHaveBeenCalledWith(
        '/media/movie.mkv',
        expect.objectContaining({ name: 'series' }),
      );
    });

    it('POST /api/jobs/:id/retry returns 404 if job not found', async () => {
      mockGetJobsByStatus.mockReturnValueOnce([]);

      const res = await authedAgent.post('/api/jobs/999/retry');
      expect(res.status).toBe(404);
    });

    it('POST /api/jobs/:id/retry returns 404 if profile not found', async () => {
      mockGetJobsByStatus.mockReturnValueOnce([
        { id: 5, sourcePath: '/media/movie.mkv', profileName: 'deleted-profile' },
      ]);

      const res = await authedAgent.post('/api/jobs/5/retry');
      expect(res.status).toBe(404);
      expect(res.body.error).toContain('deleted-profile');
    });

    it('POST /api/jobs/clear clears all jobs', async () => {
      const res = await authedAgent.post('/api/jobs/clear').send({});

      expect(res.status).toBe(200);
      expect(mockClearJobs).toHaveBeenCalledWith();
    });

    it('POST /api/jobs/clear with status clears by status', async () => {
      const res = await authedAgent.post('/api/jobs/clear').send({ status: 'failed' });

      expect(res.status).toBe(200);
      expect(mockClearJobs).toHaveBeenCalledWith('failed');
    });
  });

  describe('queue control', () => {
    let authedAgent: ReturnType<typeof supertest.agent>;

    beforeAll(async () => {
      app = createApp(makeConfig({ localAllow: true }));
      authedAgent = supertest.agent(app);
    });

    it('GET /api/queue/status returns queue status', async () => {
      const res = await authedAgent.get('/api/queue/status');

      expect(res.status).toBe(200);
      expect(mockGetQueueStatus).toHaveBeenCalled();
    });

    it('POST /api/queue/pause pauses the queue', async () => {
      const res = await authedAgent.post('/api/queue/pause');

      expect(res.status).toBe(200);
      expect(mockPauseQueue).toHaveBeenCalled();
      expect(res.body).toEqual({ ok: true, paused: true });
    });

    it('POST /api/queue/resume resumes the queue', async () => {
      const res = await authedAgent.post('/api/queue/resume');

      expect(res.status).toBe(200);
      expect(mockResumeQueue).toHaveBeenCalled();
      expect(res.body).toEqual({ ok: true, paused: false });
    });
  });

  describe('profiles', () => {
    let authedAgent: ReturnType<typeof supertest.agent>;

    beforeAll(async () => {
      app = createApp(makeConfig({ localAllow: true }));
      authedAgent = supertest.agent(app);
    });

    it('GET /api/profiles returns profiles', async () => {
      const res = await authedAgent.get('/api/profiles');

      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(2);
      expect(res.body[0].name).toBe('series');
    });
  });

  describe('logs', () => {
    let authedAgent: ReturnType<typeof supertest.agent>;

    beforeAll(async () => {
      app = createApp(makeConfig({ localAllow: true }));
      authedAgent = supertest.agent(app);
    });

    it('GET /api/logs returns log entries', async () => {
      const res = await authedAgent.get('/api/logs');
      expect(res.status).toBe(200);
    });

    it('GET /api/logs?after=5&limit=10 passes params', async () => {
      const { getLogEntries } = await import('../src/lib/logger.js');
      const res = await authedAgent.get('/api/logs?after=5&limit=10');

      expect(res.status).toBe(200);
      expect(getLogEntries).toHaveBeenCalledWith(5, 10);
    });

    it('GET /api/logs/stream returns SSE stream', async () => {
      const res = await authedAgent
        .get('/api/logs/stream')
        .buffer(false)
        .parse((res, callback) => {
          let data = '';
          res.on('data', (chunk: Buffer) => { data += chunk.toString(); });
          // We'll abort after getting headers
          setTimeout(() => {
            res.destroy();
            callback(null, data);
          }, 100);
        });

      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe('text/event-stream');
    });
  });
});
