import ffmpeg from 'fluent-ffmpeg';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { probeFile } from './ffmpeg.js';
import { runPreflight } from './preflight.js';
import { buildCommandFromStrategy } from './transcode.js';
import { logger } from './logger.js';
import type { Profile, TranscodeProgress, TranscodeStrategy, VideoMetadata } from '../types/index.js';

export interface TestSession {
  id: string;
  status: 'running' | 'completed' | 'failed';
  progress: TranscodeProgress | null;
  outputPath: string | null;
  sourcePath: string | null;
  sourceClipPath: string | null;
  outputSize: number;
  error: string | null;
  kill: (() => void) | null;
}

const sessions = new Map<string, TestSession>();

const PREVIEW_DIR_NAME = '.test-previews';
const DEFAULT_DURATION = 12;

/**
 * Convert a strategy from HEVC to H.264 for browser preview compatibility.
 * HEVC doesn't play in most Linux browsers (Chrome needs VAAPI/Intel, Firefox has no support).
 * H.264 at the same CQ/quality level looks visually identical — only compression efficiency differs.
 * All filters (resize, deinterlace, tonemap) remain exactly the same.
 */
function strategyToH264(strategy: TranscodeStrategy): TranscodeStrategy {
  const opts = strategy.videoOutputOptions.map(opt => {
    if (opt === '-c:v hevc_nvenc') return '-c:v h264_nvenc';
    if (opt === '-c:v libx265') return '-c:v libx264';
    // HEVC-specific tag not needed for H.264
    if (opt === '-tag:v hvc1') return '';
    // 10-bit p010le not supported by H.264 — force 8-bit
    if (opt === '-pix_fmt p010le') return '-pix_fmt yuv420p';
    return opt;
  }).filter(Boolean);

  return { ...strategy, videoOutputOptions: opts };
}

function getPreviewDir(cacheFolder: string): string {
  const dir = path.join(cacheFolder, PREVIEW_DIR_NAME);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Extract a short clip from the source file into browser-playable MP4.
 * Tries stream copy first (bit-perfect, fast). Falls back to near-lossless
 * re-encode only if the source codecs are incompatible with MP4 container.
 */
async function extractSourceClip(
  filePath: string,
  outputPath: string,
  startTime: number,
  duration: number,
): Promise<void> {
  // Try stream copy first — preserves original quality exactly
  try {
    await new Promise<void>((resolve, reject) => {
      ffmpeg(filePath)
        .inputOptions([`-ss ${startTime}`])
        .outputOptions([
          '-t', String(duration),
          '-map', '0:v:0',
          '-map', '0:a:0?',
          '-c:v', 'copy',
          '-c:a', 'copy',
          '-sn', // drop subs (bitmap subs can't go in MP4)
          '-movflags', '+faststart',
        ])
        .output(outputPath)
        .on('end', () => resolve())
        .on('error', (err) => reject(err))
        .run();
    });
    // Verify the output is valid
    if (fs.existsSync(outputPath) && fs.statSync(outputPath).size > 0) {
      return;
    }
  } catch {
    // Stream copy failed — clean up partial output and fall back
    if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);
    logger.debug('Source clip stream copy failed, falling back to re-encode');
  }

  // Fallback: near-lossless re-encode for browser compatibility
  await new Promise<void>((resolve, reject) => {
    ffmpeg(filePath)
      .inputOptions([`-ss ${startTime}`])
      .outputOptions([
        '-t', String(duration),
        '-map', '0:v:0',
        '-map', '0:a:0?',
        '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '1',
        '-c:a', 'aac', '-b:a', '192k',
        '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart',
      ])
      .output(outputPath)
      .on('end', () => resolve())
      .on('error', (err) => reject(err))
      .run();
  });
}

/**
 * Start a test transcode — encodes a short clip with the given profile settings.
 */
