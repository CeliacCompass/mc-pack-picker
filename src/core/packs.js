'use strict';
/**
 * Der Resourcepack-Ordner als "Datenbank": Packs finden, prüfen, Details lesen, zufällig wählen.
 *
 * Gültig ist
 *   - eine .zip mit "pack.mcmeta" direkt im Hauptverzeichnis, oder
 *   - ein Ordner mit "pack.mcmeta" direkt darin.
 * Ordner ohne pack.mcmeta gelten als Sammel-Ordner und werden durchsucht (Badlion kann das).
 */
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const colors = require('./colors');
const zip = require('./zip');
const resolution = require('./resolution');

const CACHE_VERSION = 5; // erhöhen, wenn sich die gespeicherten Felder ändern

const MCMETA = 'pack.mcmeta';
const ICON = 'pack.png';
const MAX_DEPTH = 4;
const CONCURRENCY = 16;

function defaultResourcepacksDir() {
  const appdata = process.env.APPDATA || require('node:os').homedir();
  return path.join(appdata, '.minecraft', 'resourcepacks');
}

const idFor = (p) => crypto.createHash('sha1').update(p).digest('hex').slice(0, 16);

/** Anzeigedaten aus dem Dateinamen ableiten. */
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
 * Overlay = Zusatz-Pack, das man ÜBER ein richtiges Pack legt (nur Wolle, nur Schwert,
 * Blockhit, Himmel, Sounds ...). Bei deinen Packs: komplette Packs haben ≥ ~60 Bilder,
 * Overlays 0–20. Grenze daher bei 30.
 */
const OVERLAY_MAX_PNGS = 30;

function classifyOverlay(plainName, pngCount) {
  if (/overlay/i.test(plainName)) return { isOverlay: true, overlayReason: 'Name enthält „Overlay“' };
  if (pngCount < OVERLAY_MAX_PNGS) {
    return {
      isOverlay: true,
      overlayReason: pngCount
        ? `nur ${pngCount} ${pngCount === 1 ? 'Textur' : 'Texturen'}`
        : 'keine Texturen (z.B. Sounds oder Himmel)',
    };
  }
  return { isOverlay: false, overlayReason: '' };
}

const isTexturePng = (n) => n.endsWith('.png') && n !== ICON;

/** Bilder in einem Ordner-Pack zählen – bricht ab, sobald klar ist, dass es kein Overlay ist. */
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

/** Zip einmal öffnen: gültig? + Auflösung + Anzahl Bilder. */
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
        ? 'pack.mcmeta liegt in einem Unterordner des Zips'
        : 'keine pack.mcmeta gefunden';
      return { valid: false, problem, ...NO_RES };
    });
  } catch (err) {
    return { valid: false, problem: `Zip defekt: ${err.message}`, ...NO_RES };
  }
}

async function exists(p) {
  try { await fs.access(p); return true; } catch { return false; }
}

/** Sammelt Kandidaten (Dateien/Ordner), ohne Zips schon zu öffnen. */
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
        out.push({ full, isZip: true, valid: false, problem: `${ext}-Archive kann Minecraft nicht laden` });
    } else if (e.isDirectory()) {
      if (await exists(path.join(full, MCMETA))) out.push({ full, isZip: false, valid: true, problem: '' });
      else if (recursive && depth < MAX_DEPTH) await collect(full, root, depth + 1, recursive, out);
    }
  }
}

/**
 * Scannt den Ordner. `cache` (optional) ist ein Objekt {pfad: {mtime,size,valid,problem}},
 * damit unveränderte Zips beim nächsten Start nicht erneut geöffnet werden.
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
    } catch { /* ignorieren */ }

    const names = describeName(path.basename(c.full), c.isZip);
    let info;
    if (c.valid === undefined) {
      // Zip: aus dem Cache, wenn Datei unverändert – sonst öffnen und analysieren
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

  // Duplikate (gleicher Dateiname in mehreren Ordnern) nur einmal – weniger tief verschachtelt gewinnt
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
  unique.sort((a, b) => a.plainName.localeCompare(b.plainName, 'de', { sensitivity: 'base' }));
  return { folder, packs: unique, duplicates, cache: newCache };
}

// --------------------------------------------------------------------- Details

const COLOR_NAME_TO_CODE = {
  black: '0', dark_blue: '1', dark_green: '2', dark_aqua: '3', dark_red: '4', dark_purple: '5',
  gold: '6', gray: '7', dark_gray: '8', blue: '9', green: 'a', aqua: 'b', red: 'c',
  light_purple: 'd', yellow: 'e', white: 'f',
};

/** Beschreibung kann ein String oder eine JSON-Textkomponente sein -> §-String. */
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
      try { out[n] = await fs.readFile(path.join(pack.path, n)); } catch { /* fehlt */ }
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
      details.description = '(pack.mcmeta konnte nicht gelesen werden)';
    }
  }
  details.descriptionSegments = colors.parse(details.description, colors.COLOR_CODES[7]);
  return details; // Ordner-Grösse ist teuer -> separat über packSize()
}

/** Grösse in Bytes. Bei Ordnern müssen alle Dateien gezählt werden (kann ~1 s dauern). */
async function packSize(pack) {
  return pack.isZip ? pack.size : folderSize(pack.path).catch(() => 0);
}

async function loadIcon(pack) {
  const files = await readPackFiles(pack, [ICON]);
  return files[ICON] ? `data:image/png;base64,${files[ICON].toString('base64')}` : null;
}

// ---------------------------------------------------------------------- Zufall

/** Wählt zufällig – aber nicht dasselbe Pack wie in den letzten Runden. */
class RandomPicker {
  constructor(packs, random = Math.random) {
    this.packs = [...packs];
    this.random = random;
    this.recent = [];
    this.memory = Math.min(20, Math.floor(this.packs.length / 2));
  }

  /** @param filter optional, z.B. nur bestimmte Auflösungen. Gibt null zurück, wenn nichts passt. */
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

/** Schlüssel für den Auflösungs-Filter: "16", "32", ... oder "unknown". */
const resolutionKey = (pack) => (pack.resolution ? String(pack.resolution) : 'unknown');

/** Filter aus den Einstellungen: leere Liste = alle Packs erlaubt. */
const resolutionFilter = (allowed = []) =>
  (allowed.length ? (pack) => allowed.includes(resolutionKey(pack)) : () => true);

/** Alle Filter aus den Einstellungen kombiniert (Auflösung + Overlays). */
const settingsFilter = ({ resolutions = [], hideOverlays = true } = {}) => {
  const res = resolutionFilter(resolutions);
  return (pack) => res(pack) && !(hideOverlays && pack.isOverlay);
};

module.exports = {
  resolutionKey, resolutionFilter, settingsFilter, classifyOverlay,
  defaultResourcepacksDir, scan, loadDetails, loadIcon, packSize, RandomPicker, describeName, textComponentToString,
};
