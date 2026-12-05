'use strict';
/**
 * Hauptprozess: Fenster (mit Windows-11-Acrylic = echtes Milchglas), Dateisystem, Zwischenablage.
 * Die Oberfläche (renderer/) hat aus Sicherheitsgründen KEINEN direkten Zugriff auf Node –
 * sie spricht nur über die kleine API aus preload.js mit diesem Prozess.
 */
const { app, BrowserWindow, ipcMain, clipboard, dialog, shell, nativeTheme } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const packs = require('./core/packs');
const { setupUpdater } = require('./updater');

// ------------------------------------------------------------ Einstellungen
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
const cacheFile = () => path.join(app.getPath('userData'), 'scan-cache.json');

const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
};
const writeJson = (file, data) => {
  try { fs.writeFileSync(file, JSON.stringify(data)); } catch { /* egal */ }
};

let settings;
const defaults = () => ({
  folder: packs.defaultResourcepacksDir(),
  includeSubfolders: true,
  resolutions: [], // leer = alle Auflösungen; sonst z.B. ["16", "32"]
  hideOverlays: true, // Overlays (nur Wolle/Schwert/Sounds ...) standardmässig ausblenden
});

// ------------------------------------------------------------------- Zustand
let state = { folder: null, packs: [], byId: new Map(), picker: null };
const iconCache = new Map();

async function runScan() {
  const cache = readJson(cacheFile(), {});
  const result = await packs.scan(settings.folder, { includeSubfolders: settings.includeSubfolders, cache });
  writeJson(cacheFile(), { ...cache, ...result.cache });
  const valid = result.packs.filter((p) => p.valid);
  state = {
    folder: result.folder,
    packs: result.packs,
    byId: new Map(result.packs.map((p) => [p.id, p])),
    picker: new packs.RandomPicker(valid),
  };
  const strip = ({ path: _p, ...rest }) => rest; // Pfade bleiben im Hauptprozess
  return {
    folder: result.folder,
    valid: valid.map(strip),
    invalid: result.packs.filter((p) => !p.valid).map(strip),
    duplicates: result.duplicates,
  };
}

// --------------------------------------------------------------------- IPC
function registerIpc(win) {
  ipcMain.handle('settings:get', () => settings);
  ipcMain.handle('settings:set', (_e, patch) => {
    // Nur bekannte Einstellungen übernehmen
    const allowed = Object.fromEntries(Object.entries(patch ?? {}).filter(([k]) => k in defaults() && k !== 'folder'));
    settings = { ...settings, ...allowed };
    writeJson(settingsFile(), settings);
    return settings;
  });
  ipcMain.handle('packs:scan', async () => {
    try {
      return { ok: true, ...(await runScan()) };
    } catch (err) {
      return { ok: false, error: err.message, folder: settings.folder };
    }
  });
  ipcMain.handle('packs:pick', () =>
    state.picker?.pick(packs.settingsFilter(settings))?.id ?? null);
  ipcMain.handle('packs:details', (_e, id) => {
    const pack = state.byId.get(id);
    return pack ? packs.loadDetails(pack) : null;
  });
  ipcMain.handle('packs:size', (_e, id) => {
    const pack = state.byId.get(id);
    return pack ? packs.packSize(pack) : 0;
  });
  ipcMain.handle('packs:icon', async (_e, id) => {
    if (iconCache.has(id)) return iconCache.get(id);
    const pack = state.byId.get(id);
    const icon = pack ? await packs.loadIcon(pack) : null;
    iconCache.set(id, icon);
    return icon;
  });
  ipcMain.handle('packs:reveal', (_e, id) => {
    const pack = state.byId.get(id);
    if (pack) shell.showItemInFolder(pack.path);
    else shell.openPath(settings.folder);
  });
  ipcMain.handle('folder:choose', async () => {
    const res = await dialog.showOpenDialog(win, {
      title: 'Resourcepack-Ordner wählen', defaultPath: settings.folder, properties: ['openDirectory'],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    settings = { ...settings, folder: res.filePaths[0] };
    writeJson(settingsFile(), settings);
    return settings;
  });
  ipcMain.handle('clipboard:write', (_e, text) => clipboard.writeText(String(text)));
  ipcMain.on('window:minimize', () => win.minimize());
  ipcMain.on('window:toggleMaximize', () => (win.isMaximized() ? win.unmaximize() : win.maximize()));
  ipcMain.on('window:close', () => win.close());
}

// ------------------------------------------------------------------- Fenster
function createWindow() {
  nativeTheme.themeSource = 'dark';
  const win = new BrowserWindow({
    width: 1120,
    height: 700,
    minWidth: 860,
    minHeight: 560,
    title: 'MC Pack Picker',
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    show: false,
    titleBarStyle: 'hidden',          // eigene Glas-Titelleiste statt der grauen Windows-Leiste
    backgroundColor: '#00000000',     // durchsichtig, damit das Acrylic durchscheint
    backgroundMaterial: 'acrylic',    // Windows 11: echter Milchglas-Effekt
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  registerIpc(win);
  setupUpdater(win);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.on('maximize', () => win.webContents.send('window:state', { maximized: true }));
  win.on('unmaximize', () => win.webContents.send('window:state', { maximized: false }));
  // Links nie im App-Fenster öffnen
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

// Damit Windows Taskleisten-Icon und Benachrichtigungen der App zuordnet
app.setAppUserModelId('com.mcpackpicker.app');
// Nur ein Fenster: zweiter Start holt das bestehende nach vorne
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => {
  const win = BrowserWindow.getAllWindows()[0];
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
});

app.whenReady().then(() => {
  settings = { ...defaults(), ...readJson(settingsFile(), {}) };
  createWindow();
});
app.on('window-all-closed', () => app.quit());
