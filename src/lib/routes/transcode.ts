import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {
  startTestTranscode,
  getTestSession,
  cancelTestTranscode,
} from '../test-transcode.js';
import { runBenchmark, estimateTranscodeTime, getBenchmarks } from '../benchmark.js';
import { probeFile } from '../ffmpeg.js';
import {
  ensureSampleVideo,
  sampleVideoExists,
  isGenerating,
  getSampleVideoPath,
} from '../sample-video.js';
import { VIDEO_EXTENSIONS } from '../../types/index.js';
import type { Profile, TestTranscodeRequest } from '../../types/index.js';

/**
 * Serve a video file with proper Content-Type and HTTP Range support.
 * Range support is essential for browser video seeking/scrubbing.
 */
function serveVideo(req: import('express').Request, res: import('express').Response, filePath: string): void {
  const stat = fs.statSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const mimeTypes: Record<string, string> = {
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mkv': 'video/x-matroska',
  };
  const contentType = mimeTypes[ext] || 'video/mp4';

  const range = req.headers.range;
  if (range) {
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
    const chunkSize = end - start + 1;

    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunkSize,
      'Content-Type': contentType,
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Length': stat.size,
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
    });
    fs.createReadStream(filePath).pipe(res);
  }
}

export function transcodeRoutes(getProfiles: () => Profile[]): Router {
  const router = Router();

  // ─── Test Transcode ────────────────────────────────────────────────────

  router.post('/test-transcode', async (req, res) => {
    const { filePath, profileName, startTime, duration, profileOverrides } = req.body as TestTranscodeRequest;
    if (!filePath || !profileName) {
      res.status(400).json({ error: 'filePath and profileName are required' });
      return;
    }
    try {
      const profiles = getProfiles();
      const profile = profiles.find(p => p.name === profileName);
      if (!profile) {
        res.status(404).json({ error: `Profile "${profileName}" not found` });
        return;
      }
      if (!fs.existsSync(filePath)) {
        res.status(404).json({ error: `File not found: ${filePath}` });
        return;
      }
      // Merge live form overrides onto the saved profile so the test
      // encodes with whatever the user currently has in the sliders
      const effectiveProfile = profileOverrides
        ? { ...profile, ...profileOverrides, name: profile.name }
        : profile;
      const id = await startTestTranscode(filePath, effectiveProfile, startTime, duration);
      res.json({ id });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.get('/test-transcode/:id', (req, res) => {
    const session = getTestSession(req.params.id);
    if (!session) {
      res.status(404).json({ error: 'Test session not found' });
      return;
    }
    res.json({
      id: session.id,
      status: session.status,
      progress: session.progress,
      outputUrl: session.outputPath ? `/api/test-transcode/${session.id}/video` : null,
      sourceUrl: session.sourceClipPath ? `/api/test-transcode/${session.id}/source` : null,
      outputSize: session.outputSize,
      error: session.error,
    });
  });

  router.delete('/test-transcode/:id', (req, res) => {
    const ok = cancelTestTranscode(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Test session not found' });
      return;
    }
    res.json({ ok: true });
  });

  router.get('/test-transcode/:id/video', (req, res) => {
    const session = getTestSession(req.params.id);
    if (!session?.outputPath || !fs.existsSync(session.outputPath)) {
      res.status(404).json({ error: 'Video not found' });
      return;
    }
    serveVideo(req, res, session.outputPath);
  });

  router.get('/test-transcode/:id/source', (req, res) => {
    const session = getTestSession(req.params.id);
    if (!session?.sourceClipPath || !fs.existsSync(session.sourceClipPath)) {
      res.status(404).json({ error: 'Source clip not found' });
      return;
    }
    serveVideo(req, res, session.sourceClipPath);
  });

  // ─── Sample Video ──────────────────────────────────────────────────────

  router.get('/sample-video', (req, res) => {
    const profileName = req.query.profile as string;
    const profiles = getProfiles();
    const profile = profileName
      ? profiles.find(p => p.name === profileName)
      : profiles[0];
    const cacheFolder = profile?.cacheFolder ?? 'cache';

    res.json({
      available: sampleVideoExists(cacheFolder),
      generating: isGenerating(),
      path: getSampleVideoPath(cacheFolder),
    });
  });

  router.post('/sample-video/ensure', (req, res) => {
    const profileName = req.body?.profile as string | undefined;
    const profiles = getProfiles();
    const profile = profileName
      ? profiles.find(p => p.name === profileName)
      : profiles[0];
    const cacheFolder = profile?.cacheFolder ?? 'cache';

    try {
      const videoPath = ensureSampleVideo(cacheFolder);
      const stat = fs.statSync(videoPath);
      res.json({
        ok: true,
        path: videoPath,
        size: stat.size,
        name: path.basename(videoPath),
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // ─── File Browser ─────────────────────────────────────────────────────

  router.get('/files', (req, res) => {
    const folder = req.query.folder as string;
    const limit = parseInt(req.query.limit as string) || 50;
    if (!folder) {
      res.status(400).json({ error: 'folder query param is required' });
      return;
    }
    try {
      if (!fs.existsSync(folder)) {
        res.json({ files: [] });
        return;
      }
      const entries = fs.readdirSync(folder, { withFileTypes: true });
      const files: Array<{ path: string; name: string; size: number }> = [];
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const ext = path.extname(entry.name).toLowerCase();
        if (!VIDEO_EXTENSIONS.has(ext)) continue;
        const fullPath = path.join(folder, entry.name);
        try {
          const stat = fs.statSync(fullPath);
          files.push({ path: fullPath, name: entry.name, size: stat.size });
        } catch {
          // skip unreadable files
        }
        if (files.length >= limit) break;
      }
      files.sort((a, b) => a.name.localeCompare(b.name));
      res.json({ files });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // ─── Benchmarks & Time Estimation ──────────────────────────────────────

  router.post('/benchmark/run', (req, res) => {
    const { preset, resolution, gpu } = req.body;
    if (!preset || !resolution) {
      res.status(400).json({ error: 'preset and resolution are required' });
      return;
    }
    try {
      const result = runBenchmark(preset, resolution, gpu ?? true);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.get('/benchmark/results', (_req, res) => {
    try {
      const results = getBenchmarks();
      res.json(results);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.get('/estimate', async (req, res) => {
    const filePath = req.query.file as string;
    const profileName = req.query.profile as string;
    if (!filePath || !profileName) {
      res.status(400).json({ error: 'file and profile query params are required' });
      return;
    }
    try {
      const profiles = getProfiles();
      const profile = profiles.find(p => p.name === profileName);
      if (!profile) {
        res.status(404).json({ error: `Profile "${profileName}" not found` });
        return;
      }
      const metadata = await probeFile(filePath);
      const estimate = estimateTranscodeTime(metadata, profile);
      res.json(estimate);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  return router;
}
