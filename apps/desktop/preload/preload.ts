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

  getCapabilities: () => ipcRenderer.invoke(IPC.getCapabilities),
  requestPermission: (permission) => ipcRenderer.invoke(IPC.requestPermission, permission),

  setTeacherKey: (key) => ipcRenderer.invoke(IPC.setTeacherKey, key),
  getConnection: () => ipcRenderer.invoke(IPC.getConnection),
  onConnection: (listener) => subscribe(IPC.connectionChanged, listener),

  requestSession: (deviceId) => ipcRenderer.invoke(IPC.requestSession, deviceId),
  respondToSession: (consent) => ipcRenderer.invoke(IPC.respondToSession, consent),
  setControlMode: (mode) => ipcRenderer.invoke(IPC.setControlMode, mode),
  selectScreen: (screenId) => ipcRenderer.invoke(IPC.selectScreen, screenId),
  getThumbnails: () => ipcRenderer.invoke(IPC.getThumbnails),
  sendInput: (event) => ipcRenderer.send(IPC.sendInput, event),
  endSession: (reason) => ipcRenderer.invoke(IPC.endSession, reason),
  sendSignal: (message) => ipcRenderer.invoke(IPC.sendSignal, message),
  onSession: (listener) => subscribe(IPC.sessionEvent, listener),

  getBannerInfo: () => ipcRenderer.invoke(IPC.getBannerInfo),
  onBannerInfo: (listener) => subscribe(IPC.bannerInfoChanged, listener),
  stopFromBanner: () => ipcRenderer.invoke(IPC.stopFromBanner),
};

contextBridge.exposeInMainWorld('remoteDesk', api);
