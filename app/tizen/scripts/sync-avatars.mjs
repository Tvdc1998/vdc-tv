#!/usr/bin/env node
/**
 * Sync avatar folders from F:\profile avatars into public/avatars/
 * and generate src/data/avatars.json manifest for the Choose Avatar gallery.
 */

import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';

const SOURCE_DIR = process.env.AVATAR_SOURCE_DIR || 'F:\\profile avatars';
const root = resolve(import.meta.dirname, '..');
const publicAvatarsDir = resolve(root, 'public', 'avatars');
const manifestOut = resolve(root, 'src', 'data', 'avatars.json');
const IMAGE_RE = /\.(png|jpe?g|webp)$/i;

function formatCategoryName(folderName) {
  return folderName.replace(/_/g, ':').replace(/\s+/g, ' ').trim();
}

function main() {
  if (!existsSync(SOURCE_DIR)) {
    if (existsSync(manifestOut)) {
      console.warn(`[sync-avatars] Source folder not found (${SOURCE_DIR}); keeping existing avatars manifest.`);
      return;
    }
    mkdirSync(resolve(root, 'src', 'data'), { recursive: true });
    writeFileSync(manifestOut, JSON.stringify({ categories: [] }, null, 2));
    console.warn(`[sync-avatars] Source folder not found (${SOURCE_DIR}); wrote empty manifest.`);
    return;
  }

  rmSync(publicAvatarsDir, { recursive: true, force: true });
  mkdirSync(publicAvatarsDir, { recursive: true });
  mkdirSync(resolve(root, 'src', 'data'), { recursive: true });

  const folders = readdirSync(SOURCE_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  const categories = [];
  let totalImages = 0;

  for (const folder of folders) {
    const srcFolder = join(SOURCE_DIR, folder);
    const files = readdirSync(srcFolder, { withFileTypes: true })
      .filter((entry) => entry.isFile() && IMAGE_RE.test(extname(entry.name)))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b));

    if (!files.length) continue;

    const destFolder = join(publicAvatarsDir, folder);
    mkdirSync(destFolder, { recursive: true });

    const avatars = files.map((file) => {
      copyFileSync(join(srcFolder, file), join(destFolder, file));
      totalImages++;
      const label = file.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
      return {
        name: label,
        url: `./avatars/${encodeURIComponent(folder)}/${encodeURIComponent(file)}`,
      };
    });

    categories.push({
      id: folder,
      name: formatCategoryName(folder),
      avatars,
    });
  }

  writeFileSync(manifestOut, JSON.stringify({ categories }, null, 2));
  console.log(`[sync-avatars] Synced ${totalImages} avatars across ${categories.length} categories.`);
}

main();
