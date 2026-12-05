'use strict';
/**
 * Updates via GitHub Releases.
 *
 * - Installed version (Setup.exe): electron-updater checks for a new release on start and
 *   every 4 hours, downloads it in the background and installs it on restart.
 *   -> You publish a release, every user gets it automatically.
 * - Portable version: can't replace itself. It asks the GitHub API and only shows
 *   "Update available" with a link to the download page.
 *
 * A release must include: the Setup EXE, its .blockmap and latest.yml
 * (electron-builder creates them in dist/ automatically).
 */
const { app, ipcMain, shell, net } = require('electron');
const version = require('./core/version');

const OWNER = 'CeliacCompass';
const REPO = 'mc-pack-picker';
const RELEASES_URL = `https://github.com/${OWNER}/${REPO}/releases`;
const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;

const isPortable = () => Boolean(process.env.PORTABLE_EXECUTABLE_DIR);

function setupUpdater(win) {
  let status = { state: 'idle' };
  const send = (s) => {
    status = { ...s, at: Date.now() };
    if (!win.isDestroyed()) win.webContents.send('update:status', status);
  };

  // Don't check automatically in dev mode (npm start) – unless forced for testing
  const enabled = app.isPackaged || process.env.MCPP_FORCE_UPDATES === '1';
  let check = async () => send({ state: 'disabled', message: 'Updates only work in the installed app' });

  if (enabled && isPortable()) {
    check = async () => {
      send({ state: 'checking' });
      try {
        const res = await net.fetch(`https://api.github.com/repos/${OWNER}/${REPO}/releases?per_page=15`, {
          headers: { Accept: 'application/vnd.github+json' },
        });
        if (!res.ok) throw new Error(`GitHub responded with ${res.status}`);
        const current = app.getVersion();
        const allowPre = version.isPrerelease(current);
        const newest = (await res.json())
          .filter((r) => !r.draft && (allowPre || !r.prerelease))
          .map((r) => ({ v: r.tag_name.replace(/^v/i, ''), url: r.html_url }))
          .sort((a, b) => version.compare(b.v, a.v))[0];
        if (newest && version.compare(newest.v, current) > 0) {
          send({ state: 'available-portable', version: newest.v, url: newest.url });
        } else {
          send({ state: 'latest' });
        }
      } catch (err) {
        send({ state: 'error', message: err.message });
      }
    };
  } else if (enabled) {
    const { autoUpdater } = require('electron-updater');
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true; // even without a click: install on next quit
    autoUpdater.allowPrerelease = version.isPrerelease(app.getVersion());
    autoUpdater.logger = null;
    autoUpdater.on('checking-for-update', () => send({ state: 'checking' }));
    autoUpdater.on('update-not-available', () => send({ state: 'latest' }));
    autoUpdater.on('update-available', (i) => send({ state: 'downloading', version: i.version, percent: 0 }));
    autoUpdater.on('download-progress', (p) =>
      send({ state: 'downloading', version: status.version, percent: Math.round(p.percent) }));
    autoUpdater.on('update-downloaded', (i) => send({ state: 'ready', version: i.version }));
    autoUpdater.on('error', (err) => send({ state: 'error', message: String(err?.message ?? err).split('\n')[0] }));
    check = () => autoUpdater.checkForUpdates().catch(() => { /* reported via 'error' */ });
    ipcMain.handle('update:install', () => autoUpdater.quitAndInstall(false, true));
  }

  ipcMain.handle('update:status', () => status);
  ipcMain.handle('update:check', () => check());
  ipcMain.handle('update:openReleases', (_e, url) =>
    shell.openExternal(typeof url === 'string' && url.startsWith(RELEASES_URL) ? url : RELEASES_URL));
  ipcMain.handle('app:info', () => ({ version: app.getVersion(), portable: isPortable(), releasesUrl: RELEASES_URL }));

  if (enabled) {
    win.webContents.once('did-finish-load', () => setTimeout(check, 3000));
    setInterval(check, CHECK_EVERY_MS);
  }
}

module.exports = { setupUpdater };
