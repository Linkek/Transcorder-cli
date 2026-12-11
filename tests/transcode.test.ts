import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { CheckResult, Profile, VideoMetadata, TranscodeStrategy, PreflightResult } from '../src/types/index.js';

// ─── Mocks (must be before imports that use them) ────────────────────────────

// Mock fluent-ffmpeg — the core of the transcode pipeline

interface MockFfmpegCommand {
  inputOptions: (opts: string[]) => MockFfmpegCommand;
  videoFilters: (filters: string[]) => MockFfmpegCommand;
  outputOptions: (opts: string[]) => MockFfmpegCommand;
  output: (path: string) => MockFfmpegCommand;
  on: (event: string, handler: Function) => MockFfmpegCommand;
  run: () => void;
  kill: ReturnType<typeof vi.fn>;
  _handlers: Record<string, Function>;
  _capturedOutputOpts: string[][];
  _capturedInputOpts: string[][];
  _capturedVideoFilters: string[][];
}

function createMockFfmpegCommand(options: { succeed?: boolean; error?: Error } = {}): MockFfmpegCommand {
  const handlers: Record<string, Function> = {};
  const capturedOutputOpts: string[][] = [];
  const capturedInputOpts: string[][] = [];
  const capturedVideoFilters: string[][] = [];
  const { succeed = true, error } = options;

  const cmd: MockFfmpegCommand = {
    inputOptions(opts: string[]) { capturedInputOpts.push(opts); return cmd; },
    videoFilters(filters: string[]) { capturedVideoFilters.push(filters); return cmd; },
    outputOptions(opts: string[]) { capturedOutputOpts.push(opts); return cmd; },
    output() { return cmd; },
    on(event: string, handler: Function) { handlers[event] = handler; return cmd; },
    run() {
      queueMicrotask(() => {
        handlers['start']?.('ffmpeg -i input.mkv ...');
        if (succeed) {
          handlers['end']?.();
        } else {
          handlers['error']?.(error ?? new Error('ffmpeg error'));
        }
      });
    },
    kill: vi.fn(),
    _handlers: handlers,
    _capturedOutputOpts: capturedOutputOpts,
    _capturedInputOpts: capturedInputOpts,
    _capturedVideoFilters: capturedVideoFilters,
  };

  mockFfmpegCommands.push(cmd);
  return cmd;
}

const mockFfmpegCommands: MockFfmpegCommand[] = [];
let mockCommandFactory: (() => MockFfmpegCommand) | undefined;

vi.mock('fluent-ffmpeg', () => ({
  default: vi.fn(() => {
    if (mockCommandFactory) {
      return mockCommandFactory();
    }
    return createMockFfmpegCommand();
  }),
}));

// Mock node:fs for replaceOriginal tests
vi.mock('node:fs', async () => {
  const actual = await vi.importActual<typeof import('node:fs')>('node:fs');
  return {
    ...actual,
    default: {
      ...actual,
      existsSync: vi.fn(() => true),
      unlinkSync: vi.fn(),
      renameSync: vi.fn(),
      mkdirSync: vi.fn(),
      statSync: vi.fn(() => ({ size: 1000 })),
    },
  };
});

