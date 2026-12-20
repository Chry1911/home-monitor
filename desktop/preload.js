'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('hm', {
  call: (name, arg) => ipcRenderer.invoke('hm', name, arg),
  onData: fn => { ipcRenderer.on('data', (_e, d) => fn(d)); },
});
