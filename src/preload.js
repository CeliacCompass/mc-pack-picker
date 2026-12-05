'use strict';
// Die einzige Brücke zwischen Oberfläche und Hauptprozess – nur diese Funktionen sind erlaubt.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  scan: () => ipcRenderer.invoke('packs:scan'),
  pick: () => ipcRenderer.invoke('packs:pick'),
  details: (id) => ipcRenderer.invoke('packs:details', id),
  icon: (id) => ipcRenderer.invoke('packs:icon', id),
  size: (id) => ipcRenderer.invoke('packs:size', id),
  reveal: (id) => ipcRenderer.invoke('packs:reveal', id),
  chooseFolder: () => ipcRenderer.invoke('folder:choose'),
  copy: (text) => ipcRenderer.invoke('clipboard:write', text),
  appInfo: () => ipcRenderer.invoke('app:info'),
  update: {
    status: () => ipcRenderer.invoke('update:status'),
    check: () => ipcRenderer.invoke('update:check'),
    install: () => ipcRenderer.invoke('update:install'),
    openReleases: (url) => ipcRenderer.invoke('update:openReleases', url),
    onStatus: (cb) => ipcRenderer.on('update:status', (_e, s) => cb(s)),
  },
  window: {
    minimize: () => ipcRenderer.send('window:minimize'),
    toggleMaximize: () => ipcRenderer.send('window:toggleMaximize'),
    close: () => ipcRenderer.send('window:close'),
    onState: (cb) => ipcRenderer.on('window:state', (_e, s) => cb(s)),
  },
});
