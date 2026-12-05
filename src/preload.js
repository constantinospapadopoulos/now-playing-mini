// The bridge between the UI and the main process. Only these functions are visible to the page.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('media', {
  getState: () => ipcRenderer.invoke('media:state'),
  control: (action) => ipcRenderer.invoke('media:control', action), // 'playpause' | 'next' | 'previous'
  setVolume: (level) => ipcRenderer.invoke('media:volume', level),  // whole number 0-100, Spotify's own volume
});

contextBridge.exposeInMainWorld('win', {
  toggle: () => ipcRenderer.send('win:toggle'),
  hide: () => ipcRenderer.send('win:hide'),
  settings: () => ipcRenderer.send('win:settings'),
  toggleSearch: () => ipcRenderer.send('win:search'),
  onSearchOpen: (cb) => ipcRenderer.on('search:open', (_e, open) => cb(open)),
  themeColors: (colors) => ipcRenderer.send('theme:colors', colors), // [rgb, rgb] or null, for the search panel
  onTheme: (cb) => ipcRenderer.on('theme', (_e, theme) => cb(theme)),
  onDesktopFrame: (cb) => ipcRenderer.on('desktop-frame', (_e, dataUrl) => cb(dataUrl)),
  onExpanded: (cb) => ipcRenderer.on('win:expanded', (_e, expanded) => cb(expanded)),
  onLook: (cb) => ipcRenderer.on('win:look', (_e, look) => cb(look)),      // { transparent, opacity }
  onHover: (cb) => ipcRenderer.on('win:hover', (_e, inside) => cb(inside)), // cursor over the player (transparent mode)
});
