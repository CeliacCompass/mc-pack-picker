'use strict';
/**
 * Fast zip reading – only what we need.
 *
 * How a zip works: at the END of the file there is a table of contents
 * ("central directory") with every file name and where it is stored. So we only
 * read the end (a few KB) instead of the whole 50 MB file. We read the directory
 * in ONE go – much faster than entry by entry.
 *
 * For special cases (Zip64, broken/encrypted zips) yauzl is used as a fallback.
 */
const fs = require('node:fs/promises');
const zlib = require('node:zlib');
const yauzl = require('yauzl');

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;

/** Returns the zip's entries, or null if the fast path doesn't work. */
async function readDirectory(fh) {
  const { size } = await fh.stat();
  const tailLen = Math.min(size, 22 + 0xffff);
  const tail = Buffer.alloc(tailLen);
  await fh.read(tail, 0, tailLen, size - tailLen);

  let eocd = -1;
  for (let i = tailLen - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === EOCD_SIG) { eocd = i; break; }
  }
  if (eocd < 0) return null;
  const count = tail.readUInt16LE(eocd + 10);
  const cdSize = tail.readUInt32LE(eocd + 12);
  const cdOffset = tail.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) return null; // Zip64
  if (cdOffset + cdSize > size) return null;

  const cd = Buffer.alloc(cdSize);
  await fh.read(cd, 0, cdSize, cdOffset);
  const entries = [];
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > cd.length || cd.readUInt32LE(p) !== CEN_SIG) return null;
    const flags = cd.readUInt16LE(p + 8);
    const nameLen = cd.readUInt16LE(p + 28);
    const nameBuf = cd.subarray(p + 46, p + 46 + nameLen);
    entries.push({
      // Some zips built on Windows store "assets\minecraft\..." -> normalize
      name: nameBuf.toString(flags & 0x800 ? 'utf8' : 'latin1').replace(/\\/g, '/'),
      flags,
      method: cd.readUInt16LE(p + 10),
      compressedSize: cd.readUInt32LE(p + 20),
      offset: cd.readUInt32LE(p + 42),
    });
    p += 46 + nameLen + cd.readUInt16LE(p + 30) + cd.readUInt16LE(p + 32);
  }
  return entries;
}

async function extract(fh, entry) {
  if (entry.flags & 0x1) throw new Error('encrypted');
  const head = Buffer.alloc(30);
  await fh.read(head, 0, 30, entry.offset);
  if (head.readUInt32LE(0) !== LOC_SIG) throw new Error('broken entry');
  const start = entry.offset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
  const data = Buffer.alloc(entry.compressedSize);
  await fh.read(data, 0, data.length, start);
  if (entry.method === 0) return data;
  if (entry.method === 8) return zlib.inflateRawSync(data);
  throw new Error(`compression method ${entry.method} not supported`);
}

// ------------------------------------------------------------ yauzl fallback
const yOpen = (file) =>
  new Promise((resolve, reject) =>
    yauzl.open(file, { lazyEntries: true, autoClose: false, strictFileNames: false },
      (err, zf) => (err ? reject(err) : resolve(zf))));

async function slowReadFiles(file, wanted) {
  const zf = await yOpen(file);
  const out = {};
  const names = [];
  try {
    await new Promise((resolve, reject) => {
      zf.on('error', reject);
      zf.on('end', resolve);
      zf.on('entry', (entry) => {
        const name = entry.fileName.toLowerCase().replace(/\\/g, '/');
        names.push(name);
        if (!wanted.includes(name) || out[name]) return zf.readEntry();
        zf.openReadStream(entry, (err, stream) => {
          if (err) return reject(err);
          const chunks = [];
          stream.on('data', (c) => chunks.push(c));
          stream.on('error', reject);
          stream.on('end', () => { out[name] = Buffer.concat(chunks); zf.readEntry(); });
        });
      });
      zf.readEntry();
    });
  } finally {
    zf.close();
  }
  return { names, files: out };
}

// ------------------------------------------------------------ Public API

/**
 * Opens the zip once and passes `fn` a small object:
 *   { names: [lowercase paths], read(name) -> Buffer|null }
 * This way several files can be read without opening the zip multiple times.
 */
async function withZip(file, fn) {
  const fh = await fs.open(file, 'r');
  try {
    let entries = null;
    try { entries = await readDirectory(fh); } catch { /* -> fallback */ }
    if (entries) {
      const map = new Map();
      for (const e of entries) {
        const key = e.name.toLowerCase();
        if (!map.has(key)) map.set(key, e);
      }
      return await fn({
        names: [...map.keys()],
        read: async (name) => (map.has(name) ? extract(fh, map.get(name)).catch(() => null) : null),
      });
    }
  } finally {
    await fh.close();
  }
  const { names } = await slowReadFiles(file, []);
  return fn({ names, read: async (name) => (await slowReadFiles(file, [name])).files[name] ?? null });
}

/** All file names in the zip (lowercase). */
async function listNames(file) {
  const fh = await fs.open(file, 'r');
  try {
    const entries = await readDirectory(fh);
    if (entries) return entries.map((e) => e.name.toLowerCase());
  } catch { /* -> fallback */ } finally {
    await fh.close();
  }
  return (await slowReadFiles(file, [])).names;
}

/** Reads the requested files (lowercase path in the zip). Missing ones are left out of the result. */
async function readFiles(file, wanted) {
  const fh = await fs.open(file, 'r');
  try {
    const entries = await readDirectory(fh);
    if (entries) {
      const out = {};
      for (const w of wanted) {
        const entry = entries.find((e) => e.name.toLowerCase() === w);
        if (entry) out[w] = await extract(fh, entry);
      }
      return out;
    }
  } catch { /* -> fallback */ } finally {
    await fh.close();
  }
  return (await slowReadFiles(file, wanted)).files;
}

module.exports = { listNames, readFiles, withZip };
