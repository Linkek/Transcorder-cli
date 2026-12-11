import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Dirent } from 'node:fs';
import type { Profile } from '../src/types/index.js';

vi.mock('node:fs', () => ({
  default: {
    existsSync: vi.fn(),
    readdirSync: vi.fn(),
    unlinkSync: vi.fn(),
  },
}));

vi.mock('../src/lib/logger.js', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import fs from 'node:fs';
import { logger } from '../src/lib/logger.js';
import { clearCacheFolder, clearAllCaches, removeCacheFile } from '../src/lib/cache.js';

const mockedFs = vi.mocked(fs);
const mockedLogger = vi.mocked(logger);

/** Helper to create a mock Dirent */
function makeDirent(name: string, isFile: boolean): Dirent {
  return {
    name,
    isFile: () => isFile,
    isDirectory: () => !isFile,
    isBlockDevice: () => false,
    isCharacterDevice: () => false,
    isFIFO: () => false,
    isSocket: () => false,
    isSymbolicLink: () => false,
    parentPath: '',
    path: '',
  } as Dirent;
}

/** Minimal profile factory */
function makeProfile(overrides: Partial<Profile> = {}): Profile {
  return {
    name: 'test',
    sourceFolders: ['/media'],
    recursive: true,
    replaceFile: true,
    outputFormat: 'mkv',
    cacheFolder: '/tmp/cache',
    maxWidth: 1920,
    maxHeight: 1080,
    downscaleToMax: true,
    renameFiles: false,
    removeHDR: false,
    nvencPreset: 'p4',
    cqValue: 23,
    log: false,
    priority: 5,
    minSizeReduction: 0,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('clearCacheFolder', () => {
  it('removes all files and returns correct count', () => {
    mockedFs.existsSync.mockReturnValue(true);
    mockedFs.readdirSync.mockReturnValue([
      makeDirent('video1.mkv', true),
      makeDirent('video2.mkv', true),
      makeDirent('video3.mkv', true),
    ] as unknown as ReturnType<typeof fs.readdirSync>);

    const count = clearCacheFolder('/tmp/cache');

    expect(count).toBe(3);
    expect(mockedFs.unlinkSync).toHaveBeenCalledTimes(3);
    expect(mockedFs.unlinkSync).toHaveBeenCalledWith('/tmp/cache/video1.mkv');
    expect(mockedFs.unlinkSync).toHaveBeenCalledWith('/tmp/cache/video2.mkv');
    expect(mockedFs.unlinkSync).toHaveBeenCalledWith('/tmp/cache/video3.mkv');
  });

  it('returns 0 for non-existent folder', () => {
    mockedFs.existsSync.mockReturnValue(false);

    const count = clearCacheFolder('/tmp/nonexistent');

    expect(count).toBe(0);
    expect(mockedFs.readdirSync).not.toHaveBeenCalled();
    expect(mockedFs.unlinkSync).not.toHaveBeenCalled();
  });

  it('only removes files, not directories', () => {
    mockedFs.existsSync.mockReturnValue(true);
    mockedFs.readdirSync.mockReturnValue([
      makeDirent('video.mkv', true),
      makeDirent('subfolder', false),
      makeDirent('another.mp4', true),
    ] as unknown as ReturnType<typeof fs.readdirSync>);

    const count = clearCacheFolder('/tmp/cache');

    expect(count).toBe(2);
    expect(mockedFs.unlinkSync).toHaveBeenCalledTimes(2);
    expect(mockedFs.unlinkSync).toHaveBeenCalledWith('/tmp/cache/video.mkv');
    expect(mockedFs.unlinkSync).toHaveBeenCalledWith('/tmp/cache/another.mp4');
  });

  it('handles permission error on one file gracefully and returns partial count', () => {
    mockedFs.existsSync.mockReturnValue(true);
    mockedFs.readdirSync.mockReturnValue([
      makeDirent('ok1.mkv', true),
      makeDirent('locked.mkv', true),
      makeDirent('ok2.mkv', true),
    ] as unknown as ReturnType<typeof fs.readdirSync>);

    mockedFs.unlinkSync
      .mockImplementationOnce(() => {}) // ok1.mkv succeeds
      .mockImplementationOnce(() => { throw new Error('EACCES: permission denied'); })
      .mockImplementationOnce(() => {}); // ok2.mkv succeeds

    const count = clearCacheFolder('/tmp/cache');

    expect(count).toBe(2);
    expect(mockedFs.unlinkSync).toHaveBeenCalledTimes(3);
    expect(mockedLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Failed to remove cache file locked.mkv'),
    );
  });
});

describe('clearAllCaches', () => {
  it('clears cache folders for each profile', () => {
    mockedFs.existsSync.mockReturnValue(true);
    mockedFs.readdirSync.mockReturnValue([
      makeDirent('file.mkv', true),
    ] as unknown as ReturnType<typeof fs.readdirSync>);

    const profiles = [
      makeProfile({ name: 'movies', cacheFolder: '/tmp/cache-movies' }),
      makeProfile({ name: 'series', cacheFolder: '/tmp/cache-series' }),
    ];

    clearAllCaches(profiles);

    // existsSync called once per unique folder (in clearAllCaches) + once per folder (in clearCacheFolder)
    expect(mockedFs.readdirSync).toHaveBeenCalledTimes(2);
    expect(mockedFs.unlinkSync).toHaveBeenCalledTimes(2);
  });

  it('deduplicates shared cache folders — only cleared once', () => {
    mockedFs.existsSync.mockReturnValue(true);
    mockedFs.readdirSync.mockReturnValue([
      makeDirent('file.mkv', true),
    ] as unknown as ReturnType<typeof fs.readdirSync>);

    const profiles = [
      makeProfile({ name: 'movies', cacheFolder: '/tmp/shared-cache' }),
      makeProfile({ name: 'series', cacheFolder: '/tmp/shared-cache' }),
    ];

    clearAllCaches(profiles);

    // Should only clear the folder once despite two profiles referencing it
    expect(mockedFs.readdirSync).toHaveBeenCalledTimes(1);
  });

  it('skips non-existent cache folders without error', () => {
    mockedFs.existsSync.mockReturnValue(false);

    const profiles = [
      makeProfile({ name: 'movies', cacheFolder: '/tmp/gone' }),
    ];

    clearAllCaches(profiles);

    expect(mockedFs.readdirSync).not.toHaveBeenCalled();
    expect(mockedFs.unlinkSync).not.toHaveBeenCalled();
  });

  it('logs total removed count when files were removed', () => {
    mockedFs.existsSync.mockReturnValue(true);
    mockedFs.readdirSync.mockReturnValue([
      makeDirent('a.mkv', true),
      makeDirent('b.mkv', true),
    ] as unknown as ReturnType<typeof fs.readdirSync>);

    const profiles = [
      makeProfile({ name: 'movies', cacheFolder: '/tmp/cache-movies' }),
      makeProfile({ name: 'series', cacheFolder: '/tmp/cache-series' }),
    ];

    clearAllCaches(profiles);

    // 2 files per folder x 2 folders = 4 total
    expect(mockedLogger.info).toHaveBeenCalledWith(
      expect.stringContaining('Total cache files removed: 4'),
    );
  });
});

describe('removeCacheFile', () => {
  it('removes existing file and returns true', () => {
    mockedFs.existsSync.mockReturnValue(true);

    const result = removeCacheFile('/tmp/cache/output.mkv');

    expect(result).toBe(true);
    expect(mockedFs.unlinkSync).toHaveBeenCalledWith('/tmp/cache/output.mkv');
    expect(mockedLogger.debug).toHaveBeenCalledWith(
      expect.stringContaining('Removed cache file: output.mkv'),
    );
  });

  it('returns false for non-existent file', () => {
    mockedFs.existsSync.mockReturnValue(false);

    const result = removeCacheFile('/tmp/cache/missing.mkv');

    expect(result).toBe(false);
    expect(mockedFs.unlinkSync).not.toHaveBeenCalled();
  });

  it('returns false and logs warning on permission error', () => {
    mockedFs.existsSync.mockReturnValue(true);
    mockedFs.unlinkSync.mockImplementation(() => {
      throw new Error('EACCES: permission denied');
    });

    const result = removeCacheFile('/tmp/cache/locked.mkv');

    expect(result).toBe(false);
    expect(mockedLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Failed to remove cache file'),
    );
    expect(mockedLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining('EACCES: permission denied'),
    );
  });
});