// Mock logger to suppress output
vi.mock('../src/lib/logger.js', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

// Mock utils
vi.mock('../src/lib/utils.js', () => ({
  moveFile: vi.fn(),
  formatFileSize: vi.fn((size: number) => `${size} bytes`),
  buildOutputFileName: vi.fn((opts: { fileName: string; targetWidth: number; targetHeight: number; outputFormat: string }) =>
    `output_${opts.targetWidth}x${opts.targetHeight}.${opts.outputFormat}`),
}));

// Mock ffmpeg utility
vi.mock('../src/lib/ffmpeg.js', () => ({
  formatResolution: vi.fn((_w: number, h: number) => `${h}p`),
}));

// Now import the modules under test (after all vi.mock calls)
import { transcode, replaceOriginal, dryRun } from '../src/lib/transcode.js';
import fs from 'node:fs';
import { moveFile } from '../src/lib/utils.js';

// ─── Test Helpers ───────────────────────────────────────────────────────────

function makeMetadata(overrides: Partial<VideoMetadata> = {}): VideoMetadata {
  return {
    filePath: '/movies/Test.Movie.2023.mkv',
    fileName: 'Test.Movie.2023.mkv',
    fileSize: 5_000_000_000,
    container: 'matroska',
    duration: 7200,
    video: {
      index: 0,
      codec_name: 'hevc',
      width: 3840,
      height: 2160,
      frame_rate: 23.976,
      frame_rate_fraction: '24000/1001',
      pix_fmt: 'yuv420p',
      ...overrides.video,
    } as VideoMetadata['video'],
    audioStreams: overrides.audioStreams ?? [
      { index: 1, codec_name: 'aac', channels: 2 },
    ],
    subtitleStreams: overrides.subtitleStreams ?? [
      { index: 2, codec_name: 'srt' },
    ],
    isHDR: overrides.isHDR ?? false,
    hdrFormat: overrides.hdrFormat,
  };
}

function makeProfile(overrides: Partial<Profile> = {}): Profile {
  return {
    name: 'test-profile',
    sourceFolders: ['/movies'],
    recursive: true,
    replaceFile: false,
    outputFolder: '/output',
    outputFormat: 'mkv',
    cacheFolder: '/cache',
    maxWidth: 1920,
    maxHeight: 1080,
    downscaleToMax: true,
    renameFiles: true,
    removeHDR: false,
    nvencPreset: 'p5',
    cqValue: 28,
    log: false,
    priority: 5,
    minSizeReduction: 2,
    ...overrides,
  };
}

function makeCheckResult(overrides: Partial<CheckResult> = {}): CheckResult {
  return {
    needsTranscode: true,
    reasons: ['Resolution exceeds max'],
    metadata: makeMetadata(),
    targetWidth: 1920,
    targetHeight: 1080,
    ...overrides,
  };
}

function makeStrategy(overrides: Partial<TranscodeStrategy> = {}): TranscodeStrategy {
  return {
    name: 'gpu-scale',
    description: 'GPU accelerated scale with NVENC',
    inputOptions: ['-hwaccel', 'cuda', '-hwaccel_output_format', 'cuda'],
    videoFilters: ['scale_cuda=1920:1080:interp_algo=lanczos:force_original_aspect_ratio=decrease:force_divisible_by=2'],
    videoOutputOptions: ['-c:v hevc_nvenc', '-preset p5', '-tune hq', '-rc:v vbr', '-cq:v 28', '-b:v 0'],
    subtitleMapping: 'all',
    gpuEncode: true,
    ...overrides,
  };
}

function makePreflightResult(strategies: TranscodeStrategy[]): PreflightResult {
  return {
    issues: [],
    strategies,
    subtitleDecision: { action: 'copy-all' },
    isInterlaced: false,
    dvProfile: null,
  };
}

/** Helper: get all output options as a flat array from a mock command */
function flatOutputOpts(cmd: MockFfmpegCommand): string[] {
  return cmd._capturedOutputOpts.flat();
}

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('dryRun', () => {
  it('should include DRY RUN header', () => {
    const result = dryRun(makeCheckResult(), makeProfile());
    expect(result).toContain('DRY RUN');
  });

  it('should show input file path', () => {
    const result = dryRun(makeCheckResult(), makeProfile());
    expect(result).toContain('/movies/Test.Movie.2023.mkv');
  });

  it('should show resolution change', () => {
    const result = dryRun(makeCheckResult(), makeProfile());
    expect(result).toContain('3840x2160 → 1920x1080');
  });

  it('should show HDR status as No when not HDR', () => {
    const result = dryRun(makeCheckResult(), makeProfile());
    expect(result).toContain('HDR:        No');
  });

  it('should show HDR format and keep when removeHDR is false', () => {
    const result = dryRun(
      makeCheckResult({ metadata: makeMetadata({ isHDR: true, hdrFormat: 'HDR10' }) }),
      makeProfile({ removeHDR: false }),
    );
    expect(result).toContain('HDR10 → keep');
  });

  it('should show HDR format and tone-map when removeHDR is true', () => {
    const result = dryRun(
      makeCheckResult({ metadata: makeMetadata({ isHDR: true, hdrFormat: 'HDR10' }) }),
      makeProfile({ removeHDR: true }),
    );
    expect(result).toContain('HDR10 → SDR (will tone-map)');
  });

  it('should show codec change to NVENC', () => {
    const result = dryRun(makeCheckResult(), makeProfile());
    expect(result).toContain('hevc → hevc (NVENC)');
  });

  it('should show audio stream count with copy', () => {
    const result = dryRun(makeCheckResult(), makeProfile());
    expect(result).toContain('1 stream(s) → copy');
  });

  it('should show subtitle stream count with copy', () => {
    const result = dryRun(makeCheckResult(), makeProfile());
    expect(result).toContain('1 stream(s) → copy');
  });

  it('should show profile name, preset, and cq value', () => {
    const result = dryRun(makeCheckResult(), makeProfile());
    expect(result).toContain('test-profile (preset: p5, cq: 28)');
  });

  it('should show SKIP result when no transcode needed', () => {
    const result = dryRun(
      makeCheckResult({ needsTranscode: false }),
      makeProfile(),
    );
    expect(result).toContain('SKIP — file already meets criteria');
  });

  it('should show TRANSCODE result when transcode needed', () => {
    const result = dryRun(makeCheckResult(), makeProfile());
    expect(result).toContain('Result: TRANSCODE');
  });

  it('should show output path in output folder when set', () => {
    const result = dryRun(makeCheckResult(), makeProfile({ outputFolder: '/output' }));
    expect(result).toContain('/output/');
  });

  it('should show replaces original when replaceFile is true', () => {
    const result = dryRun(makeCheckResult(), makeProfile({ replaceFile: true }));
    expect(result).toContain('replaces original');
  });

  it('should show alongside source when no output folder', () => {
    const result = dryRun(
      makeCheckResult(),
      makeProfile({ replaceFile: false, outputFolder: undefined }),
    );
    expect(result).toContain('alongside source');
  });

  it('should include all reasons', () => {
    const result = dryRun(
      makeCheckResult({ reasons: ['Resolution exceeds max', 'HDR removal requested'] }),
      makeProfile(),
    );
    expect(result).toContain('→ Resolution exceeds max');
    expect(result).toContain('→ HDR removal requested');
  });

  it('should show multiple audio streams', () => {
    const result = dryRun(
      makeCheckResult({
        metadata: makeMetadata({
          audioStreams: [
            { index: 1, codec_name: 'aac', channels: 2 },
            { index: 2, codec_name: 'dts', channels: 6 },
            { index: 3, codec_name: 'ac3', channels: 6 },
          ],
        }),
      }),
      makeProfile(),
    );
    expect(result).toContain('3 stream(s) → copy');
  });

  it('should show zero subtitle streams', () => {
    const result = dryRun(
      makeCheckResult({
        metadata: makeMetadata({ subtitleStreams: [] }),
      }),
      makeProfile(),
    );
    expect(result).toContain('0 stream(s) → copy');
  });

  it('should handle different profile presets', () => {
    const result = dryRun(makeCheckResult(), makeProfile({ nvencPreset: 'p1', cqValue: 18 }));
    expect(result).toContain('preset: p1, cq: 18');
  });

  it('should handle h264 source codec', () => {
    const result = dryRun(
      makeCheckResult({
        metadata: makeMetadata({ video: { index: 0, codec_name: 'h264', width: 3840, height: 2160 } }),
      }),
      makeProfile(),
    );
    expect(result).toContain('h264 → hevc (NVENC)');
  });
});

// ─── buildCommandFromStrategy (tested through transcode() with strategy cascade) ──

describe('buildCommandFromStrategy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFfmpegCommands.length = 0;
    mockCommandFactory = undefined;
  });

  it('always includes -fps_mode passthrough in output options', async () => {
    const strategy = makeStrategy();
    const preflight = makePreflightResult([strategy]);
    const handle = transcode(makeCheckResult(), makeProfile(), undefined, preflight);
    await handle.promise;

    const cmd = mockFfmpegCommands[0];
    const allOpts = flatOutputOpts(cmd);
    expect(allOpts).toContain('-fps_mode passthrough');
  });

  it('never includes -r flag (frame rate regression guard)', async () => {
    const strategy = makeStrategy();
    const preflight = makePreflightResult([strategy]);
    const handle = transcode(makeCheckResult(), makeProfile(), undefined, preflight);
    await handle.promise;

    const cmd = mockFfmpegCommands[0];
    const allOpts = flatOutputOpts(cmd);
    // No output option should start with -r followed by a space (the float fps flag)
    const hasRFlag = allOpts.some(opt => /^-r\s/.test(opt) || opt === '-r');
    expect(hasRFlag).toBe(false);
  });

  it('applies strategy inputOptions', async () => {
    const strategy = makeStrategy({
      inputOptions: ['-hwaccel', 'cuda', '-hwaccel_output_format', 'cuda'],
    });
    const preflight = makePreflightResult([strategy]);
    const handle = transcode(makeCheckResult(), makeProfile(), undefined, preflight);
    await handle.promise;

    const cmd = mockFfmpegCommands[0];
    expect(cmd._capturedInputOpts).toEqual([
      ['-hwaccel', 'cuda', '-hwaccel_output_format', 'cuda'],
    ]);
  });

  it('does not call inputOptions when strategy has empty inputOptions', async () => {
    const strategy = makeStrategy({ inputOptions: [] });
    const preflight = makePreflightResult([strategy]);
    const handle = transcode(makeCheckResult(), makeProfile(), undefined, preflight);
    await handle.promise;

    const cmd = mockFfmpegCommands[0];
    expect(cmd._capturedInputOpts).toEqual([]);
  });

  it('applies strategy videoFilters', async () => {
    const filters = ['scale_cuda=1920:1080:interp_algo=lanczos'];
    const strategy = makeStrategy({ videoFilters: filters });
    const preflight = makePreflightResult([strategy]);
    const handle = transcode(makeCheckResult(), makeProfile(), undefined, preflight);
    await handle.promise;

    const cmd = mockFfmpegCommands[0];
    expect(cmd._capturedVideoFilters).toEqual([filters]);
  });

  it('does not call videoFilters when strategy has empty videoFilters', async () => {
    const strategy = makeStrategy({ videoFilters: [] });
    const preflight = makePreflightResult([strategy]);
    const handle = transcode(makeCheckResult(), makeProfile(), undefined, preflight);
    await handle.promise;

    const cmd = mockFfmpegCommands[0];
    expect(cmd._capturedVideoFilters).toEqual([]);
  });

  it('applies strategy videoOutputOptions', async () => {
    const videoOpts = ['-c:v hevc_nvenc', '-preset p4', '-tune hq', '-rc:v vbr', '-cq:v 23', '-b:v 0'];
    const strategy = makeStrategy({ videoOutputOptions: videoOpts });
    const preflight = makePreflightResult([strategy]);
    const handle = transcode(makeCheckResult(), makeProfile(), undefined, preflight);
    await handle.promise;

    const cmd = mockFfmpegCommands[0];
    // First outputOptions call is the videoOutputOptions
    expect(cmd._capturedOutputOpts[0]).toEqual(videoOpts);
  });

  it('subtitle mapping "all" includes -map 0:s? and -c:s copy', async () => {
    const strategy = makeStrategy({ subtitleMapping: 'all' });
    const preflight = makePreflightResult([strategy]);
    const handle = transcode(makeCheckResult(), makeProfile(), undefined, preflight);
    await handle.promise;

    const cmd = mockFfmpegCommands[0];
    const allOpts = flatOutputOpts(cmd);
    expect(allOpts).toContain('-map 0:s?');
    expect(allOpts).toContain('-c:s copy');
  });

  it('subtitle mapping "none" does not include any subtitle mapping', async () => {
    const strategy = makeStrategy({ subtitleMapping: 'none' });
    const preflight = makePreflightResult([strategy]);
    const handle = transcode(makeCheckResult(), makeProfile(), undefined, preflight);
    await handle.promise;

    const cmd = mockFfmpegCommands[0];
    const allOpts = flatOutputOpts(cmd);
    expect(allOpts).not.toContain('-map 0:s?');
    // Should not have -c:s copy from subtitle section (it may appear elsewhere, check the map opts call)
    const mapOptsCall = cmd._capturedOutputOpts[1]; // second outputOptions call is stream mapping
    expect(mapOptsCall).not.toContain('-map 0:s?');
    expect(mapOptsCall).not.toContain('-c:s copy');
  });

  it('subtitle mapping number[] maps specific indices', async () => {
    const strategy = makeStrategy({ subtitleMapping: [3, 5] });
    const preflight = makePreflightResult([strategy]);
    const handle = transcode(makeCheckResult(), makeProfile(), undefined, preflight);
    await handle.promise;

    const cmd = mockFfmpegCommands[0];
    const allOpts = flatOutputOpts(cmd);
    expect(allOpts).toContain('-map 0:3');
    expect(allOpts).toContain('-map 0:5');
    expect(allOpts).toContain('-c:s copy');
    expect(allOpts).not.toContain('-map 0:s?');
  });

  it('always includes -map_metadata 0 and -movflags +faststart', async () => {
    const strategy = makeStrategy();
    const preflight = makePreflightResult([strategy]);
    const handle = transcode(makeCheckResult(), makeProfile(), undefined, preflight);
    await handle.promise;

    const cmd = mockFfmpegCommands[0];
    const allOpts = flatOutputOpts(cmd);
    expect(allOpts).toContain('-map_metadata 0');
    expect(allOpts).toContain('-movflags +faststart');
  });

  it('always includes -map 0:v:0, -map 0:a?, and -c:a copy', async () => {
    const strategy = makeStrategy();
    const preflight = makePreflightResult([strategy]);
    const handle = transcode(makeCheckResult(), makeProfile(), undefined, preflight);
    await handle.promise;

    const cmd = mockFfmpegCommands[0];
    const allOpts = flatOutputOpts(cmd);
    expect(allOpts).toContain('-map 0:v:0');
    expect(allOpts).toContain('-map 0:a?');
    expect(allOpts).toContain('-c:a copy');
  });
});

