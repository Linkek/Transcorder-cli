import { request } from './client'

export interface GpuInfo {
  available: boolean
  name: string
  driver: string
}

export interface NvencInfo {
  available: boolean
  hevc: boolean
}

export interface DiskInfo {
  path: string
  freeBytes: number
  totalBytes: number
}

export interface SystemInfo {
  gpu: GpuInfo
  nvenc: NvencInfo
  disk: Record<string, DiskInfo>
  uptime: number
  version: string
}

export const getSystemInfo = () => request<SystemInfo>('/system')
