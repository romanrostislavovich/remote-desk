import { contextBridge, ipcRenderer } from 'electron';
import { IPC, type RemoteDeskApi } from '../shared/api';

const api: RemoteDeskApi = {
  getAppInfo: () => ipcRenderer.invoke(IPC.getAppInfo),
  getDisplays: () => ipcRenderer.invoke(IPC.getDisplays),
  getSettings: () => ipcRenderer.invoke(IPC.getSettings),
  updateSettings: (patch) => ipcRenderer.invoke(IPC.updateSettings, patch),
};

contextBridge.exposeInMainWorld('remoteDesk', api);
