import { request } from './client'

// ─── Profiles ───────────────────────────────────────────────────────────────

export interface Profile {
  name: string;
  sourceFolders: string[];
  recursive: boolean;
  replaceFile: boolean;
  outputFolder?: string;
  outputFormat: string;
  cacheFolder: string;
  maxWidth: number;
  maxHeight: number;
  downscaleToMax: boolean;
  renameFiles: boolean;
  removeHDR: boolean;
  nvencPreset: string;
  cqValue: number;
  log: boolean;
  priority: number;
  minSizeReduction: number;
}

export const getProfiles = () => request<Profile[]>('/profiles');

// ─── Config ────────────────────────────────────────────────────────────────

export interface GlobalConfig {
  webui: boolean;
  webuiPort: number;
  webuiUsername: string;
  webuiPassword: string;
  localAllow: boolean;
  pauseOnStartup: boolean;
  workers: number;
  rescanIntervalHours: number;
}

export interface ConfigPayload {
  global: GlobalConfig;
  profiles: Profile[];
}

export interface ConfigValidationResult {
  valid: boolean;
  globalErrors: string[];
  profileErrors: Record<string, string[]>;
}

export const getConfig = () => request<ConfigPayload>('/config');
export const saveFullConfig = (config: ConfigPayload) =>
  request<{ ok: boolean }>('/config', {
    method: 'PUT',
    body: JSON.stringify(config),
  });
export const validateConfigApi = (config: ConfigPayload) =>
  request<ConfigValidationResult>('/config/validate', {
    method: 'POST',
    body: JSON.stringify(config),
  });
export const updateGlobalConfig = (global: GlobalConfig) =>
  request<{ ok: boolean }>('/config/global', {
    method: 'PUT',
    body: JSON.stringify(global),
  });
export const createProfile = (profile: Profile) =>
  request<{ ok: boolean }>('/profiles', {
    method: 'POST',
    body: JSON.stringify(profile),
  });
export const updateProfile = (name: string, profile: Profile) =>
  request<{ ok: boolean }>(`/profiles/${encodeURIComponent(name)}`, {
    method: 'PUT',
    body: JSON.stringify(profile),
  });
export const deleteProfile = (name: string) =>
  request<{ ok: boolean }>(`/profiles/${encodeURIComponent(name)}`, {
    method: 'DELETE',
  });
