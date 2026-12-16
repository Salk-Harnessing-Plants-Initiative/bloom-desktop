/**
 * Reading the station's `.env` for Machine Configuration (#532). A missing file is a
 * first run, and the defaults form is right. A file that exists but can't be read is
 * different: showing defaults there lets Save write them over the real settings. So
 * `config:get` reports it, and `config:set` refuses to save over it.
 */

import * as fs from 'fs';
import { getDefaultConfig, loadEnvConfig } from './config-store';
import { toRendererConfig } from './config-password';
import type { RendererConfigResponse } from './config-password';

/** Why `.env` couldn't be read, or null when it was read or doesn't exist yet. */
export function envFileReadError(envPath: string): string | null {
  try {
    fs.readFileSync(envPath, 'utf-8');
    return null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
    return error instanceof Error ? error.message : 'Unknown error';
  }
}

/** The message shown when `.env` exists but can't be read. */
export function configLoadErrorMessage(
  envPath: string,
  reason: string
): string {
  return `Couldn't read the machine configuration (${envPath}): ${reason}`;
}

/**
 * `config:get`'s answer. When `.env` can't be read it carries `loadError`, and the
 * config is the defaults; `loadEnvConfig` isn't called, so nothing is written.
 */
export function getRendererConfig(envPath: string): RendererConfigResponse {
  const reason = envFileReadError(envPath);
  if (reason !== null) {
    console.error('[Config]', configLoadErrorMessage(envPath, reason));
    // An existing .env without SCANNER_MODE is CylinderScan (see loadEnvConfig), so
    // other pages that read the mode behave as they did before.
    return {
      ...toRendererConfig({
        ...getDefaultConfig(),
        scanner_mode: 'cylinderscan',
      }),
      loadError: configLoadErrorMessage(envPath, reason),
    };
  }
  return toRendererConfig(loadEnvConfig(envPath));
}

/**
 * `config:set`'s answer when `.env` exists but can't be read, so nothing is saved
 * over it; null when saving can go ahead.
 */
export function saveRefusedForUnreadableEnv(
  envPath: string
): { success: false; errors: { general: string } } | null {
  const reason = envFileReadError(envPath);
  if (reason === null) return null;
  return {
    success: false,
    errors: { general: configLoadErrorMessage(envPath, reason) },
  };
}
