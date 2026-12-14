#!/usr/bin/env node
/**
 * Build the web app and sync dist/ into a Tizen Studio workspace project (VDCTV)
 * without overwriting existing config.xml or icon.png in the target project.
 *
 * Usage:
 *   npm run sync:tizen
 *   npm run sync:tizen -- --target "C:\Users\<user>\workspace\VDCTV"
 *
 * Also reads TIZEN_WORKSPACE_DIR from the environment.
 */

import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve(import.meta.dirname, '..');
const distDir = resolve(root, 'dist');
const args = process.argv.slice(2);
const skipBuild = args.includes('--skip-build');
const PRESERVE_ROOT_FILES = new Set(['config.xml', 'icon.png']);

function argValue(flags) {
  for (let i = 0; i < args.length; i++) {
    if (flags.includes(args[i]) && args[i + 1]) return args[i + 1];
  }
  return '';
}

function resolveTargetDir() {
  const explicit = argValue(['--target', '-t']) || process.env.TIZEN_WORKSPACE_DIR;
  if (explicit) return resolve(explicit);

  const candidates = [
    join(homedir(), 'workspace', 'VDCTV'),
    join(homedir(), 'tizen-studio-workspace', 'VDCTV'),
  ];
  for (const dir of candidates) {
    if (existsSync(dir)) return dir;
  }
  return candidates[0];
}

function runBuild() {
  const res = spawnSync('npm', ['run', 'build'], {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (res.error) throw res.error;
  if (res.status !== 0) process.exit(res.status ?? 1);
}

function syncDistToTarget(targetDir) {
  if (!existsSync(distDir)) {
    throw new Error('Missing dist/ directory. Run npm run build first.');
  }
  mkdirSync(targetDir, { recursive: true });

  // Remove stale hashed assets/avatars before copying fresh build output.
  for (const dirName of ['assets', 'avatars']) {
    const targetSub = join(targetDir, dirName);
    if (existsSync(targetSub)) {
      rmSync(targetSub, { recursive: true, force: true });
    }
  }

  let copied = 0;
  let preserved = 0;
  for (const entry of readdirSync(distDir, { withFileTypes: true })) {
    const srcPath = join(distDir, entry.name);
    const destPath = join(targetDir, entry.name);

    if (PRESERVE_ROOT_FILES.has(entry.name) && existsSync(destPath)) {
      preserved++;
      continue;
    }

    cpSync(srcPath, destPath, { recursive: true, force: true });
    copied++;
  }

  console.log(`[sync:tizen] Synced ${copied} top-level entries to ${targetDir} (preserved ${preserved} existing root files).`);
}

if (!skipBuild) {
  runBuild();
}
const targetDir = resolveTargetDir();
syncDistToTarget(targetDir);
