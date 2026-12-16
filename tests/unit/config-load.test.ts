// @vitest-environment node
/**
 * Machine Configuration must not offer defaults over a .env that exists but can't be
 * read (#532). A missing .env is a first run and still gets the defaults.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  configLoadErrorMessage,
  envFileReadError,
  getRendererConfig,
  saveRefusedForUnreadableEnv,
} from '../../src/main/config-load';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bloom-config-load-'));

/** A path that exists but can't be read as a file, on every OS: a directory. */
function unreadableEnv(): string {
  const envPath = path.join(tmp(), '.env');
  fs.mkdirSync(envPath);
  return envPath;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('envFileReadError (#532)', () => {
  it('is null when .env does not exist (first run)', () => {
    expect(envFileReadError(path.join(tmp(), '.env'))).toBeNull();
  });

  it('is null when .env can be read', () => {
    const envPath = path.join(tmp(), '.env');
    fs.writeFileSync(envPath, 'SCANNER_NAME=PC2\n');
    expect(envFileReadError(envPath)).toBeNull();
  });

  it('gives the reason when .env exists but cannot be read', () => {
    expect(envFileReadError(unreadableEnv())).toMatch(/\S/);
  });
});

describe('getRendererConfig (#532)', () => {
  it('returns the defaults with no error on a first run', () => {
    const result = getRendererConfig(path.join(tmp(), '.env'));
    expect(result.loadError).toBeUndefined();
    expect(result.config.scanner_name).toBe('');
  });

  it("returns the file's values with no error when .env can be read", () => {
    const envPath = path.join(tmp(), '.env');
    fs.writeFileSync(
      envPath,
      'SCANNER_MODE=cylinderscan\nSCANNER_NAME=PC2\nBLOOM_SCANNER_PASSWORD=secret\n'
    );
    const result = getRendererConfig(envPath);
    expect(result.loadError).toBeUndefined();
    expect(result.config.scanner_name).toBe('PC2');
    expect(result.config.bloom_scanner_password).toBe('');
    expect(result.hasCredentials).toBe(true);
  });

  it('reports a load error naming the path when .env cannot be read, and writes nothing', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const envPath = unreadableEnv();
    // loadEnvConfig's only write is the legacy config.json migration, which saves over
    // .env and deletes config.json. Give it something to migrate, so calling it fails here.
    const legacyConfigPath = path.join(path.dirname(envPath), 'config.json');
    fs.writeFileSync(
      legacyConfigPath,
      JSON.stringify({ scanner_name: 'Legacy' })
    );
    const before = fs.readdirSync(path.dirname(envPath));

    const result = getRendererConfig(envPath);

    expect(result.loadError).toBe(
      configLoadErrorMessage(envPath, envFileReadError(envPath) as string)
    );
    expect(result.loadError).toContain(envPath);
    expect(result.hasCredentials).toBe(false);
    expect(result.config.scanner_mode).toBe('cylinderscan');
    expect(fs.readdirSync(path.dirname(envPath))).toEqual(before);
    expect(fs.statSync(envPath).isDirectory()).toBe(true);
    expect(fs.existsSync(legacyConfigPath)).toBe(true);
  });
});

describe('saveRefusedForUnreadableEnv (#532)', () => {
  it('lets a save go ahead when .env is missing or readable', () => {
    const missing = path.join(tmp(), '.env');
    const readable = path.join(tmp(), '.env');
    fs.writeFileSync(readable, 'SCANNER_NAME=PC2\n');

    expect(saveRefusedForUnreadableEnv(missing)).toBeNull();
    expect(saveRefusedForUnreadableEnv(readable)).toBeNull();
  });

  it('refuses a save over a .env that cannot be read, naming the file', () => {
    const envPath = unreadableEnv();

    const refused = saveRefusedForUnreadableEnv(envPath);

    expect(refused?.success).toBe(false);
    expect(refused?.errors.general).toContain(envPath);
    expect(refused?.errors.general).toMatch(
      /^Couldn't read the machine configuration/
    );
  });
});
