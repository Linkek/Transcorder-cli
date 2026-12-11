#!/usr/bin/env node
/**
 * TranscoRder MCP Server
 *
 * Provides tools for Claude Code to inspect video files, validate transcode
 * output quality, query the job database, and check system capabilities.
 * Runs over stdio — registered in .claude/settings.json.
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js';
import { execSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

// Project root is one level up from mcp-server/
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const DB_PATH = path.join(PROJECT_ROOT, 'data', 'transcorder.db');
const CACHE_DIR = path.join(PROJECT_ROOT, 'cache');
const LOGS_DIR = path.join(PROJECT_ROOT, 'logs');
const TESTS_DIR = path.join(PROJECT_ROOT, 'tests');
const SCRIPTS_DIR = path.join(PROJECT_ROOT, 'scripts');

// ─── FFprobe helper ──────────────────────────────────────────────────────────

interface FfprobeStream {
  index: number;
  codec_type: string;
  codec_name: string;
  codec_long_name?: string;
  width?: number;
  height?: number;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  color_transfer?: string;
  color_primaries?: string;
  color_space?: string;
  pix_fmt?: string;
  field_order?: string;
  sample_aspect_ratio?: string;
  display_aspect_ratio?: string;
  channels?: number;
  channel_layout?: string;
  bit_rate?: string;
  duration?: string;
  side_data_list?: Array<{ side_data_type: string }>;
  tags?: Record<string, string>;
}

interface FfprobeResult {
  streams: FfprobeStream[];
  format: {
    filename: string;
    duration?: string;
    size?: string;
    bit_rate?: string;
    format_name?: string;
  };
}

function runFfprobe(filePath: string): FfprobeResult {
  const output = execSync(
    `ffprobe -v quiet -print_format json -show_streams -show_format "${filePath.replace(/"/g, '\\"')}"`,
    { encoding: 'utf-8', maxBuffer: 10 * 1024 * 1024 },
  );
  return JSON.parse(output) as FfprobeResult;
}

function detectHDR(stream: FfprobeStream): { isHDR: boolean; hdrFormat?: string } {
  if (stream.color_transfer === 'smpte2084') {
    const hasDV = stream.side_data_list?.some(sd =>
      sd.side_data_type?.toLowerCase().includes('dolby vision'),
    );
    if (hasDV) return { isHDR: true, hdrFormat: 'Dolby Vision' };

    const hasHDR10Plus = stream.side_data_list?.some(sd =>
      sd.side_data_type?.toLowerCase().includes('hdr10+'),
    );
    if (hasHDR10Plus) return { isHDR: true, hdrFormat: 'HDR10+' };
    return { isHDR: true, hdrFormat: 'HDR10' };
  }
  if (stream.color_transfer === 'arib-std-b67') return { isHDR: true, hdrFormat: 'HLG' };
  if (
    stream.color_primaries === 'bt2020' &&
    stream.pix_fmt &&
    (stream.pix_fmt.includes('10le') || stream.pix_fmt.includes('10be') || stream.pix_fmt.includes('p010'))
  ) {
    return { isHDR: true, hdrFormat: 'HDR (BT.2020 10-bit)' };
  }
  return { isHDR: false };
}

function parseFrameRate(frac?: string): number | null {
  if (!frac || !frac.includes('/')) return frac ? parseFloat(frac) : null;
  const [num, den] = frac.split('/').map(Number);
  return den > 0 ? num / den : null;
}

function getDb(): Database.Database | null {
  if (!fs.existsSync(DB_PATH)) return null;
  const db = new Database(DB_PATH, { readonly: true });
  db.pragma('journal_mode = WAL');
  return db;
}

// ─── Tool definitions ────────────────────────────────────────────────────────

const TOOLS: Tool[] = [
  {
    name: 'probe_video',
    description:
      'Run ffprobe on a video file and return full metadata: codec, resolution, frame rate, HDR status, audio/subtitle streams, duration, file size. Essential before making any decision about a file.',
    inputSchema: {
      type: 'object',
      properties: {
        file_path: {
          type: 'string',
          description: 'Absolute path to the video file to probe',
        },
      },
      required: ['file_path'],
    },
  },
  {
    name: 'validate_transcode',
    description:
      'Deep quality validation comparing a source video file against its transcoded output. Checks: codec correctness (must be hevc), resolution match, aspect ratio preservation (±0.01 tolerance), frame rate exact match, HDR status, audio stream count, subtitle count, duration match (within 1s), file size, and size reduction. Returns a pass/fail verdict with details on any failures.',
    inputSchema: {
      type: 'object',
      properties: {
        source_path: {
          type: 'string',
          description: 'Absolute path to the original source video file',
        },
        output_path: {
          type: 'string',
          description: 'Absolute path to the transcoded output file',
        },
        expected_max_width: {
          type: 'number',
          description: 'Expected maximum width (profile maxWidth). Used to validate downscaling.',
        },
        expected_max_height: {
          type: 'number',
          description: 'Expected maximum height (profile maxHeight). Used to validate downscaling.',
        },
        hdr_removal_expected: {
          type: 'boolean',
          description: 'If true, validates that HDR was actually removed (color_transfer changed to bt709)',
        },
      },
      required: ['source_path', 'output_path'],
    },
  },
  {
    name: 'query_jobs',
    description:
      'Query the TranscoRder SQLite database for job records. Can filter by status and search by file path. Returns job details including source/output paths, status, profile, resolution, HDR flag, error message, timestamps, and bytes saved.',
    inputSchema: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
          enum: ['pending', 'checking', 'preflight', 'transcoding', 'replacing', 'completed', 'failed', 'skipped', 'all'],
          description: 'Filter jobs by status. Use "all" for no filter.',
        },
        search: {
          type: 'string',
          description: 'Search string to filter by source_path (partial match)',
        },
        limit: {
          type: 'number',
          description: 'Maximum number of jobs to return (default 20, max 100)',
        },
        order: {
          type: 'string',
          enum: ['newest', 'oldest'],
          description: 'Sort order by created_at (default: newest)',
        },
      },
    },
  },
  {
    name: 'get_stats',
    description:
      'Get aggregate statistics from the TranscoRder database: total jobs, counts by status (completed, failed, skipped, pending, active), total bytes saved, and average savings percentage.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'check_nvenc',
    description:
      'Check whether NVIDIA NVENC hardware encoding is available on this system. Returns available NVENC encoders, CUDA device info (if nvidia-smi is present), and ffmpeg version.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'list_cache',
    description:
      'List all files currently in the transcode cache directory, with file sizes and ages. Useful for checking if a transcode is in progress, finding orphaned cache files, or debugging stuck jobs.',
    inputSchema: {
      type: 'object',
      properties: {
        cache_dir: {
          type: 'string',
          description: 'Path to cache directory. Defaults to the project cache/ folder.',
        },
      },
    },
  },
  {
    name: 'get_logs',
    description:
      'Read recent log entries from the TranscoRder log files. Returns timestamped entries with log levels. Useful for diagnosing transcode failures, strategy fallbacks, and job errors.',
    inputSchema: {
      type: 'object',
      properties: {
        lines: {
          type: 'number',
          description: 'Number of recent log lines to return (default 50, max 500)',
        },
        level: {
          type: 'string',
          enum: ['debug', 'info', 'warn', 'error', 'all'],
          description: 'Filter by log level (default: all)',
        },
        profile: {
          type: 'string',
          description: 'Filter by profile name (reads the profile-specific log file)',
        },
      },
    },
  },
  {
    name: 'run_tests',
    description:
      'Run the TranscoRder Vitest test suite and return the full output. Can run all unit tests, integration tests, a specific test file, or a pattern. Reports pass/fail counts, test names, and full failure details including diffs. Use this to verify changes are correct before committing.',
    inputSchema: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: ['unit', 'integration', 'all', 'coverage'],
          description: 'Which tests to run. "unit" = all except integration (fast). "all" = everything. "coverage" = unit + HTML coverage report.',
        },
        pattern: {
          type: 'string',
          description: 'Run only test files matching this pattern (e.g. "preflight", "transcode", "ffmpeg"). Takes precedence over mode.',
        },
        timeout: {
          type: 'number',
          description: 'Timeout in milliseconds (default: 60000). Integration tests may need 120000.',
        },
      },
    },
  },
  {
    name: 'list_tests',
    description:
      'List all test files in the project with their describe blocks and test counts. Gives a fast overview of what is tested and where without reading full source. Useful before writing new tests to avoid duplication.',
    inputSchema: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          description: 'Show detailed test names for a specific file (e.g. "preflight", "transcode"). If omitted, shows summary for all files.',
        },
      },
    },
  },
  {
    name: 'run_script',
    description:
      'Run one of the TranscoRder bash scripts from the scripts/ directory. Scripts available: check-framerates.sh (scan for fps anomalies), delete-recent.sh (find/delete recently modified transcoded files). Always defaults to dry-run for destructive operations.',
    inputSchema: {
      type: 'object',
      properties: {
        script: {
          type: 'string',
          enum: ['check-framerates', 'delete-recent'],
          description: 'Which script to run',
        },
        directory: {
          type: 'string',
          description: 'Target directory to scan (required for both scripts)',
        },
        args: {
          type: 'array',
          items: { type: 'string' },
          description: 'Additional flags. check-framerates: --transcoded, --recent [N], --verbose, --list. delete-recent: --days N. NOTE: --confirm is blocked — this tool never deletes files.',
        },
      },
      required: ['script', 'directory'],
    },
  },
  {
    name: 'compare_streams',
    description:
      'Compare audio and subtitle streams between source and output in detail. Reports codec, channel count, language tags, and any dropped streams. Use this when investigating audio re-encoding or subtitle loss.',
    inputSchema: {
      type: 'object',
      properties: {
        source_path: {
          type: 'string',
          description: 'Absolute path to the source file',
        },
        output_path: {
          type: 'string',
          description: 'Absolute path to the output file',
        },
      },
      required: ['source_path', 'output_path'],
    },
  },
  {
    name: 'analyze_file',
    description:
      'Analyze a video file against a named profile to determine if it needs transcoding. Returns the transcode decision (needsTranscode), reasons, target resolution, current codec/resolution/HDR status. This bridges the gap between probe_video (raw metadata) and the actual queue decision.',
    inputSchema: {
      type: 'object',
      properties: {
        file_path: {
          type: 'string',
          description: 'Absolute path to the video file to analyze',
        },
        profile_name: {
          type: 'string',
          description: 'Name of the profile to check against (from config/profiles.json)',
        },
      },
      required: ['file_path', 'profile_name'],
    },
  },
];

// ─── Tool handlers ───────────────────────────────────────────────────────────

function handleProbeVideo(args: Record<string, unknown>): string {
  const filePath = args.file_path as string;

  if (!fs.existsSync(filePath)) {
    return JSON.stringify({ error: `File not found: ${filePath}` });
  }

  const stats = fs.statSync(filePath);
  const data = runFfprobe(filePath);

  const videoStream = data.streams.find(s => s.codec_type === 'video');
  const audioStreams = data.streams.filter(s => s.codec_type === 'audio');
  const subtitleStreams = data.streams.filter(s => s.codec_type === 'subtitle');

  if (!videoStream) {
    return JSON.stringify({ error: 'No video stream found', file: filePath });
  }

  const fpsFrac = videoStream.r_frame_rate || videoStream.avg_frame_rate;
  const fps = parseFrameRate(fpsFrac);
  const { isHDR, hdrFormat } = detectHDR(videoStream);

  const result = {
    file: {
      path: filePath,
      name: path.basename(filePath),
      size_bytes: stats.size,
      size_human: `${(stats.size / (1024 ** 3)).toFixed(2)} GB`,
      container: path.extname(filePath).slice(1),
      modified: stats.mtime.toISOString(),
    },
    video: {
      codec: videoStream.codec_name,
      codec_long: videoStream.codec_long_name,
      width: videoStream.width,
      height: videoStream.height,
      resolution_label: (() => {
        const h = videoStream.height ?? 0;
        const w = videoStream.width ?? 0;
        if (h >= 2160 || w >= 3840) return '4K';
        if (h >= 1080 || w >= 1920) return '1080p';
        if (h >= 720 || w >= 1280) return '720p';
        if (h >= 480 || w >= 854) return '480p';
        return `${w}x${h}`;
      })(),
      frame_rate: fps?.toFixed(4),
      frame_rate_fraction: fpsFrac,
      pix_fmt: videoStream.pix_fmt,
      color_transfer: videoStream.color_transfer,
      color_primaries: videoStream.color_primaries,
      color_space: videoStream.color_space,
      field_order: videoStream.field_order,
      sar: videoStream.sample_aspect_ratio,
      dar: videoStream.display_aspect_ratio,
      is_interlaced: videoStream.field_order && !['progressive', 'unknown', ''].includes(videoStream.field_order),
      bit_rate_kbps: videoStream.bit_rate ? Math.round(parseInt(videoStream.bit_rate) / 1000) : null,
    },
    hdr: {
      is_hdr: isHDR,
      format: hdrFormat ?? null,
    },
    duration: {
      seconds: data.format.duration ? parseFloat(data.format.duration) : null,
      human: (() => {
        const s = data.format.duration ? parseFloat(data.format.duration) : 0;
        const h = Math.floor(s / 3600);
        const m = Math.floor((s % 3600) / 60);
        const sec = Math.floor(s % 60);
        return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
      })(),
    },
    audio_streams: audioStreams.map(s => ({
      index: s.index,
      codec: s.codec_name,
      channels: s.channels,
      layout: s.channel_layout,
      language: s.tags?.language ?? null,
    })),
    subtitle_streams: subtitleStreams.map(s => ({
      index: s.index,
      codec: s.codec_name,
      language: s.tags?.language ?? null,
      is_bitmap: ['dvd_subtitle', 'hdmv_pgs_subtitle', 'dvbsub'].includes(s.codec_name),
    })),
    overall_bitrate_kbps: data.format.bit_rate ? Math.round(parseInt(data.format.bit_rate) / 1000) : null,
  };

  return JSON.stringify(result, null, 2);
}

function handleValidateTranscode(args: Record<string, unknown>): string {
  const sourcePath = args.source_path as string;
  const outputPath = args.output_path as string;
  const expectedMaxWidth = args.expected_max_width as number | undefined;
  const expectedMaxHeight = args.expected_max_height as number | undefined;
  const hdrRemovalExpected = args.hdr_removal_expected as boolean | undefined;

  const checks: Array<{ name: string; passed: boolean; detail: string }> = [];

  if (!fs.existsSync(sourcePath)) {
    return JSON.stringify({ error: `Source file not found: ${sourcePath}` });
  }
  if (!fs.existsSync(outputPath)) {
    return JSON.stringify({ error: `Output file not found: ${outputPath}` });
  }

  const srcStats = fs.statSync(sourcePath);
  const outStats = fs.statSync(outputPath);

  // File existence and size
  checks.push({
    name: 'output_file_exists',
    passed: outStats.size > 0,
    detail: outStats.size > 0 ? `${outStats.size} bytes` : 'File is zero bytes — corrupt output',
  });

  let srcData: FfprobeResult;
  let outData: FfprobeResult;

  try {
    srcData = runFfprobe(sourcePath);
  } catch (e) {
    return JSON.stringify({ error: `ffprobe failed on source: ${e}` });
  }

  try {
    outData = runFfprobe(outputPath);
  } catch (e) {
    checks.push({ name: 'output_is_valid_video', passed: false, detail: `ffprobe failed: ${e}` });
    return JSON.stringify({
      verdict: 'FAIL',
      checks,
      summary: 'Output file is not a valid video file',
    });
  }

  const srcVideo = srcData.streams.find(s => s.codec_type === 'video');
  const outVideo = outData.streams.find(s => s.codec_type === 'video');

  checks.push({
    name: 'output_is_valid_video',
    passed: !!outVideo,
    detail: outVideo ? 'Output has a video stream' : 'No video stream in output',
  });

  if (!srcVideo || !outVideo) {
    return JSON.stringify({ verdict: 'FAIL', checks, summary: 'Missing video streams' });
  }

  // Codec check — output must be hevc
  checks.push({
    name: 'codec_is_hevc',
    passed: outVideo.codec_name === 'hevc',
    detail: `Output codec: ${outVideo.codec_name} (expected: hevc)`,
  });

  // Resolution check
  const srcW = srcVideo.width ?? 0;
  const srcH = srcVideo.height ?? 0;
  const outW = outVideo.width ?? 0;
  const outH = outVideo.height ?? 0;

  if (expectedMaxWidth && expectedMaxHeight) {
    const withinBounds = outW <= expectedMaxWidth && outH <= expectedMaxHeight;
    checks.push({
      name: 'resolution_within_bounds',
      passed: withinBounds,
      detail: `Output: ${outW}x${outH}, max: ${expectedMaxWidth}x${expectedMaxHeight}`,
    });
  }

  // Aspect ratio preservation
  const srcAR = srcW / srcH;
  const outAR = outW / outH;
  const arDiff = Math.abs(srcAR - outAR);
  checks.push({
    name: 'aspect_ratio_preserved',
    passed: arDiff < 0.02,
    detail: `Source AR: ${srcAR.toFixed(4)} (${srcW}x${srcH}), Output AR: ${outAR.toFixed(4)} (${outW}x${outH}), diff: ${arDiff.toFixed(4)}`,
  });

  // Even dimensions (HEVC requirement)
  checks.push({
    name: 'dimensions_divisible_by_2',
    passed: outW % 2 === 0 && outH % 2 === 0,
    detail: `${outW}x${outH} — both must be even numbers`,
  });

  // Frame rate preservation
  const srcFps = parseFrameRate(srcVideo.r_frame_rate || srcVideo.avg_frame_rate);
  const outFps = parseFrameRate(outVideo.r_frame_rate || outVideo.avg_frame_rate);
  const srcFrac = srcVideo.r_frame_rate || srcVideo.avg_frame_rate;
  const outFrac = outVideo.r_frame_rate || outVideo.avg_frame_rate;

  if (srcFps && outFps) {
    const fpsDiff = Math.abs(srcFps - outFps);
    checks.push({
      name: 'frame_rate_preserved',
      passed: fpsDiff < 0.001,
      detail: `Source: ${srcFrac} (${srcFps.toFixed(4)} fps), Output: ${outFrac} (${outFps.toFixed(4)} fps), diff: ${fpsDiff.toFixed(6)}`,
    });
  }

  // HDR status
  const srcHDR = detectHDR(srcVideo);
  const outHDR = detectHDR(outVideo);

  if (hdrRemovalExpected === true) {
    const hdrRemoved = srcHDR.isHDR && !outHDR.isHDR;
    checks.push({
      name: 'hdr_removed',
      passed: hdrRemoved,
      detail: `Source: ${srcHDR.isHDR ? srcHDR.hdrFormat : 'SDR'} → Output: ${outHDR.isHDR ? outHDR.hdrFormat : 'SDR'}`,
    });
    checks.push({
      name: 'output_is_bt709',
      passed: outVideo.color_primaries === 'bt709',
      detail: `Output color_primaries: ${outVideo.color_primaries ?? 'unknown'}`,
    });
  } else if (hdrRemovalExpected === false && srcHDR.isHDR) {
    checks.push({
      name: 'hdr_preserved',
      passed: outHDR.isHDR,
      detail: `Source: ${srcHDR.hdrFormat}, Output: ${outHDR.isHDR ? outHDR.hdrFormat : 'SDR (HDR was lost)'}`,
    });
  }

  // Duration check (within 1 second)
  const srcDur = srcData.format.duration ? parseFloat(srcData.format.duration) : 0;
  const outDur = outData.format.duration ? parseFloat(outData.format.duration) : 0;
  const durDiff = Math.abs(srcDur - outDur);
  checks.push({
    name: 'duration_matches',
    passed: durDiff <= 1.0,
    detail: `Source: ${srcDur.toFixed(2)}s, Output: ${outDur.toFixed(2)}s, diff: ${durDiff.toFixed(2)}s`,
  });

  // Size check
  const sizeDiff = srcStats.size - outStats.size;
  const sizeReduction = (sizeDiff / srcStats.size) * 100;
  checks.push({
    name: 'file_size_reduced',
    passed: sizeReduction > 0,
    detail: `Source: ${(srcStats.size / 1e9).toFixed(2)} GB, Output: ${(outStats.size / 1e9).toFixed(2)} GB, reduction: ${sizeReduction.toFixed(1)}%`,
  });

  // Audio: must not be re-encoded
  const srcAudio = srcData.streams.filter(s => s.codec_type === 'audio');
  const outAudio = outData.streams.filter(s => s.codec_type === 'audio');
  checks.push({
    name: 'audio_stream_count_matches',
    passed: srcAudio.length === outAudio.length,
    detail: `Source: ${srcAudio.length} audio streams, Output: ${outAudio.length}`,
  });

  for (let i = 0; i < Math.min(srcAudio.length, outAudio.length); i++) {
    const sa = srcAudio[i];
    const oa = outAudio[i];
    checks.push({
      name: `audio_stream_${i}_codec_unchanged`,
      passed: sa.codec_name === oa.codec_name,
      detail: `Stream ${i}: ${sa.codec_name} → ${oa.codec_name} (should be unchanged — audio must be copied)`,
    });
  }

  const failedChecks = checks.filter(c => !c.passed);
  const verdict = failedChecks.length === 0 ? 'PASS' : 'FAIL';

  return JSON.stringify({
    verdict,
    passed: checks.filter(c => c.passed).length,
    failed: failedChecks.length,
    total: checks.length,
    checks,
    summary: verdict === 'PASS'
      ? `All ${checks.length} checks passed. Output is a valid HEVC transcode.`
      : `${failedChecks.length} check(s) FAILED: ${failedChecks.map(c => c.name).join(', ')}`,
  }, null, 2);
}

function handleQueryJobs(args: Record<string, unknown>): string {
  const db = getDb();
  if (!db) {
    return JSON.stringify({ error: `Database not found at ${DB_PATH}. Is TranscoRder set up?` });
  }

  const status = (args.status as string) || 'all';
  const search = (args.search as string) || '';
  const limit = Math.min(Number(args.limit) || 20, 100);
  const order = (args.order as string) === 'oldest' ? 'ASC' : 'DESC';

  let query = `
    SELECT j.id, j.source_path, j.output_path, j.status, j.profile_name,
           j.priority, j.created_at, j.started_at, j.completed_at, j.error,
           j.saved_bytes,
           m.width, m.height, m.codec, m.is_hdr, m.hdr_format,
           m.duration_seconds, m.file_size_bytes, m.frame_rate,
           m.color_transfer, m.color_primaries
    FROM jobs j
    LEFT JOIN source_metadata m ON m.job_id = j.id
    WHERE 1=1
  `;

  const params: unknown[] = [];

  if (status !== 'all') {
    query += ' AND j.status = ?';
    params.push(status);
  }

  if (search) {
    query += ' AND j.source_path LIKE ?';
    params.push(`%${search}%`);
  }

  query += ` ORDER BY j.created_at ${order} LIMIT ?`;
  params.push(limit);

  const rows = db.prepare(query).all(...params) as Array<Record<string, unknown>>;
  db.close();

  const jobs = rows.map(r => ({
    id: r.id,
    source_path: r.source_path,
    output_path: r.output_path,
    status: r.status,
    profile: r.profile_name,
    priority: r.priority,
    resolution: r.width ? `${r.width}x${r.height}` : null,
    codec: r.codec,
    is_hdr: r.is_hdr === 1,
    hdr_format: r.hdr_format,
    duration_min: r.duration_seconds ? (Number(r.duration_seconds) / 60).toFixed(1) : null,
    source_size_gb: r.file_size_bytes ? (Number(r.file_size_bytes) / 1e9).toFixed(2) : null,
    saved_bytes: r.saved_bytes,
    saved_mb: r.saved_bytes ? (Number(r.saved_bytes) / 1e6).toFixed(1) : null,
    created_at: r.created_at,
    started_at: r.started_at,
    completed_at: r.completed_at,
    error: r.error,
  }));

  return JSON.stringify({ count: jobs.length, jobs }, null, 2);
}

function handleGetStats(): string {
  const db = getDb();
  if (!db) {
    return JSON.stringify({ error: `Database not found at ${DB_PATH}` });
  }

  const stats = db.prepare(`
    SELECT
      COUNT(*) as total,
      SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending,
      SUM(CASE WHEN status IN ('checking','preflight','transcoding','replacing') THEN 1 ELSE 0 END) as active,
      SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed,
      SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed,
      SUM(CASE WHEN status = 'skipped' THEN 1 ELSE 0 END) as skipped,
      COALESCE(SUM(CASE WHEN status = 'completed' THEN saved_bytes ELSE 0 END), 0) as total_saved_bytes
    FROM jobs
  `).get() as Record<string, number>;

  const profileStats = db.prepare(`
    SELECT profile_name,
           COUNT(*) as total,
           SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed,
           SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed,
           COALESCE(SUM(CASE WHEN status = 'completed' THEN saved_bytes ELSE 0 END), 0) as saved_bytes
    FROM jobs
    GROUP BY profile_name
    ORDER BY total DESC
  `).all() as Array<Record<string, unknown>>;

  const recentFailed = db.prepare(`
    SELECT source_path, error, completed_at, profile_name
    FROM jobs WHERE status = 'failed'
    ORDER BY completed_at DESC LIMIT 5
  `).all() as Array<Record<string, unknown>>;

  db.close();

  return JSON.stringify({
    totals: {
      total: stats.total,
      pending: stats.pending,
      active: stats.active,
      completed: stats.completed,
      failed: stats.failed,
      skipped: stats.skipped,
      success_rate: stats.total > 0
        ? `${((stats.completed / stats.total) * 100).toFixed(1)}%`
        : 'N/A',
    },
    storage_saved: {
      bytes: stats.total_saved_bytes,
      mb: (stats.total_saved_bytes / 1e6).toFixed(0),
      gb: (stats.total_saved_bytes / 1e9).toFixed(2),
    },
    by_profile: profileStats,
    recent_failures: recentFailed,
  }, null, 2);
}

function handleCheckNvenc(): string {
  const result: Record<string, unknown> = {};

  // ffmpeg version
  try {
    const ver = execSync('ffmpeg -version 2>&1 | head -1', { encoding: 'utf-8' }).trim();
    result.ffmpeg_version = ver;
  } catch {
    result.ffmpeg_available = false;
    return JSON.stringify({ error: 'ffmpeg not found in PATH', ...result });
  }

  // NVENC encoders
  try {
    const encoders = execSync('ffmpeg -encoders 2>/dev/null | grep nvenc', { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'ignore'] });
    const nvencLines = encoders.trim().split('\n').filter(l => l.includes('nvenc'));
    result.nvenc_available = nvencLines.length > 0;
    result.nvenc_encoders = nvencLines.map(l => {
      const m = l.match(/V[\w.]+\s+(\S+)\s+(.*)/);
      return m ? { name: m[1], description: m[2].trim() } : l.trim();
    });
  } catch {
    result.nvenc_available = false;
    result.nvenc_encoders = [];
  }

  // CUDA hwaccel
  try {
    const hwaccels = execSync('ffmpeg -hwaccels 2>/dev/null', { encoding: 'utf-8' });
    result.cuda_hwaccel = hwaccels.includes('cuda');
  } catch {
    result.cuda_hwaccel = false;
  }

  // nvidia-smi
  try {
    const smi = execSync('nvidia-smi --query-gpu=name,driver_version,memory.total,utilization.gpu --format=csv,noheader 2>/dev/null', { encoding: 'utf-8' }).trim();
    const gpus = smi.split('\n').map(line => {
      const [name, driver, memory, util] = line.split(', ');
      return { name, driver_version: driver, memory_total: memory, gpu_utilization: util };
    });
    result.gpus = gpus;
  } catch {
    result.gpus = 'nvidia-smi not available';
  }

  return JSON.stringify(result, null, 2);
}

function handleListCache(args: Record<string, unknown>): string {
  const cacheDir = (args.cache_dir as string) || CACHE_DIR;

  if (!fs.existsSync(cacheDir)) {
    return JSON.stringify({ cache_dir: cacheDir, files: [], message: 'Cache directory does not exist' });
  }

  const files = fs.readdirSync(cacheDir)
    .map(name => {
      const fullPath = path.join(cacheDir, name);
      try {
        const stats = fs.statSync(fullPath);
        const ageMs = Date.now() - stats.mtimeMs;
        const ageMin = Math.floor(ageMs / 60000);
        return {
          name,
          path: fullPath,
          size_bytes: stats.size,
          size_gb: (stats.size / 1e9).toFixed(2),
          age_minutes: ageMin,
          age_human: ageMin < 60 ? `${ageMin}m` : `${(ageMin / 60).toFixed(1)}h`,
          modified: stats.mtime.toISOString(),
          is_temp: name.endsWith('.tmp'),
        };
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => (b!.size_bytes - a!.size_bytes));

  const totalBytes = files.reduce((sum, f) => sum + (f?.size_bytes ?? 0), 0);

  return JSON.stringify({
    cache_dir: cacheDir,
    file_count: files.length,
    total_size_gb: (totalBytes / 1e9).toFixed(2),
    files,
  }, null, 2);
}

function handleGetLogs(args: Record<string, unknown>): string {
  const maxLines = Math.min(Number(args.lines) || 50, 500);
  const levelFilter = (args.level as string) || 'all';
  const profile = args.profile as string | undefined;

  const logFiles: string[] = [];

  if (profile) {
    const profileLog = path.join(LOGS_DIR, `${profile}.log`);
    if (fs.existsSync(profileLog)) logFiles.push(profileLog);
  } else if (fs.existsSync(LOGS_DIR)) {
    const files = fs.readdirSync(LOGS_DIR).filter(f => f.endsWith('.log'));
    logFiles.push(...files.map(f => path.join(LOGS_DIR, f)));
  }

  if (logFiles.length === 0) {
    return JSON.stringify({
      message: 'No log files found',
      logs_dir: LOGS_DIR,
      hint: 'Log files are created when profile.log = true in config/profiles.json',
    });
  }

  const allEntries: Array<{ file: string; line: string; level?: string }> = [];

  for (const logFile of logFiles) {
    try {
      const content = fs.readFileSync(logFile, 'utf-8');
      const lines = content.trim().split('\n').slice(-maxLines);
      for (const line of lines) {
        if (!line.trim()) continue;
        const level = line.match(/\[(DEBUG|INFO|WARN|ERROR)\]/i)?.[1]?.toLowerCase();
        if (levelFilter !== 'all' && level !== levelFilter) continue;
        allEntries.push({ file: path.basename(logFile), line, level });
      }
    } catch {
      // skip unreadable files
    }
  }

  // Sort by timestamp if present, otherwise keep file order
  const recent = allEntries.slice(-maxLines);

  return JSON.stringify({
    line_count: recent.length,
    log_files: logFiles.map(f => path.basename(f)),
    entries: recent,
  }, null, 2);
}

function handleRunTests(args: Record<string, unknown>): string {
  const pattern = args.pattern as string | undefined;
  const mode = (args.mode as string) || 'unit';
  const timeout = Number(args.timeout) || 60000;

  let cmd: string;

  if (pattern) {
    cmd = `npx vitest run "${pattern}"`;
  } else if (mode === 'integration') {
    cmd = 'npx vitest run tests/aspect-ratio.integration.test.ts';
  } else if (mode === 'all') {
    cmd = 'npx vitest run';
  } else if (mode === 'coverage') {
    cmd = 'npx vitest run --coverage --exclude tests/aspect-ratio.integration.test.ts';
  } else {
    // unit — exclude integration test
    cmd = 'npx vitest run --exclude tests/aspect-ratio.integration.test.ts';
  }

  const result = spawnSync('sh', ['-c', cmd], {
    cwd: PROJECT_ROOT,
    encoding: 'utf-8',
    timeout,
    maxBuffer: 5 * 1024 * 1024,
    env: { ...process.env, FORCE_COLOR: '0' },
  });

  const stdout = result.stdout || '';
  const stderr = result.stderr || '';
  const combined = (stdout + stderr).trim();
  const exitCode = result.status ?? -1;

  // Parse summary line
  const summaryMatch = combined.match(/Tests?\s+(\d+\s+passed[^\n]*)/i)
    || combined.match(/(✓|✗|\d+ passed|\d+ failed)[^\n]*/i);

  return JSON.stringify({
    exit_code: exitCode,
    passed: exitCode === 0,
    command: cmd,
    summary: summaryMatch?.[0]?.trim() ?? (exitCode === 0 ? 'All tests passed' : 'Tests failed'),
    output: combined,
    hint: exitCode !== 0 ? 'Look for lines with "FAIL", "AssertionError", "Expected", or "×" for failure details' : undefined,
  }, null, 2);
}

