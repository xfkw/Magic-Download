// Preload: expose controlled IPC & session token to renderer (contextIsolation + sandbox).
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const cfg = ipcRenderer.sendSync('dd:get-config') || {
  isElectron: true,
  platform: 'win32',
  token: '',
  port: 3001,
  systemTheme: 'dark',
  initialTheme: '',
  initialGlassOpacity: 78,
  initialLanguage: '',
  isMaximized: false,
};

contextBridge.exposeInMainWorld('ddAPI', {
  isElectron: true,
  platform: cfg.platform || 'win32',
  token: cfg.token || '',
  port: cfg.port || 3001,
  systemTheme: cfg.systemTheme || 'dark',
  initialTheme: cfg.initialTheme || '',
  initialGlassOpacity: typeof cfg.initialGlassOpacity === 'number' ? cfg.initialGlassOpacity : 78,
  initialLanguage: cfg.initialLanguage || '',
  isMaximized: !!cfg.isMaximized,
  winMinimize: () => ipcRenderer.invoke('dd:win-minimize'),
  winToggleMaximize: () => ipcRenderer.invoke('dd:win-toggle-maximize'),
  winClose: () => ipcRenderer.invoke('dd:win-close'),
  onWinMaximizedChanged: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const handler = (_e, isMax) => cb(!!isMax);
    ipcRenderer.on('dd:win-maximized-changed', handler);
    return () => ipcRenderer.removeListener('dd:win-maximized-changed', handler);
  },
  pickFolder: (defaultPath) => ipcRenderer.invoke('dd:pick-folder', defaultPath),
  openPath: (p) => ipcRenderer.invoke('dd:open-path', p),
  openFolder: (p) => ipcRenderer.invoke('dd:open-folder', p),
  showInFolder: (p) => ipcRenderer.invoke('dd:show-in-folder', p),
  openExternal: (url) => ipcRenderer.invoke('dd:open-external', url),
  readClipboard: () => ipcRenderer.invoke('dd:read-clipboard'),
  setTheme: (theme) => ipcRenderer.invoke('dd:set-theme', theme),
  setGlassOpacity: (val) => ipcRenderer.invoke('dd:set-glass-opacity', val),
  setLanguage: (lang) => ipcRenderer.invoke('dd:set-language', lang),
  onSystemThemeChanged: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const handler = (_e, resolved) => cb(resolved);
    ipcRenderer.on('dd:system-theme-changed', handler);
    return () => ipcRenderer.removeListener('dd:system-theme-changed', handler);
  },
});
