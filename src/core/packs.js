'use strict';
/**
 * The resource pack folder as a "database": find packs, validate them, read details, pick at random.
 *
 * Valid is
 *   - a .zip with "pack.mcmeta" directly in its root, or
 *   - a folder with "pack.mcmeta" directly inside it.
 * Folders without pack.mcmeta count as collection folders and are searched (Badlion supports this).
 */
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const colors = require('./colors');
const zip = require('./zip');
const resolution = require('./resolution');

const CACHE_VERSION = 6; // bump when the cached fields or texts change

const MCMETA = 'pack.mcmeta';
const ICON = 'pack.png';
const MAX_DEPTH = 4;
const CONCURRENCY = 16;

function defaultResourcepacksDir() {
  const appdata = process.env.APPDATA || require('node:os').homedir();
  return path.join(appdata, '.minecraft', 'resourcepacks');
}

const idFor = (p) => crypto.createHash('sha1').update(p).digest('hex').slice(0, 16);

/** Derive display data from the file name. */
function describeName(fileName, isZip) {
  const raw = isZip ? fileName.replace(/\.zip$/i, '') : fileName;
  const segments = colors.lstripSegments(colors.parse(raw), ' !#_');
  const plainName = segments.map((s) => s.text).join('').trim() || raw;
  return { rawName: raw, segments, plainName };
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

const NO_RES = { resolution: null, resolutionSource: null, pngCount: 0 };

// ----------------------------------------------------------------- Overlays
/**
 * Overlay = add-on pack that goes ON TOP of a full pack (only wool, only sword,
 * blockhit, sky, sounds ...). In real pack collections, full packs have ≥ ~60 images
 * and overlays 0–20. Hence the threshold of 30.
 */
const OVERLAY_MAX_PNGS = 30;

function classifyOverlay(plainName, pngCount) {
  if (/overlay/i.test(plainName)) return { isOverlay: true, overlayReason: 'name contains “Overlay”' };
  if (pngCount < OVERLAY_MAX_PNGS) {
    return {
      isOverlay: true,
      overlayReason: pngCount
        ? `only ${pngCount} ${pngCount === 1 ? 'texture' : 'textures'}`
        : 'no textures (e.g. sounds or sky)',
    };
  }
  return { isOverlay: false, overlayReason: '' };
}

const isTexturePng = (n) => n.endsWith('.png') && n !== ICON;

/** Count images in a folder pack – stops as soon as it's clear it isn't an overlay. */
async function countFolderPngs(dir, limit = OVERLAY_MAX_PNGS) {
  let count = 0;
  const queue = [dir];
  while (queue.length && count < limit) {
    let entries;
    try { entries = await fs.readdir(queue.shift(), { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const full = path.join(e.parentPath ?? e.path, e.name);
      if (e.isDirectory()) queue.push(full);
      else if (e.name.toLowerCase().endsWith('.png') && full !== path.join(dir, ICON)) count++;
    }
  }
  return count;
}

/** Open the zip once: valid? + resolution + number of images. */
async function analyzeZip(file, plainName) {
  try {
    return await zip.withZip(file, async (src) => {
      if (src.names.includes(MCMETA)) {
        return {
          valid: true, problem: '',
          pngCount: src.names.filter(isTexturePng).length,
          ...(await resolution.detect(src, plainName)),
        };
      }
      const problem = src.names.some((n) => n.endsWith('/' + MCMETA))
        ? 'pack.mcmeta is inside a subfolder of the zip'
        : 'no pack.mcmeta found';
      return { valid: false, problem, ...NO_RES };
    });
  } catch (err) {
    return { valid: false, problem: `broken zip: ${err.message}`, ...NO_RES };
  }
}

async function exists(p) {
  try { await fs.access(p); return true; } catch { return false; }
}

/** Collect candidates (files/folders) without opening zips yet. */
async function collect(dir, root, depth, recursive, out) {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isFile()) {
      const ext = path.extname(e.name).toLowerCase();
      if (ext === '.zip') out.push({ full, isZip: true });
      else if (ext === '.rar' || ext === '.7z')
        out.push({ full, isZip: true, valid: false, problem: `Minecraft can't load ${ext} archives` });
    } else if (e.isDirectory()) {
      if (await exists(path.join(full, MCMETA))) out.push({ full, isZip: false, valid: true, problem: '' });
      else if (recursive && depth < MAX_DEPTH) await collect(full, root, depth + 1, recursive, out);
    }
  }
}

/**
 * Scan the folder. `cache` (optional) is an object {path: {mtime,size,valid,problem}},
 * so unchanged zips aren't opened again on the next start.
 */
async function scan(folder, { includeSubfolders = true, cache = {} } = {}) {
  const found = [];
  await collect(folder, folder, 0, includeSubfolders, found);
  const newCache = {};

  const packs = await mapLimit(found, CONCURRENCY, async (c) => {
    let size = 0;
    let mtime = 0;
    try {
      const st = await fs.stat(c.full);
      size = c.isZip ? st.size : 0;
      mtime = st.mtimeMs;
    } catch { /* ignore */ }

    const names = describeName(path.basename(c.full), c.isZip);
    let info;
    if (c.valid === undefined) {
      // Zip: from the cache if the file is unchanged – otherwise open and analyze it
      const hit = cache[c.full];
      info = hit && hit.v === CACHE_VERSION && hit.mtime === mtime && hit.size === size
        ? hit
        : await analyzeZip(c.full, names.plainName);
      newCache[c.full] = { v: CACHE_VERSION, mtime, size, valid: info.valid, problem: info.problem,
        resolution: info.resolution, resolutionSource: info.resolutionSource, pngCount: info.pngCount };
    } else if (c.valid) {
      info = {
        valid: true, problem: '',
        pngCount: await countFolderPngs(c.full),
        ...(await resolution.detect(await resolution.folderSource(c.full), names.plainName)),
      };
    } else {
      info = { valid: false, problem: c.problem, ...NO_RES };
    }
    const { valid, problem } = info;

    const rel = path.relative(folder, c.full);
    const sub = path.dirname(rel);
    return {
      resolution: info.resolution,
      resolutionSource: info.resolutionSource,
      ...(valid ? classifyOverlay(names.plainName, info.pngCount) : { isOverlay: false, overlayReason: '' }),
      id: idFor(c.full),
      path: c.full,
      fileName: path.basename(c.full),
      relativeName: rel.split(path.sep).join('/'),
      subfolder: sub === '.' ? '' : sub.split(path.sep).join('/'),
      isZip: c.isZip,
      size,
      valid,
      problem,
      ...names,
    };
  });

  // Duplicates (same file name in several folders) only once – the less nested one wins
  packs.sort((a, b) => a.subfolder.split('/').filter(Boolean).length - b.subfolder.split('/').filter(Boolean).length);
  const seen = new Set();
  const unique = [];
  let duplicates = 0;
  for (const p of packs) {
    const key = p.fileName.toLowerCase();
    if (seen.has(key)) { duplicates++; continue; }
    seen.add(key);
    unique.push(p);
  }
  unique.sort((a, b) => a.plainName.localeCompare(b.plainName, 'en', { sensitivity: 'base' }));
  return { folder, packs: unique, duplicates, cache: newCache };
}

// --------------------------------------------------------------------- Details

const COLOR_NAME_TO_CODE = {
  black: '0', dark_blue: '1', dark_green: '2', dark_aqua: '3', dark_red: '4', dark_purple: '5',
  gold: '6', gray: '7', dark_gray: '8', blue: '9', green: 'a', aqua: 'b', red: 'c',
  light_purple: 'd', yellow: 'e', white: 'f',
};

/** The description can be a string or a JSON text component -> § string. */
function textComponentToString(comp) {
  if (typeof comp === 'string') return comp;
  if (Array.isArray(comp)) return comp.map(textComponentToString).join('');
  if (comp && typeof comp === 'object') {
    const code = COLOR_NAME_TO_CODE[comp.color];
    return (code ? `§${code}` : '') + String(comp.text ?? '') + (comp.extra || []).map(textComponentToString).join('');
  }
  return '';
}

function decode(buf) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^﻿/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(buf);
  }
}