// ─── executeStrategyCascade ──────────────────────────────────────────────────

describe('executeStrategyCascade', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFfmpegCommands.length = 0;
    mockCommandFactory = undefined;
  });

  it('single strategy success resolves with output path', async () => {
    const strategy = makeStrategy();
    const preflight = makePreflightResult([strategy]);
    const handle = transcode(makeCheckResult(), makeProfile(), undefined, preflight);
    const result = await handle.promise;

    expect(result).toMatch(/output_1920x1080\.mkv$/);
  });

  it('single strategy failure rejects with error', async () => {
    mockCommandFactory = () => createMockFfmpegCommand({ succeed: false, error: new Error('encoder init failed') });
    const strategy = makeStrategy();
    const preflight = makePreflightResult([strategy]);
    const handle = transcode(makeCheckResult(), makeProfile(), undefined, preflight);

    await expect(handle.promise).rejects.toThrow('encoder init failed');
  });

  it('two strategies: first fails, second succeeds', async () => {
    let callCount = 0;
    mockCommandFactory = () => {
      callCount++;
      if (callCount === 1) {
        return createMockFfmpegCommand({ succeed: false, error: new Error('GPU filter error') });
      }
      return createMockFfmpegCommand({ succeed: true });
    };

    const strategies = [
      makeStrategy({ name: 'gpu-scale' }),
      makeStrategy({ name: 'cpu-scale', inputOptions: ['-hwaccel', 'cuda'] }),
    ];
    const preflight = makePreflightResult(strategies);
    const handle = transcode(makeCheckResult(), makeProfile(), undefined, preflight);
    const result = await handle.promise;

    expect(result).toMatch(/output_1920x1080\.mkv$/);
    expect(mockFfmpegCommands).toHaveLength(2);
  });

  it('all strategies fail rejects with exhausted message', async () => {
    mockCommandFactory = () => createMockFfmpegCommand({ succeed: false, error: new Error('fail') });
    const strategies = [
      makeStrategy({ name: 'gpu-scale' }),
      makeStrategy({ name: 'cpu-scale' }),
    ];
    const preflight = makePreflightResult(strategies);
    const handle = transcode(makeCheckResult(), makeProfile(), undefined, preflight);

    // The last strategy's error is used for the rejection (not the "exhausted" message)
    await expect(handle.promise).rejects.toThrow('fail');
  });

  it('cleans up partial output (unlinkSync) between strategy attempts', async () => {
    let callCount = 0;
    mockCommandFactory = () => {
      callCount++;
      if (callCount === 1) {
        return createMockFfmpegCommand({ succeed: false, error: new Error('GPU error') });
      }
      return createMockFfmpegCommand({ succeed: true });
    };

    const strategies = [
      makeStrategy({ name: 'gpu-scale' }),
      makeStrategy({ name: 'cpu-scale' }),
    ];
    const preflight = makePreflightResult(strategies);
    const handle = transcode(makeCheckResult(), makeProfile(), undefined, preflight);
    await handle.promise;

    // existsSync is called to check for partial output, and unlinkSync cleans it up
    expect(fs.existsSync).toHaveBeenCalled();
    expect(fs.unlinkSync).toHaveBeenCalled();
  });

  it('onStrategySwitch callback fires on fallback', async () => {
    let callCount = 0;
    mockCommandFactory = () => {
      callCount++;
      if (callCount === 1) {
        return createMockFfmpegCommand({ succeed: false, error: new Error('GPU error') });
      }
      return createMockFfmpegCommand({ succeed: true });
    };

    const onStrategySwitch = vi.fn();
    const strategies = [
      makeStrategy({ name: 'gpu-scale', description: 'GPU path' }),
      makeStrategy({ name: 'cpu-scale', description: 'CPU fallback' }),
    ];
    const preflight = makePreflightResult(strategies);
    const handle = transcode(makeCheckResult(), makeProfile(), { onStrategySwitch }, preflight);
    await handle.promise;

    expect(onStrategySwitch).toHaveBeenCalledOnce();
    expect(onStrategySwitch).toHaveBeenCalledWith('gpu-scale', 'cpu-scale', 'CPU fallback');
  });

  it('onEnd callback fires on success', async () => {
    const onEnd = vi.fn();
    const strategy = makeStrategy();
    const preflight = makePreflightResult([strategy]);
    const handle = transcode(makeCheckResult(), makeProfile(), { onEnd }, preflight);
    await handle.promise;

    expect(onEnd).toHaveBeenCalledOnce();
    expect(onEnd).toHaveBeenCalledWith(expect.stringMatching(/output_1920x1080\.mkv$/));
  });

  it('onError callback fires only on final failure, not intermediate', async () => {
    let callCount = 0;
    mockCommandFactory = () => {
      callCount++;
      if (callCount <= 2) {
        return createMockFfmpegCommand({ succeed: false, error: new Error(`error ${callCount}`) });
      }
      return createMockFfmpegCommand({ succeed: true });
    };

    const onError = vi.fn();
    const strategies = [
      makeStrategy({ name: 'strategy-1' }),
      makeStrategy({ name: 'strategy-2' }),
      makeStrategy({ name: 'strategy-3' }),
    ];
    const preflight = makePreflightResult(strategies);

    // All three strategies exist but only first two fail, third succeeds
    // onError should NOT fire because the cascade ultimately succeeds
    const handle = transcode(makeCheckResult(), makeProfile(), { onError }, preflight);
    await handle.promise;

    expect(onError).not.toHaveBeenCalled();
  });

  it('onError callback fires when last strategy fails', async () => {
    mockCommandFactory = () => createMockFfmpegCommand({ succeed: false, error: new Error('final failure') });

    const onError = vi.fn();
    const strategies = [
      makeStrategy({ name: 'strategy-1' }),
      makeStrategy({ name: 'strategy-2' }),
    ];
    const preflight = makePreflightResult(strategies);
    const handle = transcode(makeCheckResult(), makeProfile(), { onError }, preflight);

    await expect(handle.promise).rejects.toThrow('final failure');
    expect(onError).toHaveBeenCalledOnce();
  });

  it('onStart callback fires for each strategy attempt', async () => {
    let callCount = 0;
    mockCommandFactory = () => {
      callCount++;
      if (callCount === 1) {
        return createMockFfmpegCommand({ succeed: false, error: new Error('fail') });
      }
      return createMockFfmpegCommand({ succeed: true });
    };

    const onStart = vi.fn();
    const strategies = [
      makeStrategy({ name: 'gpu-scale' }),
      makeStrategy({ name: 'cpu-scale' }),
    ];
    const preflight = makePreflightResult(strategies);
    const handle = transcode(makeCheckResult(), makeProfile(), { onStart }, preflight);
    await handle.promise;

    expect(onStart).toHaveBeenCalledTimes(2);
  });

  it('falls back to legacy path when strategies array is empty', async () => {
    const preflight = makePreflightResult([]);
    // Empty strategies array means preflightResult.strategies.length === 0,
    // which falls through to the legacy executeLegacy path
    const handle = transcode(makeCheckResult(), makeProfile(), undefined, preflight);

    const result = await handle.promise;
    expect(result).toContain('output_1920x1080.mkv');
  });
});

