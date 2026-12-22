const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('power', {
  invoke: (method, args) => ipcRenderer.invoke('api', method, args),
  on: (event, callback) => {
    if (!['status', 'focus-search', 'open-settings', 'app-error', 'update-status'].includes(event)) return () => {};
    const handler = (_, payload) => callback(payload);
    ipcRenderer.on(event, handler);
    return () => ipcRenderer.removeListener(event, handler);
  }
});
