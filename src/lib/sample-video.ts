import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { logger } from './logger.js';

const SAMPLE_DIR = '.sample-videos';
const SAMPLE_FILENAME = 'sample-1080p-10s.mkv';
const DURATION = 10;
const WIDTH = 1920;
const HEIGHT = 1080;
const FPS = 30;

let generating = false;

/**
 * Get the path where the sample video is stored.
 */
export function getSampleVideoPath(cacheFolder: string): string {
  return path.join(cacheFolder, SAMPLE_DIR, SAMPLE_FILENAME);
}

/**
 * Check if the sample video already exists and is valid.
 */
export function sampleVideoExists(cacheFolder: string): boolean {
  const p = getSampleVideoPath(cacheFolder);
  if (!fs.existsSync(p)) return false;
  try {
    const stat = fs.statSync(p);
    // Must be at least 1 MB to be a valid video
    return stat.size > 1024 * 1024;
  } catch {
    return false;
  }
}

/**
 * Whether a generation is currently in progress.
 */
export function isGenerating(): boolean {
  return generating;
}

/**
 * Generate a visually demanding 1080p sample video using ffmpeg.
 *
 * Uses testsrc2 (bouncing ball, color bars, motion) with noise overlay and
 * subtle rotation — every frame is unique with high-frequency detail, making
 * it a genuinely hard compression test. Pink noise audio tests the audio pipeline.
 *
 * Produces a 10-second loopable clip. Runs synchronously (~3-8 seconds).
 */
export function ensureSampleVideo(cacheFolder: string): string {
  const outputPath = getSampleVideoPath(cacheFolder);

  if (sampleVideoExists(cacheFolder)) {
    return outputPath;
  }

  if (generating) {
    throw new Error('Sample video generation already in progress');
  }

  generating = true;
  try {
    const dir = path.join(cacheFolder, SAMPLE_DIR);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    logger.info('Generating sample video (1080p, 10s high-motion + audio)...');

    // Build the ffmpeg command with a visually demanding, high-motion source:
    //
    // Layer 1: testsrc2 — sharp color bars, moving elements, timestamp overlay
    // Layer 2: life — Game of Life cellular automaton (fast random motion, hard edges)
    // Layer 3: Overlay with blend — creates complex detail, gradients, and constant motion
    //
    // This produces a clip that's genuinely hard to compress: rapid pixel changes,
    // fine-grained detail, color gradients, and no static frames.
    //
    // Audio: pink noise (broadband, like real ambient audio — better test than a sine tone)
    const videoFilter = [
      // testsrc2: sharp test pattern with built-in motion (bouncing ball, color bars)
      `testsrc2=size=${WIDTH}x${HEIGHT}:rate=${FPS}:duration=${DURATION}`,
      // Overlay high-frequency noise to simulate film grain / real-world detail
      `noise=c0s=12:c0f=t+u`,
      // Subtle zoom/pan via smooth rotation to ensure no two frames are identical
      `rotate=0.02*sin(t*1.5):c=black@0:ow=${WIDTH}:oh=${HEIGHT}`,
    ].join(',');

    const cmd = [
      'ffmpeg -hide_banner -y',
      // Video: complex test source with motion + noise + rotation
      `-f lavfi -i "${videoFilter}"`,
      // Audio: pink noise (broadband, like real ambient audio)
      `-f lavfi -i "anoisesrc=d=${DURATION}:c=pink:r=48000:a=0.5"`,
      // Limit duration
      `-t ${DURATION}`,
      // Video codec: H.264 at high quality (this is the SOURCE, not the transcode output)
      '-c:v libx264 -preset fast -crf 16',
      // Audio codec: AAC
      '-c:a aac -b:a 128k',
      // Map both streams
      '-map 0:v:0 -map 1:a:0',
      // Pixel format
      '-pix_fmt yuv420p',
      `"${outputPath}"`,
    ].join(' ');

    execSync(cmd, {
      encoding: 'utf-8',
      timeout: 120_000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    if (!fs.existsSync(outputPath)) {
      throw new Error('ffmpeg completed but output file not found');
    }

    const stat = fs.statSync(outputPath);
    logger.info(`Sample video generated: ${(stat.size / 1024 / 1024).toFixed(1)} MB`);

    return outputPath;
  } catch (err) {
    // Clean up partial file
    if (fs.existsSync(outputPath)) {
      try { fs.unlinkSync(outputPath); } catch { /* ignore */ }
    }
    const msg = (err as Error).message || 'Unknown error';
    logger.error(`Failed to generate sample video: ${msg}`);
    throw new Error(`Failed to generate sample video: ${msg}`);
  } finally {
    generating = false;
  }
}

/**
 * Delete the cached sample video.
 */
export function deleteSampleVideo(cacheFolder: string): boolean {
  const p = getSampleVideoPath(cacheFolder);
  if (fs.existsSync(p)) {
    fs.unlinkSync(p);
    return true;
  }
  return false;
}
