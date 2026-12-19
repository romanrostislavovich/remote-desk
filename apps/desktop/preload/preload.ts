import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { IPC, type RemoteDeskApi, type Unsubscribe } from '../shared/api';

function subscribe<T>(channel: string, listener: (value: T) => void): Unsubscribe {
  const handler = (_event: IpcRendererEvent, value: T): void => listener(value);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.off(channel, handler);
}

const api: RemoteDeskApi = {
  getAppInfo: () => ipcRenderer.invoke(IPC.getAppInfo),
  getDisplays: () => ipcRenderer.invoke(IPC.getDisplays),
  getSettings: () => ipcRenderer.invoke(IPC.getSettings),
  updateSettings: (patch) => ipcRenderer.invoke(IPC.updateSettings, patch),

  setTeacherKey: (key) => ipcRenderer.invoke(IPC.setTeacherKey, key),
  getConnection: () => ipcRenderer.invoke(IPC.getConnection),
  onConnection: (listener) => subscribe(IPC.connectionChanged, listener),

  requestSession: (deviceId) => ipcRenderer.invoke(IPC.requestSession, deviceId),
  respondToSession: (accept) => ipcRenderer.invoke(IPC.respondToSession, accept),
  endSession: (reason) => ipcRenderer.invoke(IPC.endSession, reason),
  sendSignal: (message) => ipcRenderer.invoke(IPC.sendSignal, message),
  onSession: (listener) => subscribe(IPC.sessionEvent, listener),

  getBannerInfo: () => ipcRenderer.invoke(IPC.getBannerInfo),
  stopFromBanner: () => ipcRenderer.invoke(IPC.stopFromBanner),
};

contextBridge.exposeInMainWorld('remoteDesk', api);
