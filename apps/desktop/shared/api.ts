import type {
  CaptureFailure,
  ControlMode,
  Elevation,
  ErrorCode,
  FileConflict,
  FileErrorCode,
  FileListing,
  FileOperation,
  IceServer,
  InputEvent,
  Obstacle,
  PointerMessage,
  RtcMessage,
  ScreenInfo,
  SessionEndReason,
  SkippedFile,
  TransferItem,
  TransferTotal,
} from '@remote-desk/protocol';
import type { Contact, ContactEdit } from './contacts';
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
  /** Windows: its number among the display devices, as used by the GDI capture. */
  captureIndex?: number | undefined;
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
  elevation: Elevation;
  service: ServiceStatus;
}

/**
 * The RemoteDesk service (ADR-0002, stage 2). `unavailable`: not Windows, no addon, or the app is
 * not installed into Program Files.
 */
export type ServiceStatus = 'unavailable' | 'not-installed' | 'stopped' | 'running';

/** What came of installing or removing the service. `declined`: the UAC prompt was refused. */
export interface ServiceChange {
  result: 'done' | 'declined' | 'failed';
  status: ServiceStatus;
}

/** A newer version of the app. `manual`: only the download page can be opened. */
export type UpdateState =
  | { status: 'none' }
  | { status: 'available'; version: string; manual: boolean }
  | { status: 'downloading'; version: string; percent: number }
  | { status: 'failed'; version: string };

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
  /**
   * The request said that the teacher can answer Windows prompts (the RemoteDesk service). Without
   * it the service is not used, even if it runs.
   */
  windowsPrompts: boolean;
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

/** `attemptsLeft` is 0 when the password has been replaced and the session has ended. */
export type OtpResult = { ok: true } | { ok: false; attemptsLeft: number };

export type ImportResult = { ok: true; added: number; contacts: Contact[] } | { ok: false };

/** Students of the teacher. Every change resolves to the new list. */
export interface ContactsApi {
  list(): Promise<Contact[]>;
  save(contact: ContactEdit): Promise<Contact[]>;
  remove(deviceId: string): Promise<Contact[]>;
  /** A session has started: adds the student or updates the date. */
  connected(deviceId: string, studentName: string): Promise<Contact[]>;
  /** Asks for a file; false if the teacher has cancelled. */
  export(): Promise<boolean>;
  /** Asks for a file; null if the teacher has cancelled. */
  import(): Promise<ImportResult | null>;
  /** Ids of the students that are online, whenever the server reports them. */
  onOnline(listener: (deviceIds: string[]) => void): Unsubscribe;
}

/** What the main process tells the renderer about the current session. */
export type SessionEvent =
  /** Somebody connects to this computer and has to prove that they know the password. */
  | { type: 'incoming'; teacherName: string }
  /** They do: now the student decides. */
  | { type: 'consent'; screens: ScreenInfo[] }
  | ({ type: 'screens' } & ScreensState)
  | { type: 'ready'; sessionId: string; iceServers: IceServer[]; relayOnly: boolean }
  | { type: 'signal'; message: RtcMessage }
  | { type: 'clipboard'; text: string }
  /** An image copied on this computer, PNG. */
  | { type: 'clipboard-image'; png: Uint8Array }
  | { type: 'file-activity'; activity: FileActivity }
  /**
   * Something keeps the teacher's input away, or does not any more. `assisted`: the service
   * passes the input there and sends pictures of a secure desktop.
   */
  | { type: 'obstacle'; obstacle: Obstacle | null; assisted: boolean }
  /** The service passes the teacher's input in this session, or does not any more. */
  | { type: 'service'; active: boolean }
  /** A picture of the secure desktop (JPEG) for the monitor the teacher sees. */
  | { type: 'secure-frame'; image: Uint8Array }
  /**
   * The server has the session again after a lost connection of either side: time to restore the
   * peer connection (ICE restart) if it is broken.
   */
  | { type: 'resumed' }
  | { type: 'ended'; reason: SessionEndReason; detail?: CaptureFailure | undefined }
  | { type: 'request-failed'; code: ErrorCode | 'NOT_CONNECTED' };

