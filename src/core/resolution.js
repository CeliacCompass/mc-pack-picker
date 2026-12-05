'use strict';
/**
 * Detect a pack's resolution (16x, 32x, ...).
 *
 * PvP packs are mixes (e.g. 16x wool, 128x sword). In the community the number in the
 * name ("Celeste 128x") almost always refers to the SWORD – in a real collection of
 * 172 packs, sword width and name matched in 159 cases. Therefore:
 *
 * 1. Number in the name ("[32x]", "x16") – that's how the creator labeled it
 * 2. Otherwise: actual pixel width of the diamond/iron sword (then bow, pearl)
 * 3. Otherwise: well-known block textures (wool, stone, glass ...)
 * 4. Otherwise: any block/item texture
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

/** Read the width from the PNG header (bytes 16–19) without decoding the image. */
function pngWidth(buf) {
  if (!buf || buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47) return null;
  const w = buf.readUInt32BE(16);
  return w > 0 && w <= 8192 ? w : null;
}

const KNOWN = [4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048];
/** From the name: "16x", "[32x]", "8X8", "x64", "fl64x" – but not "v4 X 1.14". */
function fromName(name) {
  const m = String(name).match(/(?:^|[^\d.])(\d{1,4})x(?![a-z])|(?:^|[^a-z\d])x(\d{1,4})(?![\d.])/i);
  const n = m ? Number(m[1] ?? m[2]) : NaN;
  return KNOWN.includes(n) ? n : null;
}

/**
 * @param src {names: string[] (lowercase, with /), read(name) -> Buffer|null}
 * @returns {Promise<{resolution: number|null, resolutionSource: 'texture'|'name'|null}>}
 */
async function detect(src, plainName) {
  const named = fromName(plainName);
  if (named) return { resolution: named, resolutionSource: 'name' };
  const names = new Set(src.names);
  const tryList = async (list) => {
    for (const n of list) {
      if (!names.has(n)) continue;
      const w = pngWidth(await src.read(n));
      if (w >= 8) return w; // 1–4 px = intentionally empty FPS texture, means nothing
    }
    return null;
  };
  const anyOf = (re) => src.names.filter((n) => re.test(n)).slice(0, 3);

  const w = (await tryList(ITEM_CANDIDATES)) ?? (await tryList(BLOCK_CANDIDATES))
    ?? (await tryList(anyOf(ANY_ITEM))) ?? (await tryList(anyOf(ANY_BLOCK)));
  return w ? { resolution: w, resolutionSource: 'texture' } : { resolution: null, resolutionSource: null };
}

/** Same interface as withZip, but for unpacked folder packs (without reading everything recursively). */
async function folderSource(dir) {
  const names = [];
  for (const sub of ['blocks', 'block', 'items', 'item']) {
    try {
      for (const f of await fs.readdir(path.join(dir, T, sub))) names.push(`${T}${sub}/${f.toLowerCase()}`);
    } catch { /* folder missing */ }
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
