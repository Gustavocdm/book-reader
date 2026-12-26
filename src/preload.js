const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('library', {
  list: () => ipcRenderer.invoke('library:list'),
  chooseFolder: () => ipcRenderer.invoke('library:choose'),
  readBook: (id) => ipcRenderer.invoke('book:read', id),
  saveProgress: (id, page, total, opened) => ipcRenderer.invoke('book:progress', id, page, total, opened),
  createCategory: (name) => ipcRenderer.invoke('category:create', name),
  setCategories: (id, categoryIds) => ipcRenderer.invoke('book:categories', id, categoryIds),
  chooseCover: (id) => ipcRenderer.invoke('cover:choose', id),
  coverFromUrl: (id, url) => ipcRenderer.invoke('cover:url', id, url)
});
