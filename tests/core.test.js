'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const colors = require('../src/core/colors');
const packs = require('../src/core/packs');

// --- Mini zip writer ("stored" only, enough for tests) ---
function crc32(buf) {
  let c, crc = 0xffffffff;
  for (const b of buf) {
    c = (crc ^ b) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function makeZip(file, entries) {
  const locals = []; const centrals = []; let offset = 0;
  for (const [name, content] of Object.entries(entries)) {
    const data = Buffer.from(content); const n = Buffer.from(name); const crc = crc32(data);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(n.length, 28);
    ch.writeUInt32LE(offset, 42);
    locals.push(lh, n, data); centrals.push(ch, n); offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(centrals.length / 2, 8); end.writeUInt16LE(centrals.length / 2, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  fs.writeFileSync(file, Buffer.concat([...locals, cd, end]));
}
void zlib;

test('color codes are split into segments', () => {
  const segs = colors.parse('§bDewier §7[§e70k§7]');
  assert.deepEqual(segs.map((s) => s.text), ['Dewier ', '[', '70k', ']']);
  assert.equal(segs[0].color, '#55FFFF');
});
test('color code resets bold, uppercase codes work', () => {
  const segs = colors.parse('§c§lFett§9Normal');
  assert.equal(segs[0].bold, true);
  assert.equal(segs[1].bold, false);
  assert.equal(colors.parse('§FHi')[0].color, '#FFFFFF');
});
test('invalid code is swallowed like in Minecraft', () => {
  assert.equal(colors.strip('§  dynamic duo'), ' dynamic duo');
  assert.equal(colors.strip('Ende§'), 'Ende');
});
test('display name without sorting exclamation marks', () => {
  assert.equal(packs.describeName('!    §b Dewier §f170k.zip', true).plainName, 'Dewier 170k');
});
test('JSON description becomes § text', () => {
  assert.equal(packs.textComponentToString({ text: 'A', color: 'aqua', extra: ['B'] }), '§bAB');
});

test('scan: valid/invalid, subfolders, duplicates, details', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mcpp-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const meta = JSON.stringify({ pack: { pack_format: 1, description: '§aGreen' } });
  makeZip(path.join(root, '!  §bGood.zip'), { 'pack.mcmeta': meta, 'pack.png': 'PNG' });
  makeZip(path.join(root, 'Nested.zip'), { 'Inner/pack.mcmeta': meta });
  fs.writeFileSync(path.join(root, 'Broken.rar'), 'rar');
  fs.mkdirSync(path.join(root, 'FolderPack'));
  fs.writeFileSync(path.join(root, 'FolderPack', 'pack.mcmeta'), meta);
  fs.mkdirSync(path.join(root, 'Collection'));
  makeZip(path.join(root, 'Collection', 'Deep.zip'), { 'pack.mcmeta': meta });
  makeZip(path.join(root, 'Collection', '!  §bGood.zip'), { 'pack.mcmeta': meta });

  const flat = await packs.scan(root, { includeSubfolders: false });
  assert.deepEqual(flat.packs.filter((p) => p.valid).map((p) => p.plainName).sort(), ['FolderPack', 'Good']);
  assert.equal(flat.packs.filter((p) => !p.valid).length, 2);

  const deep = await packs.scan(root);
  const valid = deep.packs.filter((p) => p.valid);
  assert.deepEqual(valid.map((p) => p.plainName).sort(), ['Deep', 'FolderPack', 'Good']);
  assert.equal(deep.duplicates, 1);
  assert.equal(valid.find((p) => p.plainName === 'Good').subfolder, ''); // top level wins

  const d = await packs.loadDetails(valid.find((p) => p.plainName === 'Good'));
  assert.equal(d.packFormat, 1);
  assert.equal(d.description, '§aGreen');
  assert.ok(d.icon.startsWith('data:image/png;base64,'));

  // Cache: a second scan returns the same without re-checking zips
  const cached = await packs.scan(root, { cache: deep.cache });
  assert.equal(cached.packs.filter((p) => p.valid).length, 3);
});

test('resolution from the name', () => {
  const R = require('../src/core/resolution');
  assert.equal(R.fromName('6 6 6 [32x]'), 32);
  assert.equal(R.fromName('Defone [x16] PVP'), 16);
  assert.equal(R.fromName('mad edit 8X8 FPS'), 8);
  assert.equal(R.fromName('cVara_fl64x'), 64);
  assert.equal(R.fromName('Shant v4 X 1.14 default'), null);
  assert.equal(R.fromName('Dewier [70k]'), null);
});

test('resolution from the sword texture, filter when rolling', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mcpp-res-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const png = (w) => {
    const b = Buffer.alloc(24);
    b.writeUInt32BE(0x89504e47, 0);
    b.writeUInt32BE(w, 16);
    b.writeUInt32BE(w, 20);
    return b;
  };
  const meta = JSON.stringify({ pack: { pack_format: 1, description: '' } });
  makeZip(path.join(root, 'Sword64.zip'), {
    'pack.mcmeta': meta,
    'assets/minecraft/textures/items/diamond_sword.png': png(64),
    'assets/minecraft/textures/blocks/stone.png': png(16),
  });
  makeZip(path.join(root, 'Named [32x].zip'), {
    'pack.mcmeta': meta, 'assets/minecraft/textures/items/diamond_sword.png': png(128),
  });
  makeZip(path.join(root, 'Sounds.zip'), { 'pack.mcmeta': meta });

  const res = await packs.scan(root);
  const by = Object.fromEntries(res.packs.map((p) => [p.plainName, p]));
  assert.equal(by.Sword64.resolution, 64);
  assert.equal(by.Sword64.resolutionSource, 'texture');
  assert.equal(by['Named [32x]'].resolution, 32); // name takes priority
  assert.equal(by.Sounds.resolution, null);

  const picker = new packs.RandomPicker(res.packs);
  for (let i = 0; i < 20; i++) assert.equal(picker.pick(packs.resolutionFilter(['64'])).plainName, 'Sword64');
  assert.equal(picker.pick(packs.resolutionFilter(['512'])), null);
  assert.equal(picker.pick(packs.resolutionFilter(['unknown'])).plainName, 'Sounds');
});

test('detect overlays and hide them by default', () => {
  assert.equal(packs.classifyOverlay('7. Wool Overlay', 500).isOverlay, true);
  assert.equal(packs.classifyOverlay('Ultra Thin 64x Sword', 5).isOverlay, true);
  assert.equal(packs.classifyOverlay('Quieter Hit sound', 0).isOverlay, true);
  assert.equal(packs.classifyOverlay('TheLegend27', 76).isOverlay, false);

  const full = { id: 'a', isOverlay: false, resolution: 16 };
  const overlay = { id: 'b', isOverlay: true, resolution: 16 };
  assert.equal(packs.settingsFilter({})(overlay), false);           // default: hidden
  assert.equal(packs.settingsFilter({})(full), true);
  assert.equal(packs.settingsFilter({ hideOverlays: false })(overlay), true);
  assert.equal(packs.settingsFilter({ resolutions: ['32'] })(full), false);
});

test('random pick does not repeat immediately', () => {
  const list = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
  const picker = new packs.RandomPicker(list);
  let last = null;
  for (let i = 0; i < 100; i++) {
    const p = picker.pick();
    assert.notEqual(p, last);
    last = p;
  }
});

test('compare versions (for updates)', () => {
  const { compare, isPrerelease } = require('../src/core/version');
  assert.equal(compare('1.1.0-beta.1', '1.1.0-beta.2'), -1);
  assert.equal(compare('1.1.0-beta.10', '1.1.0-beta.2'), 1);
  assert.equal(compare('1.1.0', '1.1.0-beta.9'), 1);
  assert.equal(compare('v1.2.0', '1.1.9'), 1);
  assert.equal(compare('1.1.0-beta.1', '1.1.0-beta.1'), 0);
  assert.equal(isPrerelease('1.1.0-beta.1'), true);
  assert.equal(isPrerelease('1.1.0'), false);
});
