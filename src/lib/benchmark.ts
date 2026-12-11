import { execSync } from 'node:child_process';
import { logger } from './logger.js';
import { saveBenchmark, getBenchmarks, getBenchmarkFps } from './db.js';
import type { VideoMetadata, Profile, TimeEstimate } from '../types/index.js';

/** Resolution tier dimensions for test patterns */
const TIER_DIMENSIONS: Record<string, { w: number; h: number }> = {
  '720p': { w: 1280, h: 720 },
  '1080p': { w: 1920, h: 1080 },
  '4K': { w: 3840, h: 2160 },
};

/** Map NVENC preset to libx265 preset */
const X265_PRESET_MAP: Record<string, string> = {
  p1: 'ultrafast',
  p2: 'superfast',
  p3: 'veryfast',
  p4: 'faster',
  p5: 'medium',
  p6: 'slow',
  p7: 'slower',
};

/**
 * Run a benchmark using ffmpeg's synthetic test source.
 * Encodes 10 seconds of test pattern and measures encoding fps.
 */
export function runBenchmark(
  preset: string,
  resolution: '720p' | '1080p' | '4K',
  gpu: boolean,
): { fps: number; duration: number } {
  const dims = TIER_DIMENSIONS[resolution];
  if (!dims) throw new Error(`Unknown resolution tier: ${resolution}`);

  const testDuration = 10;
  const input = `testsrc2=size=${dims.w}x${dims.h}:rate=24:duration=${testDuration}`;

  let cmd: string;
  if (gpu) {
    cmd = [
      'ffmpeg -hide_banner -y',
      `-f lavfi -i "${input}"`,
      `-c:v hevc_nvenc -preset ${preset} -cq:v 23 -b:v 0`,
      '-f null /dev/null',
    ].join(' ');
  } else {
    const x265Preset = X265_PRESET_MAP[preset] ?? 'faster';
    cmd = [
      'ffmpeg -hide_banner -y',
      `-f lavfi -i "${input}"`,
      `-c:v libx265 -preset ${x265Preset} -crf 23`,
      '-f null /dev/null',
    ].join(' ');
  }

  logger.info(`Running benchmark: ${preset} ${resolution} ${gpu ? 'GPU' : 'CPU'}`);
  const startMs = Date.now();

  try {
    // ffmpeg writes progress to stderr
    const output = execSync(cmd, {
      encoding: 'utf-8',
      timeout: 120_000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (err) {
    // ffmpeg exits non-zero sometimes even on success — check stderr for fps
    const stderr = (err as { stderr?: string }).stderr ?? '';
    const durationMs = Date.now() - startMs;

    // Parse fps from stderr output: "fps= 234"
    const fpsMatch = stderr.match(/fps=\s*(\d+(?:\.\d+)?)/);
    if (fpsMatch) {
      const fps = parseFloat(fpsMatch[1]);
      logger.info(`Benchmark result: ${fps.toFixed(1)} fps (${(durationMs / 1000).toFixed(1)}s)`);
      saveBenchmark(preset, resolution, gpu, false, fps);
      return { fps, duration: durationMs / 1000 };
    }

    // If we can't parse fps, estimate from total duration
    // 10 seconds of 24fps = 240 frames
    const totalFrames = testDuration * 24;
    const fps = totalFrames / (durationMs / 1000);
    logger.info(`Benchmark result (estimated): ${fps.toFixed(1)} fps (${(durationMs / 1000).toFixed(1)}s)`);
    saveBenchmark(preset, resolution, gpu, false, fps);
    return { fps, duration: durationMs / 1000 };
  }

  // Shouldn't reach here, but handle gracefully
  const durationMs = Date.now() - startMs;
  const totalFrames = testDuration * 24;
  const fps = totalFrames / (durationMs / 1000);
  saveBenchmark(preset, resolution, gpu, false, fps);
  return { fps, duration: durationMs / 1000 };
}

/**
 * Get resolution tier from dimensions.
 */
function getResolutionTier(width: number): '720p' | '1080p' | '4K' {
  if (width > 1920) return '4K';
  if (width > 1280) return '1080p';
  return '720p';
}

/**
 * Estimate transcode time for a file given its metadata and profile.
 */
export function estimateTranscodeTime(
  metadata: VideoMetadata,
  profile: Profile,
): TimeEstimate {
  const tier = getResolutionTier(Math.min(metadata.video.width, profile.maxWidth));
  const isGpu = true; // Default to GPU

  // Try exact benchmark match
  let fps = getBenchmarkFps(profile.nvencPreset, tier, isGpu);
  let confidence: 'high' | 'medium' | 'low' = 'high';
  let basedOn = `benchmark: ${profile.nvencPreset} ${tier} GPU`;

  if (fps === null) {
    // Try p4 as fallback with interpolation
    fps = getBenchmarkFps('p4', tier, isGpu);
    if (fps !== null) {
      // Approximate adjustment for different presets
      const presetNum = parseInt(profile.nvencPreset.replace('p', '') || '4');
      const adjustFactor = Math.pow(0.85, presetNum - 4); // each step slower ≈ 15% slower
      fps = fps * adjustFactor;
      confidence = 'medium';
      basedOn = `interpolated from p4 ${tier} benchmark`;
    }
  }

  if (fps === null) {
    // No benchmarks at all — rough estimate
    const baseEstimates: Record<string, number> = { '720p': 200, '1080p': 120, '4K': 40 };
    fps = baseEstimates[tier] ?? 100;
    confidence = 'low';
    basedOn = 'default estimate (no benchmarks run)';
  }

  // Complexity factors
  let complexityFactor = 1.0;
  if (metadata.isHDR && profile.removeHDR) {
    complexityFactor *= 1.8; // Tone-mapping is expensive
    basedOn += ' +HDR tonemap';
  }

  const estimatedSeconds = (metadata.duration / fps) * complexityFactor;

  return {
    estimatedSeconds: Math.round(estimatedSeconds),
    confidence,
    basedOn,
  };
}

/**
 * Get all stored benchmarks.
 */
export { getBenchmarks };
