/**
 * Tests for src/lib/queue.ts
 *
 * Covers: queueFile deduplication, pause/resume, resumePendingJobs,
 *         getQueueStatus, isQueuePaused.
 *
 * Note: queue.ts has module-level mutable state (pendingQueue, workerSlots,
 * paused) that persists across tests within the file. Tests are ordered
 * carefully and use the public API to manage state.
 */

import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import type { Profile, Job } from '../src/types/index.js';

// ── Mocks ──────────────────────────────────────────────────────────────────

vi.mock('../src/lib/db.js', () => ({
  addJob: vi.fn(() => 1),
  hasActiveJob: vi.fn(() => false),
  hasCompletedJob: vi.fn(() => false),
  getJobsByStatus: vi.fn(() => []),
  updateJobStatus: vi.fn(),
  addMetadata: vi.fn(),
  addOutputMetadata: vi.fn(),
}));

vi.mock('../src/lib/check.js', () => ({
  analyzeFile: vi.fn(),
}));

vi.mock('../src/lib/transcode.js', () => ({
  transcode: vi.fn(),
  replaceOriginal: vi.fn(),
}));

vi.mock('../src/lib/preflight.js', () => ({
  runPreflight: vi.fn(),
}));

vi.mock('../src/lib/ffmpeg.js', () => ({
  formatResolution: vi.fn(() => '1080p'),
  probeFile: vi.fn(),
}));

vi.mock('../src/lib/dashboard.js', () => ({
  getNumWorkers: vi.fn(() => 2),
  initDashboard: vi.fn(),
  setWorker: vi.fn(),
  updateWorkerProgress: vi.fn(),
  clearWorkerAndLog: vi.fn(),
  clearWorker: vi.fn(),
  dashLog: vi.fn(),
  setPendingCount: vi.fn(),
  updateDashboardStats: vi.fn(),
}));

vi.mock('../src/lib/display.js', () => ({
  showFileQueued: vi.fn(),
  showFileSkipped: vi.fn(),
}));

vi.mock('../src/lib/cache.js', () => ({
  removeCacheFile: vi.fn(),
}));

vi.mock('../src/lib/utils.js', () => ({
  moveFile: vi.fn(),
  formatFileSize: vi.fn(() => '500 MB'),
  formatDuration: vi.fn(() => '1:30'),
  buildOutputFileName: vi.fn(() => 'output.mkv'),
  calculateReductionPercent: vi.fn(() => 50),
  shouldSkipDueToSizeReduction: vi.fn(() => false),
}));

vi.mock('../src/lib/logger.js', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), success: vi.fn() },
}));

vi.mock('node:fs', () => ({
  default: {
    existsSync: vi.fn(() => true),
    statSync: vi.fn(() => ({ size: 500_000_000 })),
    mkdirSync: vi.fn(),
    unlinkSync: vi.fn(),
  },
}));

// Now import everything
import {
  queueFile, pauseQueue, resumeQueue, isQueuePaused,
  getQueueStatus, resumePendingJobs, reinitWorkerSlots,
} from '../src/lib/queue.js';
import { addJob, hasActiveJob, hasCompletedJob, getJobsByStatus, updateJobStatus } from '../src/lib/db.js';
import { analyzeFile } from '../src/lib/check.js';
import { showFileQueued } from '../src/lib/display.js';
import { setPendingCount, initDashboard, updateDashboardStats } from '../src/lib/dashboard.js';
import { logger } from '../src/lib/logger.js';
import fs from 'node:fs';

// ── Helpers ────────────────────────────────────────────────────────────────

function makeProfile(overrides: Partial<Profile> = {}): Profile {
  return {
    name: 'test',
    sourceFolders: ['/media/test'],
    recursive: true,
    replaceFile: true,
    outputFormat: 'mkv',
    cacheFolder: 'cache',
    maxWidth: 1920,
    maxHeight: 1080,
    downscaleToMax: true,
    renameFiles: true,
    removeHDR: false,
    nvencPreset: 'p4',
    cqValue: 23,
    log: false,
    priority: 10,
    minSizeReduction: 2,
    ...overrides,
  };
}

