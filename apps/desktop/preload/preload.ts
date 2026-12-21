import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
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
  restartElevated: () => ipcRenderer.invoke(IPC.restartElevated),
  showElevationRequest: (visible) => ipcRenderer.invoke(IPC.showElevationRequest, visible),
  changeService: (action) => ipcRenderer.invoke(IPC.changeService, action),

  getUpdate: () => ipcRenderer.invoke(IPC.getUpdate),
  onUpdate: (listener) => subscribe(IPC.updateChanged, listener),
  installUpdate: () => ipcRenderer.invoke(IPC.installUpdate),

  setTeacherKey: (key) => ipcRenderer.invoke(IPC.setTeacherKey, key),
  getConnection: () => ipcRenderer.invoke(IPC.getConnection),
  onConnection: (listener) => subscribe(IPC.connectionChanged, listener),

  getOtp: () => ipcRenderer.invoke(IPC.getOtp),
  renewOtp: () => ipcRenderer.invoke(IPC.renewOtp),
  onOtp: (listener) => subscribe(IPC.otpChanged, listener),
  checkOtp: (otp) => ipcRenderer.invoke(IPC.checkOtp, otp),
  contacts: {
    list: () => ipcRenderer.invoke(IPC.contactsList),
    save: (contact) => ipcRenderer.invoke(IPC.contactsSave, contact),
    remove: (deviceId) => ipcRenderer.invoke(IPC.contactsRemove, deviceId),
    connected: (deviceId, studentName) =>
      ipcRenderer.invoke(IPC.contactsConnected, { deviceId, studentName }),
    export: () => ipcRenderer.invoke(IPC.contactsExport),
    import: () => ipcRenderer.invoke(IPC.contactsImport),
    onOnline: (listener) => subscribe(IPC.contactsOnline, listener),
  },

  requestSession: (deviceId) => ipcRenderer.invoke(IPC.requestSession, deviceId),
  respondToSession: (consent) => ipcRenderer.invoke(IPC.respondToSession, consent),
  setControlMode: (mode) => ipcRenderer.invoke(IPC.setControlMode, mode),
  selectScreen: (screenId) => ipcRenderer.invoke(IPC.selectScreen, screenId),
  getThumbnails: () => ipcRenderer.invoke(IPC.getThumbnails),
  sendInput: (event) => ipcRenderer.send(IPC.sendInput, event),
  enableClipboard: (enabled) => ipcRenderer.invoke(IPC.clipboardEnable, enabled),
  applyClipboard: (text) => ipcRenderer.invoke(IPC.clipboardApply, text),
  applyClipboardImage: (image) => ipcRenderer.invoke(IPC.clipboardApplyImage, image),
  files: {
    run: (operation) => ipcRenderer.invoke(IPC.filesRun, operation),
    openReader: (id, sources) => ipcRenderer.invoke(IPC.filesOpenReader, { id, sources }),
    read: (id) => ipcRenderer.invoke(IPC.filesRead, id),
    openWriter: (id, options) => ipcRenderer.invoke(IPC.filesOpenWriter, { id, ...options }),
    write: (id, parts) => ipcRenderer.invoke(IPC.filesWrite, { id, parts }),
    close: (id) => ipcRenderer.invoke(IPC.filesClose, id),
    pathOf: (file) => webUtils.getPathForFile(file),
  },
  endSession: (reason) => ipcRenderer.invoke(IPC.endSession, reason),
  setSessionInterrupted: (interrupted) =>
    ipcRenderer.invoke(IPC.setSessionInterrupted, interrupted),
  showPointer: (message) => ipcRenderer.send(IPC.showPointer, message),
  sendSignal: (message) => ipcRenderer.invoke(IPC.sendSignal, message),
  onSession: (listener) => subscribe(IPC.sessionEvent, listener),

  getBannerInfo: () => ipcRenderer.invoke(IPC.getBannerInfo),
  onBannerInfo: (listener) => subscribe(IPC.bannerInfoChanged, listener),
  stopFromBanner: () => ipcRenderer.invoke(IPC.stopFromBanner),
};

contextBridge.exposeInMainWorld('remoteDesk', api);