async function readPackFiles(pack, names) {
  try {
    if (pack.isZip) return await zip.readFiles(pack.path, names);
    const out = {};
    for (const n of names) {
      try { out[n] = await fs.readFile(path.join(pack.path, n)); } catch { /* missing */ }
    }
    return out;
  } catch {
    return {};
  }
}

async function folderSize(dir) {
  let total = 0;
  for (const e of await fs.readdir(dir, { withFileTypes: true, recursive: true })) {
    if (e.isFile()) {
      try { total += (await fs.stat(path.join(e.parentPath ?? e.path, e.name))).size; } catch { /* */ }
    }
  }
  return total;
}

async function loadDetails(pack) {
  const files = await readPackFiles(pack, [MCMETA, ICON]);
  const details = { description: '', packFormat: null, icon: null, size: pack.size };
  if (files[ICON]) details.icon = `data:image/png;base64,${files[ICON].toString('base64')}`;
  if (files[MCMETA]) {
    try {
      const meta = JSON.parse(decode(files[MCMETA])).pack || {};
      details.description = textComponentToString(meta.description ?? '');
      if (Number.isInteger(meta.pack_format)) details.packFormat = meta.pack_format;
    } catch {
      details.description = '(could not read pack.mcmeta)';
    }
  }
  details.descriptionSegments = colors.parse(details.description, colors.COLOR_CODES[7]);
  return details; // folder size is expensive -> separately via packSize()
}

