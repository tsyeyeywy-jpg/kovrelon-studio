// Narrow bridge for the Kovrelon page. Each call maps to one validated handler in
// main.mjs; there is no way to run arbitrary programs or read arbitrary files from here
// Native tools use fixed actions. File choices and command confirmation happen in Rust.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = (ch, ...a) => ipcRenderer.invoke(ch, ...a);

contextBridge.exposeInMainWorld('nexusDesktop', {
  version: process.env.npm_package_version || '',
  platform: process.platform,
  saveAs: (url, suggestedName) => call('nexus:saveAs', String(url), String(suggestedName)),
  pickFolder: (title) => call('nexus:pickFolder', title === undefined ? undefined : String(title)),
  pickFolders: (title) => call('nexus:pickFolders', title === undefined ? undefined : String(title)),
  pathForFile: (file) => {
    try {
      const p = webUtils.getPathForFile(file);
      return p ? call('nexus:pathForDrop', String(p)) : Promise.resolve(null);
    } catch {
      return Promise.resolve(null);
    }
  },
  pickFiles: (opts) => call('nexus:pickFiles', opts && typeof opts === 'object' ? { title: opts.title, filters: opts.filters } : {}),
  nativeTool: (key, text = '') => call('kovrelon:nativeTool', key, text),
  openExternal: (url) => call('nexus:openExternal', String(url)),
  notify: (kind, title, body) => call('nexus:notify', String(kind), String(title), body === undefined ? '' : String(body)),
  getPrefs: () => call('nexus:getPrefs'),
  setPrefs: (p) => call('nexus:setPrefs', p),
  toggleFullscreen: () => call('nexus:toggleFullscreen'),
  info: () => call('nexus:info'),
  openPath: (which) => call('nexus:openPath', String(which)),
  cuArm: (on, opts) => call('nexus:cuArm', !!on, { esc: !!opts?.esc }),
  cuOverlay: (state) => call('nexus:cuOverlay', state && typeof state === 'object' ? state : { on: false }),
  runInstaller: (file) => call('nexus:runInstaller', String(file)),
});
