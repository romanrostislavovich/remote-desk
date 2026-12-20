import type {
  ControlMode,
  ErrorCode,
  FileConflict,
  FileErrorCode,
  FileListing,
  FileOperation,
  IceServer,
  InputEvent,
  RtcMessage,
  ScreenInfo,
  SessionEndReason,
  SkippedFile,
  TransferItem,
  TransferTotal,
} from '@remote-desk/protocol';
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

/** A macOS privacy setting that only the user can turn on. */
export type SystemPermission = 'screen' | 'input';

export interface Capabilities {
  /** The teacher's input can be applied on this computer. */
  control: boolean;
  missingPermissions: SystemPermission[];
}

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

export interface ScreensState {
  /** All monitors while the student decides, then only the allowed ones. */
  screens: ScreenInfo[];
  /** The monitor to show; null until the student has agreed. */
  activeId: string | null;
}

/** The student's decision. */
export interface Consent {
  access: ControlMode;
  /** Monitors the teacher may see. */
  screenIds: string[];
}

/** What the student has really given. */
export interface Grant extends ScreensState {
  access: ControlMode;
}

export interface ScreenThumbnail {
  screenId: string;
  /** JPEG data URL. */
  image: string;
}

/** Something the teacher did with the files of this computer. */
export interface FileActivity {
  action: 'sent' | 'received' | 'created' | 'renamed' | 'deleted';
  path: string;
  time: number;
}

export type FileResult<T> = { ok: true; value: T } | { ok: false; code: FileErrorCode };

/** Part of a transfer as it goes between the disk and the data channel. */
export type TransferPart = TransferItem | { type: 'chunk'; data: Uint8Array };

export interface TransferResult {
  files: number;
  skippedCount: number;
  /** The first of them. */
  skipped: SkippedFile[];
}

/**
 * Files of this computer. Works only during a session: for the teacher always, for the student
 * while the teacher is allowed to control and does so.
 */
export interface FilesApi {
  run(operation: FileOperation): Promise<FileResult<FileListing | null>>;
  openReader(id: number, sources: string[]): Promise<FileResult<TransferTotal>>;
  /** The next parts; the last one is `done`. */
  read(id: number): Promise<FileResult<TransferPart[]>>;
  openWriter(
    id: number,
    options: { targetFolder: string; conflict: FileConflict; bytes: number },
  ): Promise<FileResult<null>>;
  write(id: number, parts: TransferPart[]): Promise<FileResult<TransferResult>>;
  /** Ends a transfer at any point and removes an incomplete file. */
  close(id: number): Promise<void>;
  /** Path of a file dropped on the window. */
  pathOf(file: File): string;
}

/** What the main process tells the renderer about the current session. */
export type SessionEvent =
  | { type: 'incoming'; teacherName: string; screens: ScreenInfo[] }
  | ({ type: 'screens' } & ScreensState)
  | { type: 'ready'; sessionId: string; iceServers: IceServer[] }
  | { type: 'signal'; message: RtcMessage }
  | { type: 'clipboard'; text: string }
  | { type: 'file-activity'; activity: FileActivity }
  | { type: 'ended'; reason: SessionEndReason }
  | { type: 'request-failed'; code: ErrorCode | 'NOT_CONNECTED' };

/** Content of the "session is active" banner on the student's screen. */
export interface BannerInfo {
  teacherName: string;
  hotkey: string;
  mode: ControlMode;
}

export type Unsubscribe = () => void;

/** API exposed by the preload script as `window.remoteDesk`. */
export interface RemoteDeskApi {
  getAppInfo(): Promise<AppInfo>;
  getDisplays(): Promise<DisplaysResult>;
  getSettings(): Promise<Settings>;
  updateSettings(patch: SettingsPatch): Promise<Settings>;

  getCapabilities(): Promise<Capabilities>;
  requestPermission(permission: SystemPermission): Promise<void>;

  setTeacherKey(key: string): Promise<void>;
  getConnection(): Promise<ConnectionState>;
  onConnection(listener: (state: ConnectionState) => void): Unsubscribe;

  /** Teacher: ask a student device for a session. */
  requestSession(deviceId: string): Promise<void>;
  /**
   * Student: answer the incoming request, null to decline.
   * Resolves once the session is active, i.e. the frame, the banner and the hotkey are in place
   * and screen capture is allowed; to null if there is no session.
   */
  respondToSession(consent: Consent | null): Promise<Grant | null>;
  /** Student: the teacher wants to switch the mode. Resolves to the mode that is in effect. */
  setControlMode(mode: ControlMode): Promise<ControlMode>;
  /** Student: the teacher wants another monitor. Answered with a `screens` event if allowed. */
  selectScreen(screenId: string): Promise<void>;
  /** Student: pictures of the allowed monitors; empty without an active session. */
  getThumbnails(): Promise<ScreenThumbnail[]>;
  /** Student: input of the teacher. The main process decides whether to apply it. */
  sendInput(event: InputEvent): void;
  /** Copied text comes as a `clipboard` event. Has an effect only while sharing is allowed. */
  enableClipboard(enabled: boolean): Promise<void>;
  /** Text copied on the other computer. */
  applyClipboard(text: string): Promise<void>;
  files: FilesApi;
  endSession(reason: SessionEndReason): Promise<void>;
  sendSignal(message: RtcMessage): Promise<void>;
  onSession(listener: (event: SessionEvent) => void): Unsubscribe;

  getBannerInfo(): Promise<BannerInfo | null>;
  onBannerInfo(listener: (info: BannerInfo) => void): Unsubscribe;
  stopFromBanner(): Promise<void>;
}

export const IPC = {
  getAppInfo: 'app:get-info',
  getDisplays: 'native:get-displays',
  getSettings: 'settings:get',
  updateSettings: 'settings:update',
  getCapabilities: 'app:get-capabilities',
  requestPermission: 'app:request-permission',
  setTeacherKey: 'connection:set-teacher-key',
  getConnection: 'connection:get',
  connectionChanged: 'connection:changed',
  requestSession: 'session:request',
  respondToSession: 'session:respond',
  setControlMode: 'session:set-mode',
  selectScreen: 'session:select-screen',
  getThumbnails: 'session:get-thumbnails',
  sendInput: 'session:input',
  clipboardEnable: 'clipboard:enable',
  clipboardApply: 'clipboard:apply',
  filesRun: 'files:run',
  filesOpenReader: 'files:open-reader',
  filesRead: 'files:read',
  filesOpenWriter: 'files:open-writer',
  filesWrite: 'files:write',
  filesClose: 'files:close',
  endSession: 'session:end',
  sendSignal: 'session:signal',
  sessionEvent: 'session:event',
  getBannerInfo: 'banner:get-info',
  bannerInfoChanged: 'banner:info-changed',
  stopFromBanner: 'banner:stop',
} as const;
