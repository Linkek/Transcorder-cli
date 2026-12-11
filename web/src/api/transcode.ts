import { request } from './client'

// ─── Test Transcode ────────────────────────────────────────────────────────

export interface TestTranscodeResult {
  id: string
  status: 'running' | 'completed' | 'failed'
  progress?: {
    percent: number
    fps: number
    speed: number
    eta: number
    currentSize: number
    timemark: string
  } | null
  outputUrl: string | null
  sourceUrl: string | null
  outputSize: number
  error: string | null
}

export const startTestTranscode = (
  filePath: string,
  profileName: string,
  startTime?: number,
  duration?: number,
  profileOverrides?: Record<string, unknown>,
) =>
  request<{ id: string }>('/test-transcode', {
    method: 'POST',
    body: JSON.stringify({ filePath, profileName, startTime, duration, profileOverrides }),
  })
export const getTestTranscodeStatus = (id: string) =>
  request<TestTranscodeResult>(`/test-transcode/${id}`)
export const cancelTestTranscode = (id: string) =>
  request<{ ok: boolean }>(`/test-transcode/${id}`, { method: 'DELETE' })

// ─── Sample Video ────────────────────────────────────────────────────────

export interface SampleVideoStatus {
  available: boolean
  generating: boolean
  path: string
}

export interface SampleVideoResult {
  ok: boolean
  path: string
  size: number
  name: string
}

export const getSampleVideoStatus = (profile?: string) =>
  request<SampleVideoStatus>(`/sample-video${profile ? `?profile=${encodeURIComponent(profile)}` : ''}`)
export const ensureSampleVideo = (profile?: string) =>
  request<SampleVideoResult>('/sample-video/ensure', {
    method: 'POST',
    body: JSON.stringify({ profile }),
  })

// ─── File Browser ──────────────────────────────────────────────────────────

export interface FileEntry {
  path: string
  name: string
  size: number
}

export const getSourceFiles = (folder: string, limit?: number) =>
  request<{ files: FileEntry[] }>(`/files?folder=${encodeURIComponent(folder)}&limit=${limit ?? 50}`)

// ─── Benchmarks & Estimation ───────────────────────────────────────────────

export interface BenchmarkEntry {
  preset: string
  resolutionTier: string
  gpuEncode: boolean
  hdrTonemap: boolean
  fps: number
  createdAt: string
}

export interface TimeEstimate {
  estimatedSeconds: number
  confidence: 'high' | 'medium' | 'low'
  basedOn: string
}

export const runBenchmark = (preset: string, resolution: string, gpu = true) =>
  request<{ ok: boolean; fps: number; duration: number }>('/benchmark/run', {
    method: 'POST',
    body: JSON.stringify({ preset, resolution, gpu }),
  })
export const getBenchmarkResults = () =>
  request<BenchmarkEntry[]>('/benchmark/results')
export const getEstimate = (file: string, profile: string) =>
  request<TimeEstimate>(`/estimate?file=${encodeURIComponent(file)}&profile=${encodeURIComponent(profile)}`)
