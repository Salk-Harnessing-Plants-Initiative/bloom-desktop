/**
 * Loads the @prisma/client module, in development and in the packaged app.
 *
 * Main-process code must get anything it uses at run time from Prisma
 * (PrismaClient, or helpers such as Prisma.sql) through loadPrismaModule(),
 * and import '@prisma/client' only for types. A plain value import is bundled
 * as a require('@prisma/client') that runs when the app starts, and in the
 * packaged app that require fails ("Cannot find module
 * '.prisma/client/default'"), so the app never opens. ESLint enforces this.
 */

import path from 'path';
import fs from 'fs';
import { createRequire } from 'module';

export type PrismaModule = typeof import('@prisma/client');

let loaded: PrismaModule | null = null;

/**
 * The @prisma/client module, loaded on first use and then reused.
 *
 * **CRITICAL PACKAGING CONFIGURATION**
 *
 * In production, Prisma cannot be bundled inside app.asar because:
 * 1. Binary query engines cannot execute from read-only archives
 * 2. Node.js require() can't resolve dynamic paths in ASAR
 * 3. Prisma's internal path resolution breaks when bundled
 *
 * Solution: forge.config.ts uses extraResource to copy .prisma/ to Resources/
 * directory (outside ASAR). This function dynamically loads Prisma from the
 * correct location based on whether we're in development or production.
 *
 * Development: Loads from node_modules/.prisma/client/
 * Production:  Loads from process.resourcesPath/.prisma/client/
 *
 * Multiple fallback paths are checked to handle different Electron Forge
 * configurations and versions. Detailed logging helps diagnose packaging issues.
 *
 * @see {@link /docs/PACKAGING.md} for complete packaging documentation
 * @throws Error if Prisma Client cannot be found (with diagnostic paths)
 */
export function loadPrismaModule(): PrismaModule {
  if (!loaded) loaded = findPrismaModule();
  return loaded;
}

function findPrismaModule(): PrismaModule {
  const isDev = process.env.NODE_ENV === 'development';
  const isPackaged = process.resourcesPath !== undefined;

  if (isDev || !isPackaged) {
    // Development or non-Electron context (e.g., tests): normal import
    console.log(
      '[Database] Development mode - using standard @prisma/client import'
    );
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('@prisma/client');
  }

  // Production packaged app: load from Resources directory (outside asar)
  const resourcesPath = process.resourcesPath;
  console.log('[Database] Production mode - resourcesPath:', resourcesPath);

  // Try multiple possible locations
  const possiblePaths = [
    path.join(resourcesPath, '.prisma', 'client', 'index.js'),
    path.join(resourcesPath, 'node_modules', '.prisma', 'client', 'index.js'),
    path.join(
      resourcesPath,
      'app.asar.unpacked',
      'node_modules',
      '.prisma',
      'client',
      'index.js'
    ),
  ];

  let prismaPath: string | null = null;
  for (const testPath of possiblePaths) {
    console.log('[Database] Checking for Prisma at:', testPath);
    if (fs.existsSync(testPath)) {
      prismaPath = testPath;
      console.log('[Database] Found Prisma at:', prismaPath);
      break;
    }
  }

  if (!prismaPath) {
    const error = `Prisma Client not found. Tried:\n${possiblePaths.join('\n')}`;
    console.error('[Database]', error);
    throw new Error(error);
  }

  // CRITICAL: Set up module resolution for Prisma's internal requires
  // Prisma's index.js requires '@prisma/client/runtime/library.js'
  // In production, this is at Resources/client/runtime/library.js
  //
  // Solution: Create node_modules symlink structure so Node.js can resolve modules
  // When Prisma's index.js does require('@prisma/client/...'), Node.js searches
  // for node_modules directories. We create Resources/node_modules/@prisma/client
  // pointing to Resources/client so the resolution works.
  const nodeModulesDir = path.join(resourcesPath, 'node_modules');
  const prismaModuleDir = path.join(nodeModulesDir, '@prisma');
  const prismaClientSymlink = path.join(prismaModuleDir, 'client');
  const prismaClientActual = path.join(resourcesPath, 'client');

  if (!fs.existsSync(prismaClientSymlink)) {
    try {
      // Create node_modules/@prisma directories if they don't exist
      if (!fs.existsSync(prismaModuleDir)) {
        fs.mkdirSync(prismaModuleDir, { recursive: true });
        console.log('[Database] Created directory:', prismaModuleDir);
      }

      // Create symlink from node_modules/@prisma/client -> client
      fs.symlinkSync(prismaClientActual, prismaClientSymlink, 'dir');
      console.log(
        '[Database] Created symlink:',
        prismaClientSymlink,
        '->',
        prismaClientActual
      );
    } catch (error) {
      console.error('[Database] Failed to create symlink:', error);
      // Continue anyway - might still work
    }
  }

  // Use createRequire to bypass webpack's require and load from absolute path
  // This is necessary because webpack's bundled require() can't load modules
  // from paths outside the bundle.
  // IMPORTANT: Create require relative to Prisma's location, not our bundled location
  // This ensures when Prisma's index.js does require('@prisma/client/runtime/library.js'),
  // it can find it via the node_modules structure we created above.
  const nodeRequire = createRequire(prismaPath);
  return nodeRequire(prismaPath);
}
