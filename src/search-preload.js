// Bridge for the search panel. Only these functions are visible to the panel page.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('search', {
  search: (query) => ipcRenderer.invoke('search:query', query),                  // -> { results } or { error }
  openResult: (title, artist) => ipcRenderer.invoke('search:pick', title, artist), // opens it in Spotify
  close: () => ipcRenderer.send('search:close'),
  onColors: (cb) => ipcRenderer.on('colors', (_e, colors) => cb(colors)),          // player's theme colours
});