function makeJob(overrides: Partial<Job> = {}): Job {
  return {
    id: 1,
    sourcePath: '/media/test/video.mkv',
    outputPath: null,
    status: 'pending',
    profileName: 'test',
    priority: 10,
    createdAt: '2026-01-01T00:00:00Z',
    startedAt: null,
    completedAt: null,
    error: null,
    ...overrides,
  };
}

// Unique path counter to avoid "already active/completed" collisions
let pathCounter = 0;
function uniquePath(base = '/media/test/video') {
  return `${base}_${++pathCounter}_${Date.now()}.mkv`;
}

// ── Tests ──────────────────────────────────────────────────────────────────

// IMPORTANT: All tests start by pausing the queue so items don't get consumed.

describe('queueFile — deduplication', () => {
  beforeEach(() => {
    pauseQueue();
    vi.clearAllMocks();
  });

  it('calls addJob with correct arguments', () => {
    const p = uniquePath();
    queueFile(p, makeProfile());
    expect(addJob).toHaveBeenCalledWith(p, 'test', 10);
  });

  it('calls showFileQueued with filename and profile name', () => {
    queueFile(uniquePath(), makeProfile());
    expect(showFileQueued).toHaveBeenCalledWith(expect.any(String), 'test');
  });

  it('skips if hasActiveJob returns true', () => {
    (hasActiveJob as Mock).mockReturnValueOnce(true);
    queueFile(uniquePath(), makeProfile());
    expect(addJob).not.toHaveBeenCalled();
  });

  it('skips if hasCompletedJob returns true', () => {
    (hasCompletedJob as Mock).mockReturnValueOnce(true);
    queueFile(uniquePath(), makeProfile());
    expect(addJob).not.toHaveBeenCalled();
  });

  it('calls setPendingCount after adding to queue', () => {
    queueFile(uniquePath(), makeProfile());
    expect(setPendingCount).toHaveBeenCalled();
    // The count depends on how many items are already in the queue from prior tests,
    // but setPendingCount should definitely have been called
    expect(setPendingCount).toHaveBeenCalledWith(expect.any(Number));
  });
});

describe('pauseQueue and resumeQueue', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('pauseQueue sets paused state', () => {
    pauseQueue();
    expect(isQueuePaused()).toBe(true);
  });

  it('getQueueStatus shows paused: true after pause', () => {
    pauseQueue();
    expect(getQueueStatus().paused).toBe(true);
  });

  it('pauseQueue logs message', () => {
    pauseQueue();
    expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('paused'));
  });

  it('resumeQueue clears paused state', () => {
    pauseQueue();
    expect(isQueuePaused()).toBe(true);
    vi.clearAllMocks();
    resumeQueue();
    expect(isQueuePaused()).toBe(false);
  });

  it('getQueueStatus shows paused: false after resume', () => {
    pauseQueue();
    resumeQueue();
    expect(getQueueStatus().paused).toBe(false);
  });

  it('resumeQueue logs message', () => {
    pauseQueue();
    vi.clearAllMocks();
    resumeQueue();
    expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('resumed'));
  });
});

