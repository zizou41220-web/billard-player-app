#!/usr/bin/env node
/**
 * Zero-dependency unit test runner for MonClubBillard pure-TS tournament engine modules.
 * Compatible with Node 20, 22 & 24 on Windows, macOS & Linux.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, '.test-dist');
const tscBin = path.join(rootDir, 'node_modules', 'typescript', 'bin', 'tsc');

const sourceFiles = [
  'src/types.ts',
  'src/utils/handicap.ts',
  'src/utils/rules.ts',
  'src/utils/bracket.ts',
  'src/utils/doubleBracket.ts',
  'src/utils/qualifiers.ts',
  'src/utils/playerStats.ts',
  'src/utils/matchInsights.ts',
  'src/utils/matchScheduler.ts'
].map((rel) => path.join(rootDir, rel));

let exitCode = 1;

try {
  if (existsSync(outDir)) {
    rmSync(outDir, { recursive: true, force: true });
  }
  mkdirSync(outDir, { recursive: true });

  const compileRes = spawnSync(
    process.execPath,
    [
      tscBin,
      '--outDir', outDir,
      '--rootDir', path.join(rootDir, 'src'),
      '--module', 'commonjs',
      '--moduleResolution', 'node',
      '--target', 'ES2020',
      '--esModuleInterop',
      '--skipLibCheck',
      '--noEmit', 'false',
      ...sourceFiles
    ],
    { cwd: rootDir, stdio: 'inherit' }
  );

  if (compileRes.status !== 0) {
    console.error('[run-tests] TypeScript compilation failed.');
    exitCode = compileRes.status ?? 1;
  } else {
    // Ensure Node treats compiled .js files inside .test-dist as CommonJS even though root package.json is "type": "module"
    writeFileSync(path.join(outDir, 'package.json'), JSON.stringify({ type: 'commonjs' }, null, 2));

    const testRes = spawnSync(
      process.execPath,
      ['--test', path.join(rootDir, 'tests', 'tournamentEngine.test.mjs')],
      { cwd: rootDir, stdio: 'inherit' }
    );
    exitCode = testRes.status ?? 1;
  }
} finally {
  try {
    if (existsSync(outDir)) {
      rmSync(outDir, { recursive: true, force: true });
    }
  } catch (cleanupErr) {
    console.warn('[run-tests] Warning cleaning .test-dist:', cleanupErr);
  }
}

process.exit(exitCode);
