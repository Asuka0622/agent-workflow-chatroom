import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('desktopApi', {
  isDesktop: true,
  pickFolder: (defaultPath?: string): Promise<string | null> =>
    ipcRenderer.invoke('desktop:pick-folder', defaultPath),
  openDataDir: (): Promise<boolean> =>
    ipcRenderer.invoke('desktop:open-data-dir'),
  getInfo: (): Promise<{ isDesktop: boolean; version: string; dataDir: string }> =>
    ipcRenderer.invoke('desktop:get-info'),
  // the shared browser panel
  browser: {
    setBounds: (b: { x: number; y: number; width: number; height: number; visible: boolean }) => ipcRenderer.send('browser:bounds', b),
    navigate: (url: string) => ipcRenderer.invoke('browser:navigate', url),
    back: () => ipcRenderer.invoke('browser:back'),
    forward: () => ipcRenderer.invoke('browser:forward'),
    reload: () => ipcRenderer.invoke('browser:reload'),
    requestState: () => ipcRenderer.invoke('browser:state'),
    onState: (cb: (s: unknown) => void) => {
      const h = (_e: unknown, s: unknown) => cb(s);
      ipcRenderer.on('browser:state', h);
      return () => ipcRenderer.removeListener('browser:state', h);
    },
    onReveal: (cb: () => void) => {
      const h = () => cb();
      ipcRenderer.on('browser:reveal', h);
      return () => ipcRenderer.removeListener('browser:reveal', h);
    },
  },
  // Skydive floating voice command bar
  skydive: {
    openVoiceBar: (): Promise<boolean> => ipcRenderer.invoke('skydive:toggle-bar'),
    hideVoiceBar: (): Promise<boolean> => ipcRenderer.invoke('skydive:hide-bar'),
    resizeVoiceBar: (height: number): Promise<boolean> => ipcRenderer.invoke('skydive:resize-bar', height),
    onSummon: (cb: () => void) => {
      const h = () => cb();
      ipcRenderer.on('skydive:summon', h);
      return () => ipcRenderer.removeListener('skydive:summon', h);
    },
  },
});