// ─── replaceOriginal ─────────────────────────────────────────────────────────

describe('replaceOriginal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('different paths: moves cache to dest dir, deletes original', () => {
    vi.mocked(fs.existsSync).mockReturnValue(true);

    const result = replaceOriginal('/movies/original.mkv', '/cache/output_1920x1080.mkv');

    expect(moveFile).toHaveBeenCalledWith('/cache/output_1920x1080.mkv', '/movies/output_1920x1080.mkv');
    expect(fs.unlinkSync).toHaveBeenCalledWith('/movies/original.mkv');
    expect(result).toBe('/movies/output_1920x1080.mkv');
  });

  it('same path: uses .tmp intermediate, removes original, renames .tmp', () => {
    const result = replaceOriginal('/movies/output.mkv', '/cache/output.mkv');

    expect(moveFile).toHaveBeenCalledWith('/cache/output.mkv', '/movies/output.mkv.tmp');
    expect(fs.unlinkSync).toHaveBeenCalledWith('/movies/output.mkv');
    expect(fs.renameSync).toHaveBeenCalledWith('/movies/output.mkv.tmp', '/movies/output.mkv');
    expect(result).toBe('/movies/output.mkv');
  });

  it('returns the correct new path (dir of original + basename of cache)', () => {
    vi.mocked(fs.existsSync).mockReturnValue(true);

    const result = replaceOriginal(
      '/media/series/Show.S01E01.mkv',
      '/tmp/cache/Show.S01E01.720p.mkv',
    );

    expect(result).toBe('/media/series/Show.S01E01.720p.mkv');
  });

  it('deletes original only after cache file is safely moved (different paths)', () => {
    vi.mocked(fs.existsSync).mockReturnValue(true);

    const callOrder: string[] = [];
    vi.mocked(moveFile).mockImplementation(() => { callOrder.push('move'); });
    vi.mocked(fs.unlinkSync).mockImplementation(() => { callOrder.push('unlink'); });

    replaceOriginal('/movies/original.mkv', '/cache/new.mkv');

    expect(callOrder).toEqual(['move', 'unlink']);
  });

  it('does not delete original if it does not exist (different paths)', () => {
    vi.mocked(fs.existsSync).mockReturnValue(false);

    replaceOriginal('/movies/original.mkv', '/cache/new.mkv');

    expect(moveFile).toHaveBeenCalled();
    expect(fs.unlinkSync).not.toHaveBeenCalled();
  });
});

