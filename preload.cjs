const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('aiteamDesktop', {
  isElectron: true,
  checkUpdates: (feedUrl) => ipcRenderer.invoke('aiteam:check-updates', feedUrl),
  downloadUpdate: () => ipcRenderer.invoke('aiteam:download-update'),
  restartAndInstall: () => ipcRenderer.invoke('aiteam:restart-and-install'),
  onUpdateEvent: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('aiteam:update-event', listener);
    return () => ipcRenderer.removeListener('aiteam:update-event', listener);
  },
});
