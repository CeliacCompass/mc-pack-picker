'use strict';
/**
 * Auflösung eines Packs erkennen (16x, 32x, ...).
 *
 * PvP-Packs sind Mischungen (z.B. 16x-Wolle, 128x-Schwert). In der Szene meint die
 * Angabe im Namen ("Celeste 128x") fast immer das SCHWERT – bei deinen Packs stimmt
 * Schwert-Breite und Name in 159 von 172 Fällen überein. Darum:
 *
 * 1. Angabe im Namen ("[32x]", "x16") – so hat der Ersteller es gelabelt
 * 2. Sonst: echte Pixelbreite des Diamant-/Eisenschwerts (dann Bogen, Perle)
 * 3. Sonst: bekannte Block-Texturen (Wolle, Stein, Glas ...)
 * 4. Sonst: irgendeine Block-/Item-Textur
 */
const fs = require('node:fs/promises');
const path = require('node:path');

const T = 'assets/minecraft/textures/';
const BLOCK_CANDIDATES = [
  'blocks/wool_colored_white.png', 'block/white_wool.png',
  'blocks/wool_colored_red.png', 'block/red_wool.png',
  'blocks/stone.png', 'block/stone.png',
  'blocks/glass.png', 'block/glass.png',
  'blocks/dirt.png', 'block/dirt.png',
  'blocks/planks_oak.png', 'block/oak_planks.png',
  'blocks/end_stone.png', 'block/end_stone.png',
  'blocks/obsidian.png', 'block/obsidian.png',
  'blocks/sandstone_normal.png', 'block/sandstone.png',
].map((p) => T + p);
const ITEM_CANDIDATES = [
  'items/diamond_sword.png', 'item/diamond_sword.png',
  'items/iron_sword.png', 'item/iron_sword.png',
  'items/bow_standby.png', 'item/bow.png',
  'items/ender_pearl.png', 'item/ender_pearl.png',
].map((p) => T + p);
const ANY_BLOCK = /^assets\/minecraft\/textures\/blocks?\/[^/]+\.png$/;
const ANY_ITEM = /^assets\/minecraft\/textures\/items?\/[^/]+\.png$/;

/** Breite aus dem PNG-Kopf lesen (Bytes 16–19), ohne das Bild zu dekodieren. */
function pngWidth(buf) {
  if (!buf || buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47) return null;
  const w = buf.readUInt32BE(16);
  return w > 0 && w <= 8192 ? w : null;
}

const KNOWN = [4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048];
/** Aus dem Namen: "16x", "[32x]", "8X8", "x64", "fl64x" – aber nicht "v4 X 1.14". */
function fromName(name) {
  const m = String(name).match(/(?:^|[^\d.])(\d{1,4})x(?![a-z])|(?:^|[^a-z\d])x(\d{1,4})(?![\d.])/i);
  const n = m ? Number(m[1] ?? m[2]) : NaN;
  return KNOWN.includes(n) ? n : null;
}

/**
 * @param src {names: string[] (klein, mit /), read(name) -> Buffer|null}
 * @returns {Promise<{resolution: number|null, resolutionSource: 'textur'|'name'|null}>}
 */
async function detect(src, plainName) {
  const named = fromName(plainName);
  if (named) return { resolution: named, resolutionSource: 'name' };
  const names = new Set(src.names);
  const tryList = async (list) => {
    for (const n of list) {
      if (!names.has(n)) continue;
      const w = pngWidth(await src.read(n));
      if (w >= 8) return w; // 1–4 px = absichtlich leere FPS-Textur, sagt nichts aus
    }
    return null;
  };
  const anyOf = (re) => src.names.filter((n) => re.test(n)).slice(0, 3);

  const w = (await tryList(ITEM_CANDIDATES)) ?? (await tryList(BLOCK_CANDIDATES))
    ?? (await tryList(anyOf(ANY_ITEM))) ?? (await tryList(anyOf(ANY_BLOCK)));
  return w ? { resolution: w, resolutionSource: 'textur' } : { resolution: null, resolutionSource: null };
}

/** Gleiche Schnittstelle wie withZip, aber für entpackte Ordner-Packs (ohne alles rekursiv zu lesen). */
async function folderSource(dir) {
  const names = [];
  for (const sub of ['blocks', 'block', 'items', 'item']) {
    try {
      for (const f of await fs.readdir(path.join(dir, T, sub))) names.push(`${T}${sub}/${f.toLowerCase()}`);
    } catch { /* Ordner fehlt */ }
  }
  return {
    names,
    read: async (name) => {
      const fh = await fs.open(path.join(dir, name), 'r').catch(() => null);
      if (!fh) return null;
      try {
        const buf = Buffer.alloc(24);
        await fh.read(buf, 0, 24, 0);
        return buf;
      } finally {
        await fh.close();
      }
    },
  };
}

module.exports = { detect, folderSource, pngWidth, fromName };
