'use strict';
/**
 * Erzeugt aus build/icon.svg alle Icon-Dateien:
 *   build/icon.png (1024), build/icon.ico (16–256), src/assets/icon.png (256) + logo.svg
 * Aufruf: npm run icons   (nutzt Electron/Chromium als SVG-Renderer)
 */
const { app, BrowserWindow, nativeImage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const svgPath = path.join(root, 'build', 'icon.svg');
const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];

/** ICO-Datei aus PNGs bauen (seit Windows Vista dürfen ICOs PNG-Bilder enthalten). */
function buildIco(pngs) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(1, 2);               // Typ: Icon
  header.writeUInt16LE(pngs.length, 4);
  const dir = Buffer.alloc(16 * pngs.length);
  let offset = 6 + dir.length;
  pngs.forEach(({ size, data }, i) => {
    const o = i * 16;
    dir.writeUInt8(size >= 256 ? 0 : size, o);     // 0 bedeutet 256
    dir.writeUInt8(size >= 256 ? 0 : size, o + 1);
    dir.writeUInt16LE(1, o + 4);                   // Farbebenen
    dir.writeUInt16LE(32, o + 6);                  // Bit pro Pixel
    dir.writeUInt32LE(data.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += data.length;
  });
  return Buffer.concat([header, dir, ...pngs.map((p) => p.data)]);
}

async function render(size) {
  const win = new BrowserWindow({
    width: size, height: size, show: false, frame: false, transparent: true, useContentSize: true,
    webPreferences: { offscreen: true, zoomFactor: 1 },
  });
  const svg = fs.readFileSync(svgPath, 'utf8');
  const html = `<html><body style="margin:0;background:transparent">
    <img src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}" width="${size}" height="${size}" style="display:block">
    </body></html>`;
  await win.loadURL(`data:text/html;base64,${Buffer.from(html).toString('base64')}`);
  await new Promise((r) => setTimeout(r, 300));
  let img = await win.webContents.capturePage();
  if (img.getSize().width !== size) img = img.resize({ width: size, height: size, quality: 'best' });
  win.destroy();
  return img;
}

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const big = await render(1024);
  fs.writeFileSync(path.join(root, 'build', 'icon.png'), big.toPNG());

  // Kleine Grössen aus der grossen Version verkleinern = sauberere Kanten
  const pngs = ICO_SIZES.map((size) => ({
    size, data: nativeImage.createFromBuffer(big.toPNG()).resize({ width: size, height: size, quality: 'best' }).toPNG(),
  }));
  fs.writeFileSync(path.join(root, 'build', 'icon.ico'), buildIco(pngs));

  const assets = path.join(root, 'src', 'assets');
  fs.mkdirSync(assets, { recursive: true });
  fs.writeFileSync(path.join(assets, 'icon.png'), pngs.find((p) => p.size === 256).data);
  fs.writeFileSync(path.join(assets, 'icon.ico'), buildIco(pngs));
  fs.copyFileSync(svgPath, path.join(root, 'src', 'renderer', 'logo.svg'));
  console.log('Icons erstellt:', ICO_SIZES.join(', '), 'px');
  app.quit();
});
