import { Injectable } from '@angular/core';
import type {
  AppInfo,
  BannerInfo,
  Capabilities,
  ConnectionState,
  ContactsApi,
  DisplaysResult,
  FilesApi,
  RemoteDeskApi,
  ScreenThumbnail,
  ServiceChange,
  Unsubscribe,
  UpdateState,
} from '../../../../shared/api';
import type { ControlMode } from '@remote-desk/protocol';
import { parseSettings, type Settings, type SettingsPatch } from '../../../../shared/settings';

const noop = (): void => undefined;
const NO_FILES = { ok: false, code: 'not-allowed' } as const;

/** Fallback used when the UI runs in a plain browser (`ng serve` without Electron). */
class BrowserFallbackApi implements RemoteDeskApi {
  private settings = parseSettings(JSON.parse(localStorage.getItem('rd-settings') ?? '{}'));

  async getAppInfo(): Promise<AppInfo> {
    return { version: 'dev', platform: 'windows', profile: 'browser' };
  }
  async getDisplays(): Promise<DisplaysResult> {
    return { available: false, reason: 'Running outside Electron' };
  }
  async getSettings(): Promise<Settings> {
    return this.settings;
  }
  async updateSettings(patch: SettingsPatch): Promise<Settings> {
    this.settings = { ...this.settings, ...patch };
    localStorage.setItem('rd-settings', JSON.stringify(this.settings));
    return this.settings;
  }

  async getCapabilities(): Promise<Capabilities> {
    return {
      control: false,
      missingPermissions: [],
      elevation: 'unavailable',
      service: 'unavailable',
    };
  }
  async requestPermission(): Promise<void> {}
  async restartElevated(): Promise<boolean> {
    return false;
  }
  async showElevationRequest(): Promise<void> {}
  async changeService(): Promise<ServiceChange> {
    return { result: 'failed', status: 'unavailable' };
  }

  async getUpdate(): Promise<UpdateState> {
    return { status: 'none' };
  }
  onUpdate(): Unsubscribe {
    return noop;
  }
  async installUpdate(): Promise<void> {}

  // Sessions need the main process, so the browser preview is always offline.
  async setTeacherKey(): Promise<void> {}
  async getConnection(): Promise<ConnectionState> {
    return { status: 'offline', error: null, deviceId: null, hasTeacherKey: false };
  }
  onConnection(): Unsubscribe {
    return noop;
  }
  async getOtp(): Promise<string> {
    return '7K3P9X';
  }
  async renewOtp(): Promise<void> {}
  onOtp(): Unsubscribe {
    return noop;
  }
  async checkOtp(): Promise<null> {
    return null;
  }
  readonly contacts: ContactsApi = {
    list: async () => [],
    save: async () => [],
    remove: async () => [],
    connected: async () => [],
    export: async () => false,
    import: async () => null,
    onOnline: () => noop,
  };
  async requestSession(): Promise<void> {}
  async respondToSession(): Promise<null> {
    return null;
  }
  async setControlMode(): Promise<ControlMode> {
    return 'view-only';
  }
  async selectScreen(): Promise<void> {}
  async getThumbnails(): Promise<ScreenThumbnail[]> {
    return [];
  }
  sendInput(): void {}
  async enableClipboard(): Promise<void> {}
  async applyClipboard(): Promise<void> {}
  async applyClipboardImage(): Promise<void> {}
  readonly files: FilesApi = {
    run: async () => NO_FILES,
    openReader: async () => NO_FILES,
    read: async () => NO_FILES,
    openWriter: async () => NO_FILES,
    write: async () => NO_FILES,
    close: async () => undefined,
    pathOf: () => '',
  };
  async endSession(): Promise<void> {}
  async setSessionInterrupted(): Promise<void> {}
  showPointer(): void {}
  async sendSignal(): Promise<void> {}
  onSession(): Unsubscribe {
    return noop;
  }
  async getBannerInfo(): Promise<BannerInfo | null> {
    return {
      teacherName: 'Anna',
      hotkey: 'Ctrl+Alt+Shift+Q',
      mode: 'control',
      reconnecting: false,
    };
  }
  onBannerInfo(): Unsubscribe {
    return noop;
  }
  async stopFromBanner(): Promise<void> {}
}

@Injectable({ providedIn: 'root' })
export class DesktopApi {
  readonly api: RemoteDeskApi = window.remoteDesk ?? new BrowserFallbackApi();
  readonly isElectron = window.remoteDesk !== undefined;
}
