// Bridge for the Computer Use overlay only. It cannot read files or launch programs.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cuOverlay', {
  onState: (fn) => {
    if (typeof fn !== 'function') return;
    ipcRenderer.on('cu-overlay-state', (_e, state) => fn(state));
  },
  command: (cmd) => ipcRenderer.invoke('nexus:cuOverlayCommand', String(cmd)),
});
