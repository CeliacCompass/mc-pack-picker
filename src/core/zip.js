'use strict';
/**
 * Schnelles Lesen von Zip-Dateien – nur das, was wir brauchen.
 *
 * Wie ein Zip aufgebaut ist: Am ENDE der Datei steht ein Inhaltsverzeichnis
 * ("Central Directory") mit allen Dateinamen und wo sie liegen. Wir lesen also
 * nur das Ende (ein paar KB) statt der ganzen 50-MB-Datei. Das Verzeichnis lesen
 * wir in EINEM Rutsch – das ist viel schneller als Eintrag für Eintrag.
 *
 * Für Spezialfälle (Zip64, kaputte/geschützte Zips) springt yauzl als Rückfall ein.
 */
const fs = require('node:fs/promises');
const zlib = require('node:zlib');
const yauzl = require('yauzl');

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;

/** Liefert die Einträge des Zips oder null, wenn der schnelle Weg nicht geht. */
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
      // Manche unter Windows gebaute Zips speichern "assets\minecraft\..." -> vereinheitlichen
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
  if (entry.flags & 0x1) throw new Error('verschlüsselt');
  const head = Buffer.alloc(30);
  await fh.read(head, 0, 30, entry.offset);
  if (head.readUInt32LE(0) !== LOC_SIG) throw new Error('Eintrag defekt');
  const start = entry.offset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
  const data = Buffer.alloc(entry.compressedSize);
  await fh.read(data, 0, data.length, start);
  if (entry.method === 0) return data;
  if (entry.method === 8) return zlib.inflateRawSync(data);
  throw new Error(`Kompression ${entry.method} nicht unterstützt`);
}

// ------------------------------------------------------------ yauzl-Rückfall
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

// ------------------------------------------------------------ Öffentliche API

/**
 * Öffnet das Zip einmal und gibt `fn` ein kleines Objekt:
 *   { names: [klein geschriebene Pfade], read(name) -> Buffer|null }
 * So können mehrere Dateien gelesen werden, ohne das Zip mehrfach zu öffnen.
 */
async function withZip(file, fn) {
  const fh = await fs.open(file, 'r');
  try {
    let entries = null;
    try { entries = await readDirectory(fh); } catch { /* -> Rückfall */ }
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

/** Alle Dateinamen im Zip (klein geschrieben). */
async function listNames(file) {
  const fh = await fs.open(file, 'r');
  try {
    const entries = await readDirectory(fh);
    if (entries) return entries.map((e) => e.name.toLowerCase());
  } catch { /* -> Rückfall */ } finally {
    await fh.close();
  }
  return (await slowReadFiles(file, [])).names;
}

/** Liest die gewünschten Dateien (klein geschriebener Pfad im Zip). Fehlende fehlen im Ergebnis. */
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
  } catch { /* -> Rückfall */ } finally {
    await fh.close();
  }
  return (await slowReadFiles(file, wanted)).files;
}

module.exports = { listNames, readFiles, withZip };
