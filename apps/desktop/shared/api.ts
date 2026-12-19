import type { ErrorCode, IceServer, RtcMessage, SessionEndReason } from '@remote-desk/protocol';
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

/** Connection to the signaling server. */
export interface ConnectionState {
  /**
   * `setup-required`: the teacher has not entered a name and a key yet.
   * `offline`: lost, will be retried. `rejected`: refused by the server, see `error`.
   */
  status: 'setup-required' | 'connecting' | 'online' | 'offline' | 'rejected';
  error: ErrorCode | null;
  /** This computer's id; null in teacher mode. */
  deviceId: string | null;
  /** The key itself never leaves the main process. */
  hasTeacherKey: boolean;
}

/** What the main process tells the renderer about the current session. */
export type SessionEvent =
  | { type: 'incoming'; teacherName: string }
  | { type: 'ready'; sessionId: string; iceServers: IceServer[] }
  | { type: 'signal'; message: RtcMessage }
  | { type: 'ended'; reason: SessionEndReason }
  | { type: 'request-failed'; code: ErrorCode | 'NOT_CONNECTED' };

/** Content of the "session is active" banner on the student's screen. */
export interface BannerInfo {
  teacherName: string;
  hotkey: string;
}

export type Unsubscribe = () => void;

/** API exposed by the preload script as `window.remoteDesk`. */
export interface RemoteDeskApi {
  getAppInfo(): Promise<AppInfo>;
  getDisplays(): Promise<DisplaysResult>;
  getSettings(): Promise<Settings>;
  updateSettings(patch: SettingsPatch): Promise<Settings>;

  setTeacherKey(key: string): Promise<void>;
  getConnection(): Promise<ConnectionState>;
  onConnection(listener: (state: ConnectionState) => void): Unsubscribe;

  /** Teacher: ask a student device for a session. */
  requestSession(deviceId: string): Promise<void>;
  /**
   * Student: answer the incoming request. Resolves to true once the session is active, i.e. the
   * frame, the banner and the hotkey are in place and screen capture is allowed.
   */
  respondToSession(accept: boolean): Promise<boolean>;
  endSession(reason: SessionEndReason): Promise<void>;
  sendSignal(message: RtcMessage): Promise<void>;
  onSession(listener: (event: SessionEvent) => void): Unsubscribe;

  getBannerInfo(): Promise<BannerInfo | null>;
  stopFromBanner(): Promise<void>;
}

export const IPC = {
  getAppInfo: 'app:get-info',
  getDisplays: 'native:get-displays',
  getSettings: 'settings:get',
  updateSettings: 'settings:update',
  setTeacherKey: 'connection:set-teacher-key',
  getConnection: 'connection:get',
  connectionChanged: 'connection:changed',
  requestSession: 'session:request',
  respondToSession: 'session:respond',
  endSession: 'session:end',
  sendSignal: 'session:signal',
  sessionEvent: 'session:event',
  getBannerInfo: 'banner:get-info',
  stopFromBanner: 'banner:stop',
} as const;
