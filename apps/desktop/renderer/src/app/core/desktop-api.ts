import { Injectable } from '@angular/core';
import type { AppInfo, DisplaysResult, RemoteDeskApi } from '../../../../shared/api';
import { parseSettings, type Settings, type SettingsPatch } from '../../../../shared/settings';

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
}

@Injectable({ providedIn: 'root' })
export class DesktopApi {
  readonly api: RemoteDeskApi = window.remoteDesk ?? new BrowserFallbackApi();
  readonly isElectron = window.remoteDesk !== undefined;
}
