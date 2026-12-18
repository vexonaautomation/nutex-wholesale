import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { driveService } from './driveService.js';
import { getCatalog, publicFileIds } from './catalogService.js';
import { notFound } from '../utils/errors.js';
import { logger } from '../utils/logger.js';

// Small in-memory LRU for public images streamed from Google Drive.
// It is only a performance cache - the permanent copy lives in Drive.
const MAX_BYTES = 64 * 1024 * 1024;
const MAX_ITEM = 4 * 1024 * 1024;
const cache = new Map();
let bytes = 0;

function remember(id, entry) {
  if (entry.buffer.length > MAX_ITEM) return;
  cache.set(id, entry);
  bytes += entry.buffer.length;
  while (bytes > MAX_BYTES && cache.size) {
    const [oldest, value] = cache.entries().next().value;
    cache.delete(oldest);
    bytes -= value.buffer.length;
  }
}

async function fetchFile(fileId) {
  const hit = cache.get(fileId);
  if (hit) {
    cache.delete(fileId);
    cache.set(fileId, hit); // refresh LRU position
    return hit;
  }
  const file = await driveService.download(fileId);
  remember(fileId, file);
  return file;
}

// The brand files kept with the site: shown when the logo / size chart set in
// Settings cannot be read from Drive (deleted, or no access), so the site
// never shows a broken logo.
const BRAND_DIR = fileURLToPath(new URL('../../catalog-import/images/brand/', import.meta.url));
const BRAND_FALLBACK = {
  company_logo_file_id: { file: 'logo.png', mimeType: 'image/png' },
  size_chart_file_id: { file: 'size-chart.jpg', mimeType: 'image/jpeg' },
};
const warned = new Set();

/** Public media: only files referenced by catalog/settings (never payment proofs). */
export async function getPublicMedia(fileId) {
  const catalog = await getCatalog();
  if (!publicFileIds(catalog).has(fileId)) throw notFound('Image not found.');
  try {
    return await fetchFile(fileId);
  } catch (err) {
    const key = Object.keys(BRAND_FALLBACK).find((k) => catalog.settings[k] === fileId);
    if (!key) throw err;
    if (!warned.has(fileId)) {
      warned.add(fileId);
      logger.error(`Settings ${key} (${fileId}) cannot be read from Drive - showing the built-in file. Upload it again in Admin > Settings.`, { error: err.message });
    }
    const { file, mimeType } = BRAND_FALLBACK[key];
    return { buffer: await readFile(path.join(BRAND_DIR, file)), mimeType };
  }
}
/** Admin preview of any uploaded file (e.g. images not yet published). */
export async function getAdminMedia(fileId) {
  return fetchFile(fileId);
}
