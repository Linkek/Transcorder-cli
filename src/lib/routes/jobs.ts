import { Router } from 'express';
import path from 'node:path';
import {
  getAllJobs,
  getStats,
  deleteJob,
  getJobsByStatus,
  clearJobs,
  getCompressionStats,
  getProfileStats,
  hasCompletedJob,
} from '../db.js';
import {
  getQueueStatus,
  pauseQueue,
  resumeQueue,
  queueFile,
} from '../queue.js';
import { scanFolder } from '../watcher.js';
import { analyzeFile } from '../check.js';
import { logger } from '../logger.js';
import type { Profile, JobStatus } from '../../types/index.js';

export function jobRoutes(getProfiles: () => Profile[]): Router {
  const router = Router();

  // ─── Stats ──────────────────────────────────────────────────────────────

  router.get('/stats', (_req, res) => {
    const stats = getStats();
    const queue = getQueueStatus();
    res.json({ ...stats, ...queue });
  });

  router.get('/stats/compression', (_req, res) => {
    try {
      const stats = getCompressionStats();
      res.json(stats);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.get('/stats/profiles', (_req, res) => {
    try {
      const stats = getProfileStats();
      res.json(stats);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // ─── Workers ────────────────────────────────────────────────────────────

  // Workers route is in webui.ts (depends on dashboard import)

  // ─── Jobs ───────────────────────────────────────────────────────────────

  router.get('/jobs', (req, res) => {
    const statusParam = req.query.status as string | undefined;
    if (statusParam) {
      const statuses = statusParam.split(',').map((s) => s.trim()) as JobStatus[];
      const jobs = getJobsByStatus(statuses);
      res.json(jobs);
    } else {
      const jobs = getAllJobs();
      res.json(jobs);
    }
  });

  router.delete('/jobs/:id', (req, res) => {
    const id = parseInt(req.params.id);
    if (isNaN(id)) {
      res.status(400).json({ error: 'Invalid job ID' });
      return;
    }
    try {
      deleteJob(id);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.post('/jobs/:id/retry', (req, res) => {
    const id = parseInt(req.params.id);
    if (isNaN(id)) {
      res.status(400).json({ error: 'Invalid job ID' });
      return;
    }
    try {
      const failedJobs = getJobsByStatus(['failed']);
      const job = failedJobs.find(j => j.id === id);
      if (!job) {
        res.status(404).json({ error: 'Failed job not found' });
        return;
      }
      const profiles = getProfiles();
      const profile = profiles.find(p => p.name === job.profileName);
      if (!profile) {
        res.status(404).json({ error: `Profile "${job.profileName}" not found` });
        return;
      }
      queueFile(job.sourcePath, profile);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.post('/jobs/clear', (req, res) => {
    const { status } = req.body;
    try {
      if (status) {
        clearJobs(status);
      } else {
        clearJobs();
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // ─── Queue Control ──────────────────────────────────────────────────────

  router.get('/queue/status', (_req, res) => {
    res.json(getQueueStatus());
  });

  router.post('/queue/pause', (_req, res) => {
    pauseQueue();
    res.json({ ok: true, paused: true });
  });

  router.post('/queue/resume', (_req, res) => {
    resumeQueue();
    res.json({ ok: true, paused: false });
  });

  // ─── Scan Trigger ──────────────────────────────────────────────────────

  router.post('/scan', async (req, res) => {
    const { profileName } = req.body ?? {};
    try {
      const allProfiles = getProfiles();
      const profiles = profileName
        ? allProfiles.filter((p) => p.name === profileName)
        : allProfiles;

      if (profiles.length === 0) {
        res.status(404).json({ error: `Profile "${profileName}" not found` });
        return;
      }

      let scanned = 0;
      let queued = 0;

      for (const profile of profiles) {
        for (const folder of profile.sourceFolders) {
          logger.info(`API scan: ${folder} (profile: ${profile.name})`);
          const files = scanFolder(folder, profile.recursive);
          scanned += files.length;

          for (const filePath of files) {
            try {
              if (hasCompletedJob(filePath)) {
                logger.debug(`Skip: ${path.basename(filePath)} — already completed`);
                continue;
              }

              const result = await analyzeFile(filePath, profile);
              if (result.needsTranscode) {
                queueFile(filePath, profile);
                queued++;
              }
            } catch (err) {
              logger.error(`Error analyzing ${filePath}: ${(err as Error).message}`);
            }
          }
        }
      }

      logger.info(`API scan complete: ${scanned} files scanned, ${queued} queued`);
      res.json({ ok: true, scanned, queued });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  return router;
}