/** Content of the "session is active" banner on the student's screen. */
export interface BannerInfo {
  teacherName: string;
  hotkey: string;
  mode: ControlMode;
  /** The connection to the teacher is broken and being restored. */
  reconnecting: boolean;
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
  /**
   * Student: restart with administrator rights, after a Windows prompt. The app quits if it
   * resolves to true; false means that the student has refused or that it is not possible.
   */
  restartElevated(): Promise<boolean>;
  /** Student: the teacher asks for these rights; brings the window to the student's attention. */
  showElevationRequest(visible: boolean): Promise<void>;
  /** Student: install or remove the service, after a Windows prompt. Not during a session. */
  changeService(action: 'install' | 'remove'): Promise<ServiceChange>;

  getUpdate(): Promise<UpdateState>;
  onUpdate(listener: (state: UpdateState) => void): Unsubscribe;
  /** Downloads and installs it, then the app restarts. Has no effect during a session. */
  installUpdate(): Promise<void>;

  setTeacherKey(key: string): Promise<void>;
  getConnection(): Promise<ConnectionState>;
  onConnection(listener: (state: ConnectionState) => void): Unsubscribe;

  /** Student: the password to tell the teacher. */
  getOtp(): Promise<string>;
  renewOtp(): Promise<void>;
  onOtp(listener: (otp: string) => void): Unsubscribe;
  /** Student: the password that came from the teacher; null if none is expected. */
  checkOtp(otp: string): Promise<OtpResult | null>;

  contacts: ContactsApi;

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
  /** An image copied on the other computer: a PNG encoded again by the renderer. */
  applyClipboardImage(png: Uint8Array): Promise<void>;
  files: FilesApi;
  endSession(reason: SessionEndReason): Promise<void>;
  /** Student: the peer connection is broken and being restored, or works again. */
  setSessionInterrupted(interrupted: boolean): Promise<void>;
  /** Student: the teacher's pointer. The main process shows it only in control mode. */
  showPointer(message: PointerMessage): void;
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
  restartElevated: 'app:restart-elevated',
  showElevationRequest: 'app:show-elevation-request',
  changeService: 'app:change-service',
  getUpdate: 'update:get',
  updateChanged: 'update:changed',
  installUpdate: 'update:install',
  setTeacherKey: 'connection:set-teacher-key',
  getConnection: 'connection:get',
  connectionChanged: 'connection:changed',
  getOtp: 'otp:get',
  renewOtp: 'otp:renew',
  otpChanged: 'otp:changed',
  checkOtp: 'otp:check',
  contactsList: 'contacts:list',
  contactsSave: 'contacts:save',
  contactsRemove: 'contacts:remove',
  contactsConnected: 'contacts:connected',
  contactsExport: 'contacts:export',
  contactsImport: 'contacts:import',
  contactsOnline: 'contacts:online',
  requestSession: 'session:request',
  respondToSession: 'session:respond',
  setControlMode: 'session:set-mode',
  selectScreen: 'session:select-screen',
  getThumbnails: 'session:get-thumbnails',
  sendInput: 'session:input',
  clipboardEnable: 'clipboard:enable',
  clipboardApply: 'clipboard:apply',
  clipboardApplyImage: 'clipboard:apply-image',
  filesRun: 'files:run',
  filesOpenReader: 'files:open-reader',
  filesRead: 'files:read',
  filesOpenWriter: 'files:open-writer',
  filesWrite: 'files:write',
  filesClose: 'files:close',
  endSession: 'session:end',
  setSessionInterrupted: 'session:interrupted',
  showPointer: 'session:pointer',
  sendSignal: 'session:signal',
  sessionEvent: 'session:event',
  getBannerInfo: 'banner:get-info',
  bannerInfoChanged: 'banner:info-changed',
  stopFromBanner: 'banner:stop',
} as const;
