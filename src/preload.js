const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('library', {
  list: () => ipcRenderer.invoke('library:list'),
  chooseFolder: () => ipcRenderer.invoke('library:choose'),
  readBook: (id) => ipcRenderer.invoke('book:read', id),
  chooseCover: (id) => ipcRenderer.invoke('cover:choose', id),
  coverFromUrl: (id, url) => ipcRenderer.invoke('cover:url', id, url)
});
