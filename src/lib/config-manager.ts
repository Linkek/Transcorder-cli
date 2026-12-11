import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { logger } from './logger.js';
import { CONFIG_PATH, loadProfiles, loadGlobalConfig, clearCachedConfig, validateProfile } from './profiles.js';
import type { GlobalConfig, Profile, ConfigValidationResult } from '../types/index.js';
import { DEFAULT_GLOBAL_CONFIG } from '../types/index.js';

const configEvents = new EventEmitter();

/**
 * Validate global config fields.
 */
export function validateGlobalConfig(config: Partial<GlobalConfig>): string[] {
  const errors: string[] = [];

  if (config.webuiPort !== undefined) {
    if (typeof config.webuiPort !== 'number' || config.webuiPort < 1 || config.webuiPort > 65535) {
      errors.push('webuiPort must be a number between 1 and 65535');
    }
  }
  if (config.workers !== undefined) {
    if (typeof config.workers !== 'number' || config.workers < 1 || config.workers > 16) {
      errors.push('workers must be a number between 1 and 16');
    }
  }
  if (config.rescanIntervalHours !== undefined) {
    if (typeof config.rescanIntervalHours !== 'number' || config.rescanIntervalHours < 0) {
      errors.push('rescanIntervalHours must be a non-negative number');
    }
  }
  if (config.webuiUsername !== undefined) {
    if (typeof config.webuiUsername !== 'string' || config.webuiUsername.length === 0) {
      errors.push('webuiUsername must be a non-empty string');
    }
  }
  if (config.webuiPassword !== undefined) {
    if (typeof config.webuiPassword !== 'string' || config.webuiPassword.length === 0) {
      errors.push('webuiPassword must be a non-empty string');
    }
  }
  if (config.webui !== undefined && typeof config.webui !== 'boolean') {
    errors.push('webui must be a boolean');
  }
  if (config.localAllow !== undefined && typeof config.localAllow !== 'boolean') {
    errors.push('localAllow must be a boolean');
  }
  if (config.pauseOnStartup !== undefined && typeof config.pauseOnStartup !== 'boolean') {
    errors.push('pauseOnStartup must be a boolean');
  }

  return errors;
}

/**
 * Validate the full config (global + all profiles) without saving.
 */
export function validateConfig(global: Partial<GlobalConfig>, profiles: Profile[]): ConfigValidationResult {
  const globalErrors = validateGlobalConfig(global);
  const profileErrors: Record<string, string[]> = {};
  let valid = globalErrors.length === 0;

  for (const profile of profiles) {
    // Normalize sourceFolders for validation
    if (typeof profile.sourceFolders === 'string') {
      profile.sourceFolders = [profile.sourceFolders];
    }
    const errors = validateProfile(profile);
    if (errors.length > 0) {
      profileErrors[profile.name || '(unnamed)'] = errors;
      valid = false;
    }
  }

  // Check for duplicate profile names
  const names = profiles.map(p => p.name).filter(Boolean);
  const dupes = names.filter((n, i) => names.indexOf(n) !== i);
  if (dupes.length > 0) {
    globalErrors.push(`Duplicate profile names: ${[...new Set(dupes)].join(', ')}`);
    valid = false;
  }

  return { valid, globalErrors, profileErrors };
}

/**
 * Save the full config (global + profiles) to disk atomically.
 * Validates before writing. Returns validation result.
 */
export function saveConfig(global: GlobalConfig, profiles: Profile[]): ConfigValidationResult {
  const validation = validateConfig(global, profiles);
  if (!validation.valid) {
    return validation;
  }

  const configData = { global, profiles };
  const json = JSON.stringify(configData, null, 2) + '\n';

  // Atomic write: write to temp file then rename
  const tmpPath = CONFIG_PATH + '.tmp';
  const configDir = path.dirname(CONFIG_PATH);
  if (!fs.existsSync(configDir)) {
    fs.mkdirSync(configDir, { recursive: true });
  }

  fs.writeFileSync(tmpPath, json, 'utf-8');
  fs.renameSync(tmpPath, CONFIG_PATH);

  logger.info('Config saved to disk');

  // Invalidate caches and notify subscribers
  clearCachedConfig();
  configEvents.emit('change', global, profiles);

  return validation;
}

/**
 * Reload config from disk, invalidating caches.
 */
export function reloadConfig(): { global: GlobalConfig; profiles: Profile[] } {
  clearCachedConfig();
  const profiles = loadProfiles();
  const global = loadGlobalConfig();
  return { global, profiles };
}

/**
 * Subscribe to config change events.
 * Returns an unsubscribe function.
 */
export function onConfigChange(callback: (global: GlobalConfig, profiles: Profile[]) => void): () => void {
  configEvents.on('change', callback);
  return () => {
    configEvents.off('change', callback);
  };
}
