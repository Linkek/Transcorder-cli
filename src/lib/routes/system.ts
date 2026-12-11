import { Router } from 'express';
import { execSync } from 'node:child_process';
import { statfsSync } from 'node:fs';
import fs from 'node:fs';
import path from 'node:path';
import { checkNvencAvailable } from '../ffmpeg.js';
import type { Profile } from '../../types/index.js';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '..', '..', '..');

export function systemRoutes(getProfiles: () => Profile[]): Router {
  const router = Router();

  router.get('/system', async (_req, res) => {
    try {
      // ─── GPU Info ────────────────────────────────────────────────────────
      let gpu: { available: boolean; name: string; driver: string };
      try {
        const output = execSync(
          'nvidia-smi --query-gpu=name,driver_version --format=csv,noheader,nounits',
          { encoding: 'utf-8', timeout: 5000 },
        ).trim();
        const [name, driver] = output.split(',').map((s) => s.trim());
        gpu = { available: true, name: name || 'Unknown', driver: driver || 'Unknown' };
      } catch {
        gpu = { available: false, name: '', driver: '' };
      }

      // ─── NVENC Info ──────────────────────────────────────────────────────
      const nvencResult = await checkNvencAvailable();
      const nvenc = {
        available: nvencResult.available,
        hevc: nvencResult.encoders.includes('hevc_nvenc'),
      };

      // ─── Disk Info ───────────────────────────────────────────────────────
      const disk: Record<string, { path: string; freeBytes: number; totalBytes: number }> = {};
      const profiles = getProfiles();

      // Collect unique cache and output paths
      const cachePaths = new Set<string>();
      const outputPaths = new Set<string>();

      for (const profile of profiles) {
        if (profile.cacheFolder) {
          cachePaths.add(path.resolve(profile.cacheFolder));
        }
        if (profile.outputFolder) {
          outputPaths.add(path.resolve(profile.outputFolder));
        }
      }

      // Get disk info for cache folder(s) — use first one found
      for (const cachePath of cachePaths) {
        try {
          const resolvedPath = fs.existsSync(cachePath) ? cachePath : path.dirname(cachePath);
          const stat = statfsSync(resolvedPath);
          disk['cache'] = {
            path: cachePath,
            freeBytes: stat.bsize * stat.bfree,
            totalBytes: stat.bsize * stat.blocks,
          };
          break;
        } catch {
          // skip inaccessible paths
        }
      }

      // Get disk info for output folder(s) — use first one found
      for (const outputPath of outputPaths) {
        try {
          const resolvedPath = fs.existsSync(outputPath) ? outputPath : path.dirname(outputPath);
          const stat = statfsSync(resolvedPath);
          disk['output'] = {
            path: outputPath,
            freeBytes: stat.bsize * stat.bfree,
            totalBytes: stat.bsize * stat.blocks,
          };
          break;
        } catch {
          // skip inaccessible paths
        }
      }

      // ─── Version ─────────────────────────────────────────────────────────
      let version = 'unknown';
      try {
        const pkgPath = path.join(PROJECT_ROOT, 'package.json');
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
        version = pkg.version;
      } catch {
        // fallback to unknown
      }

      // ─── Uptime ──────────────────────────────────────────────────────────
      const uptime = Math.floor(process.uptime());

      res.json({ gpu, nvenc, disk, uptime, version });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  return router;
}
