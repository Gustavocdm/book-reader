const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('library', {
  onOpenSettings: (callback) => ipcRenderer.on('app:open-settings', () => callback()),
  getPreferences: () => ipcRenderer.invoke('settings:get'),
  updatePreferences: (changes) => ipcRenderer.invoke('settings:update', changes),
  list: () => ipcRenderer.invoke('library:list'),
  chooseFolder: () => ipcRenderer.invoke('library:choose'),
  readBook: (id) => ipcRenderer.invoke('book:read', id),
  listNotes: (id) => ipcRenderer.invoke('book:notes:list', id),
  addNote: (id, page, quote, content, anchor) => ipcRenderer.invoke('book:notes:add', id, page, quote, content, anchor),
  removeNote: (id, noteId) => ipcRenderer.invoke('book:notes:remove', id, noteId),
  saveProgress: (id, page, total, opened) => ipcRenderer.invoke('book:progress', id, page, total, opened),
  readingSessions: (id) => ipcRenderer.invoke('book:sessions:list', id),
  startSession: (id, page, total, active) => ipcRenderer.invoke('book:session:start', id, page, total, active),
  visitPage: (id, sessionId, page) => ipcRenderer.invoke('book:session:visit', id, sessionId, page),
  sessionActivity: (id, sessionId, active) => ipcRenderer.invoke('book:session:activity', id, sessionId, active),
  sessionPulse: (id, sessionId) => ipcRenderer.invoke('book:session:pulse', id, sessionId),
  endSession: (id, sessionId) => ipcRenderer.invoke('book:session:end', id, sessionId),
  createCategory: (name) => ipcRenderer.invoke('category:create', name),
  setCategories: (id, categoryIds) => ipcRenderer.invoke('book:categories', id, categoryIds),
  chooseCover: (id) => ipcRenderer.invoke('cover:choose', id),
  coverFromUrl: (id, url) => ipcRenderer.invoke('cover:url', id, url)
});