/** Size in bytes. For folders every file must be counted (can take ~1 s). */
async function packSize(pack) {
  return pack.isZip ? pack.size : folderSize(pack.path).catch(() => 0);
}

async function loadIcon(pack) {
  const files = await readPackFiles(pack, [ICON]);
  return files[ICON] ? `data:image/png;base64,${files[ICON].toString('base64')}` : null;
}

// ---------------------------------------------------------------------- Random

/** Picks at random – but not the same pack as in the last rounds. */
class RandomPicker {
  constructor(packs, random = Math.random) {
    this.packs = [...packs];
    this.random = random;
    this.recent = [];
    this.memory = Math.min(20, Math.floor(this.packs.length / 2));
  }

  /** @param filter optional, e.g. only certain resolutions. Returns null if nothing matches. */
  pick(filter = () => true) {
    const pool = this.packs.filter(filter);
    if (!pool.length) return null;
    let candidates = pool.filter((p) => !this.recent.includes(p.id));
    if (!candidates.length) candidates = pool;
    const choice = candidates[Math.floor(this.random() * candidates.length)];
    this.recent.push(choice.id);
    while (this.recent.length > this.memory) this.recent.shift();
    return choice;
  }
}

/** Key for the resolution filter: "16", "32", ... or "unknown". */
const resolutionKey = (pack) => (pack.resolution ? String(pack.resolution) : 'unknown');

/** Filter from the settings: empty list = all packs allowed. */
const resolutionFilter = (allowed = []) =>
  (allowed.length ? (pack) => allowed.includes(resolutionKey(pack)) : () => true);

/** All filters from the settings combined (resolution + overlays). */
const settingsFilter = ({ resolutions = [], hideOverlays = true } = {}) => {
  const res = resolutionFilter(resolutions);
  return (pack) => res(pack) && !(hideOverlays && pack.isOverlay);
};

module.exports = {
  resolutionKey, resolutionFilter, settingsFilter, classifyOverlay,
  defaultResourcepacksDir, scan, loadDetails, loadIcon, packSize, RandomPicker, describeName, textComponentToString,
};