// ─── executeLegacy ───────────────────────────────────────────────────────────

describe('executeLegacy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFfmpegCommands.length = 0;
    mockCommandFactory = undefined;
  });

  it('GPU scale with filter error falls back to CPU scale', async () => {
    let callCount = 0;
    mockCommandFactory = () => {
      callCount++;
      if (callCount === 1) {
        return createMockFfmpegCommand({ succeed: false, error: new Error('Cannot find a matching filter') });
      }
      return createMockFfmpegCommand({ succeed: true });
    };

    // Legacy path: no preflight result, needs scale (source > target)
    const checkResult = makeCheckResult({
      metadata: makeMetadata({
        video: { index: 0, codec_name: 'h264', width: 3840, height: 2160, pix_fmt: 'yuv420p' },
      }),
    });
    const handle = transcode(checkResult, makeProfile());
    const result = await handle.promise;

    expect(result).toMatch(/output_1920x1080\.mkv$/);
    expect(mockFfmpegCommands).toHaveLength(2);
  });

  it('GPU scale with non-filter error does NOT fallback, rejects', async () => {
    mockCommandFactory = () => createMockFfmpegCommand({
      succeed: false,
      error: new Error('CUDA out of memory'),
    });

    const checkResult = makeCheckResult({
      metadata: makeMetadata({
        video: { index: 0, codec_name: 'h264', width: 3840, height: 2160, pix_fmt: 'yuv420p' },
      }),
    });
    const handle = transcode(checkResult, makeProfile());

    await expect(handle.promise).rejects.toThrow('CUDA out of memory');
    // Only one command attempted — no fallback
    expect(mockFfmpegCommands).toHaveLength(1);
  });

  it('tonemap path runs directly without fallback', async () => {
    const checkResult = makeCheckResult({
      metadata: makeMetadata({
        isHDR: true,
        video: { index: 0, codec_name: 'hevc', width: 3840, height: 2160, pix_fmt: 'yuv420p10le' },
      }),
    });
    const profile = makeProfile({ removeHDR: true });
    const handle = transcode(checkResult, profile);
    const result = await handle.promise;

    expect(result).toMatch(/output_1920x1080\.mkv$/);
    // Tonemap path: single command, no fallback
    expect(mockFfmpegCommands).toHaveLength(1);
    // Verify tonemap-related filters were applied
    const cmd = mockFfmpegCommands[0];
    expect(cmd._capturedVideoFilters.flat().some(f => f.includes('tonemap'))).toBe(true);
  });

  it('no-scale path runs direct execution (null strategy)', async () => {
    // Source is already within target bounds and no HDR removal
    const checkResult = makeCheckResult({
      metadata: makeMetadata({
        video: { index: 0, codec_name: 'h264', width: 1280, height: 720, pix_fmt: 'yuv420p' },
      }),
      targetWidth: 1920,
      targetHeight: 1080,
    });
    const handle = transcode(checkResult, makeProfile());
    const result = await handle.promise;

    expect(result).toMatch(/output_1920x1080\.mkv$/);
    expect(mockFfmpegCommands).toHaveLength(1);
  });

  it('legacy path always uses -fps_mode passthrough (regression guard)', async () => {
    const checkResult = makeCheckResult({
      metadata: makeMetadata({
        video: { index: 0, codec_name: 'h264', width: 3840, height: 2160, pix_fmt: 'yuv420p' },
      }),
    });
    const handle = transcode(checkResult, makeProfile());
    await handle.promise;

    const cmd = mockFfmpegCommands[0];
    const allOpts = flatOutputOpts(cmd);
    expect(allOpts).toContain('-fps_mode passthrough');
    // Regression: no -r flag should appear
    const hasRFlag = allOpts.some(opt => /^-r\s/.test(opt) || opt === '-r');
    expect(hasRFlag).toBe(false);
  });

  it('legacy tonemap path uses -fps_mode passthrough (regression guard)', async () => {
    const checkResult = makeCheckResult({
      metadata: makeMetadata({
        isHDR: true,
        video: { index: 0, codec_name: 'hevc', width: 3840, height: 2160, pix_fmt: 'yuv420p10le' },
      }),
    });
    const handle = transcode(checkResult, makeProfile({ removeHDR: true }));
    await handle.promise;

    const cmd = mockFfmpegCommands[0];
    const allOpts = flatOutputOpts(cmd);
    expect(allOpts).toContain('-fps_mode passthrough');
    const hasRFlag = allOpts.some(opt => /^-r\s/.test(opt) || opt === '-r');
    expect(hasRFlag).toBe(false);
  });

  it('legacy no-scale path uses -fps_mode passthrough (regression guard)', async () => {
    const checkResult = makeCheckResult({
      metadata: makeMetadata({
        video: { index: 0, codec_name: 'h264', width: 1280, height: 720, pix_fmt: 'yuv420p' },
      }),
      targetWidth: 1920,
      targetHeight: 1080,
    });
    const handle = transcode(checkResult, makeProfile());
    await handle.promise;

    const cmd = mockFfmpegCommands[0];
    const allOpts = flatOutputOpts(cmd);
    expect(allOpts).toContain('-fps_mode passthrough');
  });

  it('legacy GPU scale fallback path also uses -fps_mode passthrough', async () => {
    let callCount = 0;
    mockCommandFactory = () => {
      callCount++;
      if (callCount === 1) {
        return createMockFfmpegCommand({ succeed: false, error: new Error('auto_scale error') });
      }
      return createMockFfmpegCommand({ succeed: true });
    };

    const checkResult = makeCheckResult({
      metadata: makeMetadata({
        video: { index: 0, codec_name: 'h264', width: 3840, height: 2160, pix_fmt: 'yuv420p' },
      }),
    });
    const handle = transcode(checkResult, makeProfile());
    await handle.promise;

    // Check the second (fallback) command also uses passthrough
    const fallbackCmd = mockFfmpegCommands[1];
    const allOpts = flatOutputOpts(fallbackCmd);
    expect(allOpts).toContain('-fps_mode passthrough');
    const hasRFlag = allOpts.some(opt => /^-r\s/.test(opt) || opt === '-r');
    expect(hasRFlag).toBe(false);
  });
});