describe('resumePendingJobs', () => {
  beforeEach(() => {
    pauseQueue();
    vi.clearAllMocks();
  });

  it('logs count of pending jobs being resumed', () => {
    (getJobsByStatus as Mock).mockReturnValueOnce([
      makeJob({ id: 10, sourcePath: uniquePath(), profileName: 'test', priority: 10 }),
      makeJob({ id: 11, sourcePath: uniquePath(), profileName: 'test', priority: 5 }),
    ]);

    resumePendingJobs([makeProfile()]);

    expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('2 pending'));
  });

  it('skips jobs with missing profiles and marks them failed', () => {
    (getJobsByStatus as Mock).mockReturnValueOnce([
      makeJob({ id: 20, sourcePath: uniquePath(), profileName: 'nonexistent', priority: 10 }),
    ]);

    resumePendingJobs([makeProfile({ name: 'other-profile' })]);

    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('nonexistent'));
    expect(updateJobStatus).toHaveBeenCalledWith(20, 'failed', expect.objectContaining({
      error: expect.stringContaining('nonexistent'),
    }));
  });

  it('skips jobs where source file does not exist', () => {
    const p = uniquePath();
    (fs.existsSync as Mock).mockReturnValueOnce(false);
    (getJobsByStatus as Mock).mockReturnValueOnce([
      makeJob({ id: 30, sourcePath: p, profileName: 'test', priority: 10 }),
    ]);

    resumePendingJobs([makeProfile()]);

    expect(updateJobStatus).toHaveBeenCalledWith(30, 'failed', expect.objectContaining({
      error: expect.stringContaining('no longer exists'),
    }));
  });

  it('does nothing when no pending jobs', () => {
    (getJobsByStatus as Mock).mockReturnValueOnce([]);

    resumePendingJobs([makeProfile()]);

    expect(logger.info).not.toHaveBeenCalledWith(expect.stringContaining('Resuming'));
  });
});

describe('getQueueStatus', () => {
  it('returns object with active, pending, and paused fields', () => {
    const status = getQueueStatus();
    expect(status).toHaveProperty('active');
    expect(status).toHaveProperty('pending');
    expect(status).toHaveProperty('paused');
    expect(typeof status.active).toBe('number');
    expect(typeof status.pending).toBe('number');
    expect(typeof status.paused).toBe('boolean');
  });
});

describe('isQueuePaused', () => {
  it('returns true when paused', () => {
    pauseQueue();
    expect(isQueuePaused()).toBe(true);
  });

  it('returns false after resume', () => {
    pauseQueue();
    resumeQueue();
    expect(isQueuePaused()).toBe(false);
  });
});

describe('processNext — paused behavior', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('does not start processing when queue is paused', () => {
    pauseQueue();
    vi.clearAllMocks();

    (getJobsByStatus as Mock).mockReturnValue([
      makeJob({ id: 50, sourcePath: uniquePath() }),
    ]);

    queueFile(uniquePath(), makeProfile());

    // initDashboard is only called when processFile actually starts
    expect(initDashboard).not.toHaveBeenCalled();
  });
});

describe('processFile — via queueFile with workers available', () => {
  beforeEach(() => {
    // Ensure queue is running
    resumeQueue();
    vi.clearAllMocks();
  });

  it('processes file and marks as skipped when no transcode needed', async () => {
    const p = uniquePath();
    (getJobsByStatus as Mock).mockReturnValue([
      makeJob({ id: 100, sourcePath: p }),
    ]);
    (fs.existsSync as Mock).mockReturnValue(true);
    (analyzeFile as Mock).mockResolvedValue({
      needsTranscode: false,
      reasons: ['Already HEVC'],
      metadata: {
        filePath: p,
        fileName: 'video.mkv',
        fileSize: 1_000_000_000,
        container: 'mkv',
        duration: 5400,
        video: { index: 0, codec_name: 'hevc', width: 1920, height: 1080 },
        audioStreams: [{ index: 1, codec_name: 'ac3', channels: 6 }],
        subtitleStreams: [],
        isHDR: false,
      },
      targetWidth: 1920,
      targetHeight: 1080,
    });

    queueFile(p, makeProfile());

    await vi.waitFor(() => {
      expect(updateJobStatus).toHaveBeenCalledWith(100, 'skipped');
    }, { timeout: 2000 });
  });

  it('marks job as failed when source file disappears before processing', async () => {
    const p = uniquePath();
    (getJobsByStatus as Mock).mockReturnValue([
      makeJob({ id: 101, sourcePath: p }),
    ]);
    (fs.existsSync as Mock).mockReturnValue(false);

    queueFile(p, makeProfile());

    await vi.waitFor(() => {
      expect(updateJobStatus).toHaveBeenCalledWith(101, 'failed', expect.objectContaining({
        error: expect.stringContaining('no longer exists'),
      }));
    }, { timeout: 2000 });

    expect(updateDashboardStats).toHaveBeenCalledWith({ failed: 1 });
  });
});