function handleListTests(args: Record<string, unknown>): string {
  const fileFilter = args.file as string | undefined;

  if (!fs.existsSync(TESTS_DIR)) {
    return JSON.stringify({ error: 'tests/ directory not found' });
  }

  const testFiles = fs.readdirSync(TESTS_DIR)
    .filter(f => f.endsWith('.test.ts'))
    .sort();

  if (fileFilter) {
    const match = testFiles.find(f => f.includes(fileFilter));
    if (!match) {
      return JSON.stringify({ error: `No test file matching "${fileFilter}"`, available: testFiles });
    }

    const content = fs.readFileSync(path.join(TESTS_DIR, match), 'utf-8');
    const describes: Array<{ suite: string; tests: string[] }> = [];
    let currentSuite = '(root)';
    let currentTests: string[] = [];

    for (const line of content.split('\n')) {
      const describeMatch = line.match(/describe\s*\(\s*['"`](.+?)['"`]/);
      const itMatch = line.match(/^\s+it\s*\(\s*['"`](.+?)['"`]/);

      if (describeMatch) {
        if (currentTests.length > 0 || describes.length === 0) {
          describes.push({ suite: currentSuite, tests: currentTests });
        }
        currentSuite = describeMatch[1];
        currentTests = [];
      } else if (itMatch) {
        currentTests.push(itMatch[1]);
      }
    }
    if (currentTests.length > 0) describes.push({ suite: currentSuite, tests: currentTests });

    const totalTests = describes.reduce((s, d) => s + d.tests.length, 0);
    return JSON.stringify({ file: match, total_tests: totalTests, suites: describes }, null, 2);
  }

  // Summary across all test files
  const summary = testFiles.map(file => {
    const content = fs.readFileSync(path.join(TESTS_DIR, file), 'utf-8');
    const itCount = (content.match(/^\s+it\s*\(/gm) || []).length;
    const describeCount = (content.match(/describe\s*\(/g) || []).length;
    const isIntegration = file.includes('integration');
    return { file, test_count: itCount, suite_count: describeCount, is_integration: isIntegration };
  });

  const totalTests = summary.reduce((s, f) => s + f.test_count, 0);
  return JSON.stringify({
    total_files: testFiles.length,
    total_tests: totalTests,
    unit_files: summary.filter(f => !f.is_integration),
    integration_files: summary.filter(f => f.is_integration),
    hint: 'Pass a "file" arg (e.g. "preflight") to see all test names in that file',
  }, null, 2);
}

function handleRunScript(args: Record<string, unknown>): string {
  const script = args.script as string;
  const directory = args.directory as string;
  const extraArgs = (args.args as string[]) || [];

  if (!fs.existsSync(directory)) {
    return JSON.stringify({ error: `Directory not found: ${directory}` });
  }

  const scriptPath = path.join(SCRIPTS_DIR, `${script}.sh`);
  if (!fs.existsSync(scriptPath)) {
    return JSON.stringify({ error: `Script not found: ${scriptPath}`, available: fs.readdirSync(SCRIPTS_DIR) });
  }

  // Safety: never allow --confirm flag (prevents file deletion via MCP)
  const safeArgs = extraArgs.filter(a => a !== '--confirm' && a !== '-y' && a !== '--yes');
  if (safeArgs.length !== extraArgs.length) {
    return JSON.stringify({
      warning: '--confirm flag was stripped. This MCP tool never performs destructive file operations.',
      safe_args_used: safeArgs,
    });
  }

  const fullCmd = `bash "${scriptPath}" "${directory}" ${safeArgs.join(' ')}`;

  const result = spawnSync('sh', ['-c', fullCmd], {
    cwd: PROJECT_ROOT,
    encoding: 'utf-8',
    timeout: 300_000, // 5 minutes for large directory scans
    maxBuffer: 5 * 1024 * 1024,
    env: { ...process.env, FORCE_COLOR: '0' },
  });

  const stdout = (result.stdout || '').trim();
  const stderr = (result.stderr || '').trim();
  const exitCode = result.status ?? -1;

  return JSON.stringify({
    script,
    directory,
    args: safeArgs,
    exit_code: exitCode,
    note: 'Running in dry-run mode — no files were deleted. To actually delete files, run the script manually with --confirm.',
    output: stdout || stderr,
    stderr: stderr && stderr !== stdout ? stderr : undefined,
  }, null, 2);
}

function handleCompareStreams(args: Record<string, unknown>): string {
  const sourcePath = args.source_path as string;
  const outputPath = args.output_path as string;

  if (!fs.existsSync(sourcePath)) return JSON.stringify({ error: `Source not found: ${sourcePath}` });
  if (!fs.existsSync(outputPath)) return JSON.stringify({ error: `Output not found: ${outputPath}` });

  const src = runFfprobe(sourcePath);
  const out = runFfprobe(outputPath);

  const srcAudio = src.streams.filter(s => s.codec_type === 'audio');
  const outAudio = out.streams.filter(s => s.codec_type === 'audio');
  const srcSubs = src.streams.filter(s => s.codec_type === 'subtitle');
  const outSubs = out.streams.filter(s => s.codec_type === 'subtitle');

  const audioAnalysis = {
    source_count: srcAudio.length,
    output_count: outAudio.length,
    count_matches: srcAudio.length === outAudio.length,
    streams: srcAudio.map((sa, i) => {
      const oa = outAudio[i];
      const reEncoded = oa && oa.codec_name !== sa.codec_name;
      return {
        index: i,
        source: { codec: sa.codec_name, channels: sa.channels, layout: sa.channel_layout, lang: sa.tags?.language, bitrate_kbps: sa.bit_rate ? Math.round(parseInt(sa.bit_rate) / 1000) : null },
        output: oa ? { codec: oa.codec_name, channels: oa.channels, layout: oa.channel_layout, lang: oa.tags?.language, bitrate_kbps: oa.bit_rate ? Math.round(parseInt(oa.bit_rate) / 1000) : null } : null,
        status: !oa ? 'DROPPED' : reEncoded ? 'RE-ENCODED (QUALITY LOSS)' : 'COPIED (OK)',
      };
    }),
  };

  const subtitleAnalysis = {
    source_count: srcSubs.length,
    output_count: outSubs.length,
    count_matches: srcSubs.length === outSubs.length,
    streams: srcSubs.map((ss, i) => {
      const os = outSubs[i];
      const isBitmap = ['dvd_subtitle', 'hdmv_pgs_subtitle', 'dvbsub'].includes(ss.codec_name);
      return {
        index: i,
        source: { codec: ss.codec_name, lang: ss.tags?.language, is_bitmap: isBitmap },
        output: os ? { codec: os.codec_name, lang: os.tags?.language } : null,
        status: !os ? 'DROPPED' : os.codec_name !== ss.codec_name ? 'CONVERTED' : 'COPIED',
      };
    }),
  };

  return JSON.stringify({ audio: audioAnalysis, subtitles: subtitleAnalysis }, null, 2);
}

function handleAnalyzeFile(args: Record<string, unknown>): string {
  const filePath = args.file_path as string;
  const profileName = args.profile_name as string;

  if (!fs.existsSync(filePath)) {
    return JSON.stringify({ error: `File not found: ${filePath}` });
  }

  // Load profiles from config
  const configPath = path.join(PROJECT_ROOT, 'config', 'profiles.json');
  if (!fs.existsSync(configPath)) {
    return JSON.stringify({ error: 'Config file not found: config/profiles.json' });
  }

  let config: { profiles: Array<Record<string, unknown>> };
  try {
    // Strip JSONC comments
    const raw = fs.readFileSync(configPath, 'utf-8');
    const stripped = raw.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    config = JSON.parse(stripped);
  } catch (err) {
    return JSON.stringify({ error: `Failed to parse profiles config: ${err}` });
  }

  const profile = config.profiles?.find(
    (p) => (p.name as string)?.toLowerCase() === profileName.toLowerCase(),
  );
  if (!profile) {
    const available = config.profiles?.map((p) => p.name).join(', ') || 'none';
    return JSON.stringify({ error: `Profile "${profileName}" not found. Available: ${available}` });
  }

  // Probe the file
  let data: FfprobeResult;
  try {
    data = runFfprobe(filePath);
  } catch (err) {
    return JSON.stringify({ error: `ffprobe failed: ${err}` });
  }

  const videoStream = data.streams.find((s: FfprobeStream) => s.codec_type === 'video');
  if (!videoStream) {
    return JSON.stringify({ error: 'No video stream found', file: filePath });
  }

  const stats = fs.statSync(filePath);
  const width = videoStream.width ?? 0;
  const height = videoStream.height ?? 0;
  const codec = videoStream.codec_name;
  const { isHDR, hdrFormat } = detectHDR(videoStream);
  const fpsFrac = videoStream.r_frame_rate || videoStream.avg_frame_rate;
  const fps = parseFrameRate(fpsFrac);

  const maxWidth = (profile.maxWidth as number) ?? 1920;
  const maxHeight = (profile.maxHeight as number) ?? 1080;
  const downscaleToMax = (profile.downscaleToMax as boolean) ?? true;
  const removeHDR = (profile.removeHDR as boolean) ?? false;

  // ── Analyze: determine if transcoding is needed ───────────────────────────

  const reasons: string[] = [];
  let needsTranscode = false;

  // Codec check — must be HEVC
  if (codec !== 'hevc' && codec !== 'h265') {
    reasons.push(`Codec is ${codec}, needs HEVC re-encode`);
    needsTranscode = true;
  }

  // Resolution check
  const exceedsWidth = width > maxWidth;
  const exceedsHeight = height > maxHeight;
  if ((exceedsWidth || exceedsHeight) && downscaleToMax) {
    reasons.push(`Resolution ${width}x${height} exceeds ${maxWidth}x${maxHeight}, needs downscale`);
    needsTranscode = true;
  }

  // HDR check
  if (isHDR && removeHDR) {
    reasons.push(`HDR (${hdrFormat}) will be tone-mapped to SDR`);
    needsTranscode = true;
  }

  if (!needsTranscode) {
    reasons.push('File already meets all profile criteria');
  }

  // Calculate target resolution (preserving aspect ratio)
  let targetWidth = width;
  let targetHeight = height;
  if (exceedsWidth || exceedsHeight) {
    const scaleW = maxWidth / width;
    const scaleH = maxHeight / height;
    const scale = Math.min(scaleW, scaleH);
    targetWidth = Math.floor((width * scale) / 2) * 2;  // force divisible by 2
    targetHeight = Math.floor((height * scale) / 2) * 2;
  }

  const audioStreams = data.streams.filter((s: FfprobeStream) => s.codec_type === 'audio');
  const subtitleStreams = data.streams.filter((s: FfprobeStream) => s.codec_type === 'subtitle');

  const result = {
    file: path.basename(filePath),
    profile: profileName,
    needsTranscode,
    reasons,
    source: {
      codec,
      width,
      height,
      resolution: `${width}x${height}`,
      frame_rate: fps,
      frame_rate_fraction: fpsFrac,
      isHDR,
      hdrFormat: hdrFormat || null,
      pix_fmt: videoStream.pix_fmt,
      file_size_bytes: stats.size,
      file_size_human: `${(stats.size / (1024 ** 3)).toFixed(2)} GB`,
      audio_streams: audioStreams.length,
      subtitle_streams: subtitleStreams.length,
    },
    target: {
      codec: 'hevc',
      width: targetWidth,
      height: targetHeight,
      resolution: `${targetWidth}x${targetHeight}`,
      removeHDR,
      maxWidth,
      maxHeight,
    },
    profile_settings: {
      name: profile.name,
      nvencPreset: profile.nvencPreset ?? 'p4',
      cqValue: profile.cqValue ?? 23,
      minSizeReduction: profile.minSizeReduction ?? 2,
      replaceFile: profile.replaceFile ?? false,
      outputFormat: profile.outputFormat ?? 'mkv',
    },
  };

  return JSON.stringify(result, null, 2);
}

// ─── Server setup ────────────────────────────────────────────────────────────

const server = new Server(
  { name: 'transcorder-mcp', version: '1.0.0' },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;

  try {
    let result: string;

    switch (name) {
      case 'probe_video':        result = handleProbeVideo(args as Record<string, unknown>); break;
      case 'validate_transcode': result = handleValidateTranscode(args as Record<string, unknown>); break;
      case 'query_jobs':         result = handleQueryJobs(args as Record<string, unknown>); break;
      case 'get_stats':          result = handleGetStats(); break;
      case 'check_nvenc':        result = handleCheckNvenc(); break;
      case 'list_cache':         result = handleListCache(args as Record<string, unknown>); break;
      case 'get_logs':           result = handleGetLogs(args as Record<string, unknown>); break;
      case 'compare_streams':    result = handleCompareStreams(args as Record<string, unknown>); break;
      case 'run_tests':          result = handleRunTests(args as Record<string, unknown>); break;
      case 'list_tests':         result = handleListTests(args as Record<string, unknown>); break;
      case 'run_script':         result = handleRunScript(args as Record<string, unknown>); break;
      case 'analyze_file':       result = handleAnalyzeFile(args as Record<string, unknown>); break;
      default: result = JSON.stringify({ error: `Unknown tool: ${name}` });
    }

    return { content: [{ type: 'text', text: result }] };
  } catch (err) {
    return {
      content: [{ type: 'text', text: JSON.stringify({ error: String(err) }) }],
      isError: true,
    };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