// ─── TranscodeHandle ─────────────────────────────────────────────────────────

describe('transcode handle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFfmpegCommands.length = 0;
    mockCommandFactory = undefined;
  });

  it('kill() calls cmd.kill(SIGKILL)', async () => {
    // Create a command that will not auto-resolve so we can call kill
    const handlers: Record<string, Function> = {};
    const neverFinishCmd: MockFfmpegCommand = {
      inputOptions() { return neverFinishCmd; },
      videoFilters() { return neverFinishCmd; },
      outputOptions() { return neverFinishCmd; },
      output() { return neverFinishCmd; },
      on(event: string, handler: Function) { handlers[event] = handler; return neverFinishCmd; },
      run() {
        queueMicrotask(() => { handlers['start']?.('ffmpeg ...'); });
      },
      kill: vi.fn(),
      _handlers: handlers,
      _capturedOutputOpts: [],
      _capturedInputOpts: [],
      _capturedVideoFilters: [],
    };
    mockFfmpegCommands.push(neverFinishCmd);
    mockCommandFactory = () => neverFinishCmd;

    const strategy = makeStrategy();
    const preflight = makePreflightResult([strategy]);
    const handle = transcode(makeCheckResult(), makeProfile(), undefined, preflight);

    // Wait for the command to be started
    await new Promise(resolve => setTimeout(resolve, 10));

    handle.kill();
    expect(neverFinishCmd.kill).toHaveBeenCalledWith('SIGKILL');

    // Manually trigger error to resolve the promise and avoid unhandled rejection
    handlers['error']?.(new Error('killed'));
    await handle.promise.catch(() => { /* expected */ });
  });

  it('promise resolves with output path on success', async () => {
    const strategy = makeStrategy();
    const preflight = makePreflightResult([strategy]);
    const handle = transcode(makeCheckResult(), makeProfile(), undefined, preflight);
    const result = await handle.promise;

    expect(result).toMatch(/output_1920x1080\.mkv$/);
    expect(typeof result).toBe('string');
  });
});
