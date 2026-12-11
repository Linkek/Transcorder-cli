import { request } from './client'

// ─── Stats ──────────────────────────────────────────────────────────────────

export interface Stats {
  total: number;
  pending: number;
  completed: number;
  failed: number;
  skipped: number;
  savedBytes: number;
  active: number;
  paused: boolean;
}

export const getStats = () => request<Stats>('/stats');

export interface ProfileStats {
  profileName: string;
  completed: number;
  failed: number;
  skipped: number;
  pending: number;
  savedBytes: number;
}

export const getProfileStats = () => request<ProfileStats[]>('/stats/profiles');

// ─── Workers ────────────────────────────────────────────────────────────────

export interface WorkerProgress {
  percent: number;
  fps: number;
  speed: number;
  eta: number;
  currentSize: number;
  timemark: string;
}

export interface WorkerState {
  slot: number;
  idle: boolean;
  fileName?: string;
  srcRes?: string;
  targetRes?: string;
  hdr?: boolean;
  removeHDR?: boolean;
  progress?: WorkerProgress | null;
  phase?: 'preflight' | 'transcoding';
}

export const getWorkers = () => request<WorkerState[]>('/workers');

// ─── Jobs ───────────────────────────────────────────────────────────────────

export interface Job {
  id: number;
  sourcePath: string;
  outputPath: string | null;
  status: string;
  profileName: string;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  error: string | null;
  width?: number;
  height?: number;
  isHDR?: number;
  codec?: string;
  duration?: number;
  fileSize?: number;
}

export const getJobs = (status?: string) =>
  request<Job[]>(`/jobs${status ? `?status=${status}` : ''}`);
export const deleteJob = (id: number) =>
  request<{ ok: boolean }>(`/jobs/${id}`, { method: 'DELETE' });
export const retryJob = (id: number) =>
  request<{ ok: boolean }>(`/jobs/${id}/retry`, { method: 'POST' });
export const clearJobs = (status?: string) =>
  request<{ ok: boolean }>('/jobs/clear', {
    method: 'POST',
    body: JSON.stringify({ status }),
  });

// ─── Queue ──────────────────────────────────────────────────────────────────

export interface QueueStatus {
  active: number;
  pending: number;
  paused: boolean;
}

export const getQueueStatus = () => request<QueueStatus>('/queue/status');
export const pauseQueue = () =>
  request<{ ok: boolean; paused: boolean }>('/queue/pause', { method: 'POST' });
export const resumeQueue = () =>
  request<{ ok: boolean; paused: boolean }>('/queue/resume', { method: 'POST' });

// ─── Logs ───────────────────────────────────────────────────────────────────

export interface LogEntry {
  id: number;
  timestamp: string;
  level: 'debug' | 'info' | 'warn' | 'error' | 'success';
  message: string;
}

export const getLogs = (afterId = 0, limit = 200, search?: string) =>
  request<LogEntry[]>(`/logs?after=${afterId}&limit=${limit}${search ? `&search=${encodeURIComponent(search)}` : ''}`);

// ─── Scan Trigger ──────────────────────────────────────────────────────────

export const triggerScan = (profileName?: string) =>
  request<{ ok: boolean; scanned: number; queued: number }>('/scan', {
    method: 'POST',
    body: JSON.stringify({ profileName }),
  });
