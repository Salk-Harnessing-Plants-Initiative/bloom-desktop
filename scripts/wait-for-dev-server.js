/**
 * Wait until the Electron Forge dev server (`npm run start`) is ready for E2E tests.
 *
 * The tests launch `.webpack/main/index.js`, and the app loads its window from the
 * renderer dev server. CI used to sleep a fixed 30-45 s after starting the server; this
 * waits only as long as the build takes, and fails clearly if it never finishes.
 *
 * Ready means both:
 * - the main-process bundle exists (.webpack/main/index.js), and
 * - the renderer dev server answers for the app window's page with HTTP 200.
 *   webpack-dev-middleware holds a request until the bundle is built, so a 200 means
 *   the renderer is compiled.
 *
 * Usage: node scripts/wait-for-dev-server.js [timeoutSeconds]  (default 180)
 * Cross-platform (Linux, macOS, Windows), like stop-electron-forge.js.
 */

const fs = require('fs');
const http = require('http');
const path = require('path');

const MAIN_BUNDLE = path.join(process.cwd(), '.webpack', 'main', 'index.js');
// The renderer dev server's port: must match `port` in forge.config.ts's
// WebpackPlugin config (3456 on this branch). The window entry is `main_window`.
const RENDERER_URL = 'http://localhost:3456/main_window/index.html';
const POLL_INTERVAL_MS = 1000;
const REQUEST_TIMEOUT_MS = 60000;
const DEFAULT_TIMEOUT_S = 180;

const timeoutS = Number(process.argv[2]) || DEFAULT_TIMEOUT_S;
const startedAt = Date.now();
const deadline = startedAt + timeoutS * 1000;

/**
 * Resolve to what RENDERER_URL answered: an HTTP status, or the error code
 * (e.g. ECONNREFUSED) if it couldn't be reached. A request never waits past
 * the overall deadline, so the timeout given on the command line is the most
 * this script waits.
 */
function rendererStatus() {
  const timeout = Math.max(
    1000,
    Math.min(REQUEST_TIMEOUT_MS, deadline - Date.now())
  );
  return new Promise((resolve) => {
    const req = http.get(RENDERER_URL, { timeout }, (res) => {
      res.resume();
      resolve(res.statusCode || 0);
    });
    req.on('timeout', () => req.destroy(new Error('ETIMEDOUT')));
    req.on('error', (error) =>
      resolve(error.code || error.message || 'unreachable')
    );
  });
}

async function main() {
  let lastState = '';
  for (;;) {
    const mainBuilt = fs.existsSync(MAIN_BUNDLE);
    const status = mainBuilt ? await rendererStatus() : 0;
    if (mainBuilt && status === 200) {
      const seconds = Math.round((Date.now() - startedAt) / 1000);
      console.log(`✓ Dev server ready after ${seconds} s`);
      return;
    }

    const state = mainBuilt
      ? `main bundle built; ${RENDERER_URL} answered ${status}`
      : 'waiting for the main bundle';
    if (state !== lastState) {
      console.log(`… ${state}`);
      lastState = state;
    }

    if (Date.now() >= deadline) {
      console.error(
        `✗ Dev server not ready after ${timeoutS} s (${state}). Check the "npm run start" output above.`
      );
      process.exit(1);
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
}

main().catch((error) => {
  console.error(`✗ ${error instanceof Error ? error.message : error}`);
  process.exit(1);
});
