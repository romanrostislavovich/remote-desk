import type { Settings, SettingsPatch } from './settings';

export interface AppInfo {
  version: string;
  platform: 'windows' | 'macos' | 'linux';
  profile: string | null;
}

export interface DisplayInfo {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  scaleFactor: number;
  primary: boolean;
}

export type DisplaysResult =
  | { available: true; nativeVersion: string; displays: DisplayInfo[] }
  | { available: false; reason: string };

/** API exposed by the preload script as `window.remoteDesk`. */
export interface RemoteDeskApi {
  getAppInfo(): Promise<AppInfo>;
  getDisplays(): Promise<DisplaysResult>;
  getSettings(): Promise<Settings>;
  updateSettings(patch: SettingsPatch): Promise<Settings>;
}

export const IPC = {
  getAppInfo: 'app:get-info',
  getDisplays: 'native:get-displays',
  getSettings: 'settings:get',
  updateSettings: 'settings:update',
} as const;
