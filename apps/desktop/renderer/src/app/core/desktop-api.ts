import { Injectable } from '@angular/core';
import type {
  AppInfo,
  BannerInfo,
  ConnectionState,
  DisplaysResult,
  RemoteDeskApi,
  Unsubscribe,
} from '../../../../shared/api';
import { parseSettings, type Settings, type SettingsPatch } from '../../../../shared/settings';

const noop = (): void => undefined;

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

  // Sessions need the main process, so the browser preview is always offline.
  async setTeacherKey(): Promise<void> {}
  async getConnection(): Promise<ConnectionState> {
    return { status: 'offline', error: null, deviceId: null, hasTeacherKey: false };
  }
  onConnection(): Unsubscribe {
    return noop;
  }
  async requestSession(): Promise<void> {}
  async respondToSession(): Promise<boolean> {
    return false;
  }
  async endSession(): Promise<void> {}
  async sendSignal(): Promise<void> {}
  onSession(): Unsubscribe {
    return noop;
  }
  async getBannerInfo(): Promise<BannerInfo | null> {
    return { teacherName: 'Anna', hotkey: 'Ctrl+Alt+Shift+Q' };
  }
  async stopFromBanner(): Promise<void> {}
}

@Injectable({ providedIn: 'root' })
export class DesktopApi {
  readonly api: RemoteDeskApi = window.remoteDesk ?? new BrowserFallbackApi();
  readonly isElectron = window.remoteDesk !== undefined;
}
