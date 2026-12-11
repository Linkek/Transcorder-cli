/**
 * Tests for src/lib/watcher.ts
 *
 * Covers: scanFolder, startWatching, stopWatching, and the 15-second stability delay.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ── Mocks ──────────────────────────────────────────────────────────────────────

vi.mock('../src/lib/logger.js', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
  },
}));

// Mock chokidar
const mockWatcherOn = vi.fn();
const mockWatcherClose = vi.fn(() => Promise.resolve());

vi.mock('chokidar', () => ({
  default: {
    watch: vi.fn(() => ({
      on: mockWatcherOn,
      close: mockWatcherClose,
    })),
  },
}));

// Mock fs
const mockExistsSync = vi.fn();
const mockMkdirSync = vi.fn();
const mockReaddirSync = vi.fn();
const mockStatSync = vi.fn();

vi.mock('node:fs', () => ({
  default: {
    existsSync: (...args: unknown[]) => mockExistsSync(...args),
    mkdirSync: (...args: unknown[]) => mockMkdirSync(...args),
    readdirSync: (...args: unknown[]) => mockReaddirSync(...args),
    statSync: (...args: unknown[]) => mockStatSync(...args),
  },
}));

import chokidar from 'chokidar';
import type { Profile } from '../src/types/index.js';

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

function makeDirent(name: string, isFile: boolean, isDir = !isFile) {
  return {
    name,
    isFile: () => isFile,
    isDirectory: () => isDir,
  };
}

describe('watcher', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    // Reset the on handler to chain properly
    mockWatcherOn.mockImplementation(function (this: unknown) { return this; });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // We dynamically import to get fresh module state per test group
  async function importWatcher() {
    // resetModules ensures fresh module-level state (fileSizeMap etc.)
    vi.resetModules();
    // Re-apply mocks after reset
    vi.doMock('../src/lib/logger.js', () => ({
      logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), success: vi.fn() },
    }));
    vi.doMock('chokidar', () => ({
      default: {
        watch: vi.fn(() => ({
          on: mockWatcherOn.mockImplementation(function (this: unknown) { return this; }),
          close: mockWatcherClose,
        })),
      },
    }));
    vi.doMock('node:fs', () => ({
      default: {
        existsSync: (...args: unknown[]) => mockExistsSync(...args),
        mkdirSync: (...args: unknown[]) => mockMkdirSync(...args),
        readdirSync: (...args: unknown[]) => mockReaddirSync(...args),
        statSync: (...args: unknown[]) => mockStatSync(...args),
      },
    }));
    return import('../src/lib/watcher.js');
  }

  describe('scanFolder', () => {
    it('finds video files by extension', async () => {
      const { scanFolder } = await importWatcher();
      mockExistsSync.mockReturnValue(true);
      mockReaddirSync.mockReturnValue([
        makeDirent('movie.mkv', true),
        makeDirent('show.mp4', true),
        makeDirent('readme.txt', true),
        makeDirent('image.jpg', true),
      ]);

      const files = scanFolder('/media');
      expect(files).toHaveLength(2);
      expect(files).toContain('/media/movie.mkv');
      expect(files).toContain('/media/show.mp4');
    });

    it('walks subdirectories when recursive', async () => {
      const { scanFolder } = await importWatcher();
      mockExistsSync.mockReturnValue(true);
      mockReaddirSync
        .mockReturnValueOnce([
          makeDirent('subdir', false, true),
          makeDirent('root.mkv', true),
        ])
        .mockReturnValueOnce([
          makeDirent('nested.mp4', true),
        ]);

      const files = scanFolder('/media', true);
      expect(files).toHaveLength(2);
      expect(files).toContain('/media/root.mkv');
      expect(files).toContain('/media/subdir/nested.mp4');
    });

    it('does not recurse when recursive is false', async () => {
      const { scanFolder } = await importWatcher();
      mockExistsSync.mockReturnValue(true);
      mockReaddirSync.mockReturnValue([
        makeDirent('subdir', false, true),
        makeDirent('root.mkv', true),
      ]);

      const files = scanFolder('/media', false);
      expect(files).toHaveLength(1);
      expect(files).toContain('/media/root.mkv');
    });

    it('returns empty array for non-existent folder', async () => {
      const { scanFolder } = await importWatcher();
      mockExistsSync.mockReturnValue(false);

      const files = scanFolder('/nonexistent');
      expect(files).toEqual([]);
    });

    it('handles all video extensions', async () => {
      const { scanFolder } = await importWatcher();
      mockExistsSync.mockReturnValue(true);
      const videoFiles = [
        '.mkv', '.mp4', '.avi', '.mov', '.wmv', '.webm', '.m4v', '.ts', '.flv', '.mpg', '.mpeg',
      ].map((ext, i) => makeDirent(`file${i}${ext}`, true));
      mockReaddirSync.mockReturnValue(videoFiles);

      const files = scanFolder('/media');
      expect(files).toHaveLength(11);
    });
  });

  describe('startWatching', () => {
    it('creates chokidar watcher per source folder', async () => {
      const { startWatching } = await importWatcher();
      const chokidarMod = await import('chokidar');
      mockExistsSync.mockReturnValue(true);

      const profile = makeProfile({ sourceFolders: ['/media/a', '/media/b'] });
      const watchers = startWatching([profile], { onFileReady: vi.fn() });

      expect(watchers).toHaveLength(2);
      expect(chokidarMod.default.watch).toHaveBeenCalledTimes(2);
    });

    it('creates missing folders before watching', async () => {
      const { startWatching } = await importWatcher();
      mockExistsSync.mockReturnValue(false);

      startWatching([makeProfile()], { onFileReady: vi.fn() });

      expect(mockMkdirSync).toHaveBeenCalledWith('/media/test', { recursive: true });
    });

    it('sets depth 0 for non-recursive profiles', async () => {
      const { startWatching } = await importWatcher();
      const chokidarMod = await import('chokidar');
      mockExistsSync.mockReturnValue(true);

      startWatching([makeProfile({ recursive: false })], { onFileReady: vi.fn() });

      expect(chokidarMod.default.watch).toHaveBeenCalledWith(
        '/media/test',
        expect.objectContaining({ depth: 0 }),
      );
    });

    it('sets unlimited depth for recursive profiles', async () => {
      const { startWatching } = await importWatcher();
      const chokidarMod = await import('chokidar');
      mockExistsSync.mockReturnValue(true);

      startWatching([makeProfile({ recursive: true })], { onFileReady: vi.fn() });

      expect(chokidarMod.default.watch).toHaveBeenCalledWith(
        '/media/test',
        expect.objectContaining({ depth: undefined }),
      );
    });

    it('registers add, change, and error event handlers', async () => {
      const { startWatching } = await importWatcher();
      mockExistsSync.mockReturnValue(true);

      startWatching([makeProfile()], { onFileReady: vi.fn() });

      const events = mockWatcherOn.mock.calls.map((c: unknown[]) => c[0]);
      expect(events).toContain('add');
      expect(events).toContain('change');
      expect(events).toContain('error');
    });
  });

  describe('stability delay', () => {
    it('calls onFileReady after 15s if file size is stable', async () => {
      const { startWatching } = await importWatcher();
      mockExistsSync.mockReturnValue(true);
      mockStatSync.mockReturnValue({ size: 1_000_000 });

      const onFileReady = vi.fn();
      startWatching([makeProfile()], { onFileReady });

      // Get the 'add' handler
      const addCall = mockWatcherOn.mock.calls.find((c: unknown[]) => c[0] === 'add');
      const addHandler = addCall![1] as (path: string) => void;

      // Simulate a video file being added
      addHandler('/media/test/movie.mkv');

      // Not called yet
      expect(onFileReady).not.toHaveBeenCalled();

      // Advance 15 seconds
      vi.advanceTimersByTime(15_000);

      expect(onFileReady).toHaveBeenCalledWith('/media/test/movie.mkv', expect.objectContaining({ name: 'test' }));
    });

    it('does not call onFileReady for non-video files', async () => {
      const { startWatching } = await importWatcher();
      mockExistsSync.mockReturnValue(true);

      const onFileReady = vi.fn();
      startWatching([makeProfile()], { onFileReady });

      const addCall = mockWatcherOn.mock.calls.find((c: unknown[]) => c[0] === 'add');
      const addHandler = addCall![1] as (path: string) => void;

      // Non-video file
      addHandler('/media/test/readme.txt');

      vi.advanceTimersByTime(15_000);
      expect(onFileReady).not.toHaveBeenCalled();
    });

    it('resets timer if file size changes', async () => {
      const { startWatching } = await importWatcher();
      mockExistsSync.mockReturnValue(true);

      // First check: 500KB, second check (after 15s): 1MB (still growing), third: 1MB (stable)
      mockStatSync
        .mockReturnValueOnce({ size: 500_000 })   // initial check on add
        .mockReturnValueOnce({ size: 1_000_000 })  // check after 15s — different, so restarts
        .mockReturnValueOnce({ size: 1_000_000 })  // initial check on restart
        .mockReturnValueOnce({ size: 1_000_000 }); // check after second 15s — same, stable

      const onFileReady = vi.fn();
      startWatching([makeProfile()], { onFileReady });

      const addCall = mockWatcherOn.mock.calls.find((c: unknown[]) => c[0] === 'add');
      const addHandler = addCall![1] as (path: string) => void;

      addHandler('/media/test/movie.mkv');

      // First 15s — size changed, should NOT fire
      vi.advanceTimersByTime(15_000);
      expect(onFileReady).not.toHaveBeenCalled();

      // Second 15s — size stable, should fire
      vi.advanceTimersByTime(15_000);
      expect(onFileReady).toHaveBeenCalledTimes(1);
    });

    it('handles file deleted during stability check', async () => {
      const { startWatching } = await importWatcher();
      mockExistsSync.mockReturnValue(true);
      mockStatSync
        .mockReturnValueOnce({ size: 1_000_000 })  // initial check
        .mockImplementationOnce(() => { throw new Error('ENOENT'); }); // deleted before timer

      const onFileReady = vi.fn();
      startWatching([makeProfile()], { onFileReady });

      const addCall = mockWatcherOn.mock.calls.find((c: unknown[]) => c[0] === 'add');
      (addCall![1] as (path: string) => void)('/media/test/movie.mkv');

      vi.advanceTimersByTime(15_000);
      expect(onFileReady).not.toHaveBeenCalled();
    });

    it('handles file deleted on initial stat', async () => {
      const { startWatching } = await importWatcher();
      mockExistsSync.mockReturnValue(true);
      mockStatSync.mockImplementation(() => { throw new Error('ENOENT'); });

      const onFileReady = vi.fn();
      startWatching([makeProfile()], { onFileReady });

      const addCall = mockWatcherOn.mock.calls.find((c: unknown[]) => c[0] === 'add');
      (addCall![1] as (path: string) => void)('/media/test/movie.mkv');

      vi.advanceTimersByTime(15_000);
      expect(onFileReady).not.toHaveBeenCalled();
    });
  });

  describe('stopWatching', () => {
    it('closes all watchers', async () => {
      const { startWatching, stopWatching } = await importWatcher();
      mockExistsSync.mockReturnValue(true);

      const watchers = startWatching([makeProfile()], { onFileReady: vi.fn() });
      await stopWatching(watchers);

      expect(mockWatcherClose).toHaveBeenCalledTimes(1);
    });

    it('clears pending stability timers', async () => {
      const { startWatching, stopWatching } = await importWatcher();
      mockExistsSync.mockReturnValue(true);
      mockStatSync.mockReturnValue({ size: 1_000_000 });

      const onFileReady = vi.fn();
      const watchers = startWatching([makeProfile()], { onFileReady });

      // Trigger a file add to create a pending timer
      const addCall = mockWatcherOn.mock.calls.find((c: unknown[]) => c[0] === 'add');
      (addCall![1] as (path: string) => void)('/media/test/movie.mkv');

      // Stop before timer fires
      await stopWatching(watchers);

      // Advance past delay — should NOT fire since we stopped
      vi.advanceTimersByTime(15_000);
      expect(onFileReady).not.toHaveBeenCalled();
    });
  });
});
