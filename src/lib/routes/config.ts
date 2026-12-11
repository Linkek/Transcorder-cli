import { Router } from 'express';
import { loadGlobalConfig } from '../profiles.js';
import { saveConfig, validateConfig, reloadConfig } from '../config-manager.js';
import { getJobsByStatus } from '../db.js';
import type { Profile, JobStatus } from '../../types/index.js';

export function configRoutes(
  getProfiles: () => Profile[],
  invalidateCache: () => void,
): Router {
  const router = Router();

  // ─── Profiles ───────────────────────────────────────────────────────────

  router.get('/profiles', (_req, res) => {
    res.json(getProfiles());
  });

  router.post('/profiles', (req, res) => {
    const newProfile = req.body as Profile;
    try {
      const { global: globalConfig } = reloadConfig();
      const profiles = getProfiles();

      if (profiles.some(p => p.name === newProfile.name)) {
        res.status(409).json({ error: `Profile "${newProfile.name}" already exists` });
        return;
      }

      const allProfiles = [...profiles, newProfile];
      const result = saveConfig(globalConfig, allProfiles);
      if (!result.valid) {
        res.status(400).json(result);
        return;
      }
      invalidateCache();
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.put('/profiles/:name', (req, res) => {
    const { name } = req.params;
    const updatedProfile = req.body as Profile;
    try {
      const { global: globalConfig } = reloadConfig();
      const profiles = getProfiles();

      const idx = profiles.findIndex(p => p.name === name);
      if (idx === -1) {
        res.status(404).json({ error: `Profile "${name}" not found` });
        return;
      }

      const allProfiles = [...profiles];
      allProfiles[idx] = updatedProfile;
      const result = saveConfig(globalConfig, allProfiles);
      if (!result.valid) {
        res.status(400).json(result);
        return;
      }
      invalidateCache();
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.delete('/profiles/:name', (req, res) => {
    const { name } = req.params;
    try {
      const { global: globalConfig } = reloadConfig();
      const profiles = getProfiles();

      const idx = profiles.findIndex(p => p.name === name);
      if (idx === -1) {
        res.status(404).json({ error: `Profile "${name}" not found` });
        return;
      }

      const activeStatuses: JobStatus[] = ['pending', 'checking', 'preflight', 'transcoding', 'replacing'];
      const activeJobs = getJobsByStatus(activeStatuses);
      const profileJobs = activeJobs.filter(j => j.profileName === name);
      if (profileJobs.length > 0) {
        res.status(409).json({
          error: `Cannot delete profile "${name}" — ${profileJobs.length} active job(s) are using it`,
        });
        return;
      }

      const allProfiles = profiles.filter((_, i) => i !== idx);
      if (allProfiles.length === 0) {
        res.status(400).json({ error: 'Cannot delete the last profile' });
        return;
      }

      const result = saveConfig(globalConfig, allProfiles);
      if (!result.valid) {
        res.status(400).json(result);
        return;
      }
      invalidateCache();
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // ─── Config (read/write) ──────────────────────────────────────────────

  router.get('/config', (_req, res) => {
    try {
      const profiles = getProfiles();
      const global = loadGlobalConfig();
      res.json({ global, profiles });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.put('/config', (req, res) => {
    const { global: globalConfig, profiles } = req.body;
    if (!globalConfig || !profiles) {
      res.status(400).json({ error: 'Request must include "global" and "profiles"' });
      return;
    }
    try {
      const result = saveConfig(globalConfig, profiles);
      if (!result.valid) {
        res.status(400).json(result);
        return;
      }
      invalidateCache();
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.post('/config/validate', (req, res) => {
    const { global: globalConfig, profiles } = req.body;
    if (!globalConfig || !profiles) {
      res.status(400).json({ error: 'Request must include "global" and "profiles"' });
      return;
    }
    const result = validateConfig(globalConfig, profiles);
    res.json(result);
  });

  router.put('/config/global', (req, res) => {
    const globalConfig = req.body;
    try {
      const profiles = getProfiles();
      const result = saveConfig(globalConfig, profiles);
      if (!result.valid) {
        res.status(400).json(result);
        return;
      }
      invalidateCache();
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  return router;
}