export async function startTestTranscode(
  filePath: string,
  profile: Profile,
  startTime?: number,
  duration?: number,
): Promise<string> {
  const id = crypto.randomUUID();
  const clipDuration = duration ?? DEFAULT_DURATION;

  const session: TestSession = {
    id,
    status: 'running',
    progress: null,
    outputPath: null,
    sourcePath: filePath,
    sourceClipPath: null,
    outputSize: 0,
    error: null,
    kill: null,
  };
  sessions.set(id, session);

  // Run async — don't await so the API can return immediately
  (async () => {
    try {
      // Probe the file
      const metadata = await probeFile(filePath);

      // Calculate start time (default: middle of file)
      const clipStart = startTime ?? Math.max(0, Math.floor(metadata.duration / 2) - Math.floor(clipDuration / 2));

      // Set up output paths — always use MP4 for browser playback
      // (MKV/WebM are not universally supported in browsers)
      const previewDir = getPreviewDir(profile.cacheFolder);
      const outputFile = path.join(previewDir, `${id}.mp4`);
      const sourceClipFile = path.join(previewDir, `${id}-source.mp4`);

      // Extract source clip for comparison (fast copy)
      try {
        await extractSourceClip(filePath, sourceClipFile, clipStart, clipDuration);
        session.sourceClipPath = sourceClipFile;
      } catch (err) {
        logger.warn(`Failed to extract source clip: ${(err as Error).message}`);
      }

      // Force MP4 output for browser playback
      const previewProfile = { ...profile, outputFormat: 'mp4' as const };

      // Run full preflight analysis (detects interlace, subtitles, pixel format, builds strategy cascade)
      const checkResult = {
        needsTranscode: true,
        reasons: ['test transcode'],
        metadata,
        targetWidth: previewProfile.maxWidth,
        targetHeight: previewProfile.maxHeight,
      };

      const preflight = await runPreflight(metadata, previewProfile, checkResult);
      if (preflight.strategies.length === 0) {
        session.status = 'failed';
        session.error = 'No viable transcode strategy found';
        return;
      }

      // Use H.264 instead of HEVC for browser preview compatibility.
      // Visual quality is identical at the same CQ — only file size differs.
      const strategy = strategyToH264(preflight.strategies[0]);

      // Build command with time limit
      const cmd = buildCommandFromStrategy(
        filePath,
        outputFile,
        metadata,
        strategy,
      );

      // Add seek and duration limits + faststart for progressive browser playback
      cmd.inputOptions([`-ss ${clipStart}`]);
      cmd.outputOptions(['-t', String(clipDuration), '-movflags', '+faststart']);

      const startMs = Date.now();

      // Track the command for cancellation
      let command: ReturnType<typeof ffmpeg> | null = cmd;
      session.kill = () => {
        if (command) {
          try {
            command.kill('SIGKILL');
          } catch {
            // already dead
          }
        }
      };

      await new Promise<void>((resolve, reject) => {
        cmd
          .on('progress', (progress) => {
            const percent = progress.percent ?? 0;
            const elapsed = (Date.now() - startMs) / 1000;
            const eta = percent > 0 ? (elapsed / percent) * (100 - percent) : 0;

            session.progress = {
              percent: Math.min(100, Math.max(0, percent)),
              fps: progress.currentFps ?? 0,
              speed: parseFloat(String(progress.currentKbps ?? 0)),
              eta,
              currentSize: progress.targetSize ? progress.targetSize * 1024 : 0,
              timemark: progress.timemark ?? '00:00:00',
            };
          })
          .on('end', () => resolve())
          .on('error', (err) => reject(err))
          .run();
      });

      command = null;
      session.kill = null;

      // Verify output exists
      if (fs.existsSync(outputFile)) {
        const stat = fs.statSync(outputFile);
        session.outputPath = outputFile;
        session.outputSize = stat.size;
        session.status = 'completed';
        session.progress = {
          percent: 100,
          fps: 0,
          speed: 0,
          eta: 0,
          currentSize: stat.size,
          timemark: '',
        };
        logger.info(`Test transcode completed: ${id} (${(stat.size / 1024 / 1024).toFixed(1)} MB)`);
      } else {
        session.status = 'failed';
        session.error = 'Output file not found after transcode';
      }
    } catch (err) {
      session.status = 'failed';
      session.error = (err as Error).message;
      logger.warn(`Test transcode failed: ${id} — ${session.error}`);
    }
  })();

  return id;
}

/**
 * Get the status of a test transcode session.
 */
export function getTestSession(id: string): TestSession | undefined {
  return sessions.get(id);
}

/**
 * Cancel a running test transcode and clean up.
 */
export function cancelTestTranscode(id: string): boolean {
  const session = sessions.get(id);
  if (!session) return false;

  if (session.kill) {
    session.kill();
  }

  // Clean up files
  if (session.outputPath && fs.existsSync(session.outputPath)) {
    fs.unlinkSync(session.outputPath);
  }
  if (session.sourceClipPath && fs.existsSync(session.sourceClipPath)) {
    fs.unlinkSync(session.sourceClipPath);
  }

  sessions.delete(id);
  return true;
}

/**
 * Clean up test preview files older than 1 hour.
 */
export function cleanupOldPreviews(cacheFolder: string): number {
  const previewDir = path.join(cacheFolder, PREVIEW_DIR_NAME);
  if (!fs.existsSync(previewDir)) return 0;

  const oneHourAgo = Date.now() - 60 * 60 * 1000;
  let removed = 0;

  for (const file of fs.readdirSync(previewDir)) {
    const filePath = path.join(previewDir, file);
    try {
      const stat = fs.statSync(filePath);
      if (stat.mtimeMs < oneHourAgo) {
        fs.unlinkSync(filePath);
        removed++;
      }
    } catch {
      // skip
    }
  }

  // Clean up stale sessions too
  for (const [id, session] of sessions) {
    if (session.status !== 'running') {
      const hasFiles =
        (session.outputPath && fs.existsSync(session.outputPath)) ||
        (session.sourceClipPath && fs.existsSync(session.sourceClipPath));
      if (!hasFiles) {
        sessions.delete(id);
      }
    }
  }

  return removed;
}
