#!/usr/bin/env node
/**
 * Build, verify, and package the Samsung Tizen TV widget (.wgt).
 *
 * Usage:
 *   node scripts/tizen-package.mjs [--verify-only] [--profile <name>]
 *
 * Reads TIZEN_PROFILE from the environment when --profile / -s is omitted.
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve(import.meta.dirname, '..');
const distDir = resolve(root, 'dist');
const args = process.argv.slice(2);
const verifyOnly = args.includes('--verify-only');

function argValue(flags) {
  for (let i = 0; i < args.length; i++) {
    if (flags.includes(args[i]) && args[i + 1]) return args[i + 1];
  }
  return '';
}

function run(cmd, cmdArgs) {
  const res = spawnSync(cmd, cmdArgs, {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (res.error) throw res.error;
  if (res.status !== 0) process.exit(res.status ?? 1);
}

function verifyDist() {
  const indexPath = resolve(distDir, 'index.html');
  const configPath = resolve(distDir, 'config.xml');

  if (!existsSync(indexPath)) {
    throw new Error('Missing dist/index.html. Run npm run build first.');
  }
  if (!existsSync(configPath)) {
    throw new Error('Missing dist/config.xml. Ensure public/config.xml exists.');
  }

  const indexHtml = readFileSync(indexPath, 'utf8');
  if (/\b(?:src|href)=["']\/(?!\/)/i.test(indexHtml)) {
    throw new Error('dist/index.html contains root-absolute asset paths; Vite base must be "./".');
  }

  const configXml = readFileSync(configPath, 'utf8');
  const requiredTokens = [
    '<tizen:application',
    '<tizen:profile name="tv-samsung"',
    'http://tizen.org/privilege/internet',
    'http://tizen.org/privilege/tv.inputdevice',
    '<access origin="*" subdomains="true"',
  ];
  for (const token of requiredTokens) {
    if (!configXml.includes(token)) {
      throw new Error(`dist/config.xml is missing required Tizen TV entry: ${token}`);
    }
  }

  const iconMatch = configXml.match(/<icon\s+src=["']([^"']+)["']/i);
  if (!iconMatch) {
    throw new Error('dist/config.xml is missing an <icon src="..."/> entry.');
  }
  const iconPath = resolve(distDir, iconMatch[1]);
  if (!existsSync(iconPath)) {
    throw new Error(`dist/config.xml references icon "${iconMatch[1]}", which is missing in dist/.`);
  }

  console.log('Verified dist/index.html (relative ./ asset paths) and dist/config.xml (Tizen TV schema + icon).');
}

console.log('Building production bundle...');
run('npm', ['run', 'build']);
verifyDist();

if (verifyOnly) {
  console.log('Ready for Tizen packaging:');
  console.log('  tizen package -t wgt -s <YOUR_PROFILE> -- dist');
  console.log('  tizen install -n VDCTV.wgt -t <TARGET_NAME>');
  process.exit(0);
}

const profile = argValue(['--profile', '-s']) || process.env.TIZEN_PROFILE || '';
if (!profile) {
  console.error('Missing Tizen certificate profile. Set TIZEN_PROFILE or pass --profile <name>.');
  process.exit(1);
}

console.log(`Packaging signed .wgt with profile "${profile}"...`);
run('tizen', ['package', '-t', 'wgt', '-s', profile, '--', 'dist']);
console.log('Package complete. Install on TV/emulator with: tizen install -n VDCTV.wgt -t <TARGET_NAME>');
