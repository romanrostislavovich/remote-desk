import {
  SESSION_RECOVERY_MS,
  type CaptureFailure,
  type ClientMessage,
  type ControlMode,
  type PointerMessage,
  type RtcMessage,
  type ScreenInfo,
  type ServerMessage,
  type SessionEndReason,
} from '@remote-desk/protocol';
import type { Consent, Grant, OtpResult, SessionEvent } from '../shared/api';

export const CONSENT_TIMEOUT_MS = 60_000;
/** Long enough to ask the student again after a typo. */
export const OTP_TIMEOUT_MS = 120_000;

/** Frame, banner and hotkey that tell the student a session is active. */
export interface Indicators {
  /** Called when the student is asked, so that `show` is instant later. */
  prepare(teacherName: string): void;
  /** Resolves when everything is visible; rejects if the student would not be informed. */
  show(mode: ControlMode, screenId: string): Promise<void>;
  setMode(mode: ControlMode): void;
  /** The connection to the teacher is broken and being restored, or works again. */
  setReconnecting(reconnecting: boolean): void;
  /** The teacher's pointer on the monitor that they see. */
  showPointer(message: PointerMessage): void;
  /** Marks the monitor that the teacher sees. */
  setScreen(screenId: string): void;
  hide(): void;
}

export interface SessionManagerOptions {
  send: (message: ClientMessage) => boolean;
  emit: (event: SessionEvent) => void;
  indicators: Indicators;
  /** Brings the app to the student's attention while a decision is pending. */
  setAttention: (needed: boolean) => void;
  /** Whether input can be applied on this computer at all. */
  canControl: () => boolean;
  /** Control ended or moved to another monitor: release everything that is pressed. */
  releaseInput: () => void;
  /** Files and clipboard may not be shared any more. */
  sharingEnded: () => void;
  /** The password of this computer; `check` replaces it after too many wrong attempts. */
  otp: { check(input: string): OtpResult; renew(): void };
  /** For tests of the relay: do not try a direct connection. */
  relayOnly: boolean;
  /** All connected monitors. */
  listScreens: () => ScreenInfo[];
}

/** Whether a session can outlive a lost connection to the server. */
interface Recovery {
  /** From `session.ready`; proves to the server that a new connection belongs to this side. */
  token: string | null;
  /** The connection to the server is lost; the session waits for it. */
  offline: boolean;
}

type Session =
  | ({ role: 'teacher'; id: string | null } & Recovery)
  | ({
      role: 'student';
      id: string;
      teacherName: string;
      /** `otp`: the teacher has not proved yet that they know the password. */
      phase: 'otp' | 'pending' | 'accepting' | 'active';
      /** The most the student has agreed to. */
      access: ControlMode;
      /** What the teacher has switched to; never more than `access`. */
      mode: ControlMode;
      /** Monitors the student has agreed to show. One connected later is not among them. */
      allowedScreens: ReadonlySet<string>;
      activeScreen: string | null;
    } & Recovery);

/** A session ended while the server was not reachable: the server is told when it is. */
interface UnsentEnd {
  sessionId: string;
  token: string;
  reason: SessionEndReason;
  detail: CaptureFailure | undefined;
  at: number;
}

/**
 * Owns the session state in the main process. The renderer runs WebRTC, but whether the screen
 * may be captured and input applied is decided here: only after the one-time password, consent and
 * with the indicators on screen.
 */
export class SessionManager {
  private session: Session | null = null;
  /** For the password, then for the consent. */
  private answerTimer: NodeJS.Timeout | undefined;
  /** Gives up on a session that has not got its connection to the server back. */
  private recoveryTimer: NodeJS.Timeout | undefined;
  private unsentEnd: UnsentEnd | null = null;

  constructor(private readonly options: SessionManagerOptions) {}

  /** Also while the other side is only connecting. */
  get busy(): boolean {
    return this.session !== null;
  }

  get captureAllowed(): boolean {
    return this.session?.role === 'student' && this.session.phase === 'active';
  }

  /** The only monitor that may be captured and receive the pointer; null without consent. */
  get activeScreenId(): string | null {
    return this.session?.role === 'student' && this.session.phase === 'active'
      ? this.session.activeScreen
      : null;
  }

  /** Connected monitors that the teacher may see; empty without consent. */
  get visibleScreens(): ScreenInfo[] {
    const session = this.session;
    if (session?.role !== 'student') return [];
    return this.options.listScreens().filter(({ id }) => session.allowedScreens.has(id));
  }

  /** Checked for every single input event. */
  get inputAllowed(): boolean {
    return (
      this.session?.role === 'student' &&
      this.session.phase === 'active' &&
      this.session.access === 'control' &&
      this.session.mode === 'control'
    );
  }

  /**
   * Files and clipboard of this computer. The student gives them together with the control; the
   * teacher works with their own ones. Also checked for every operation.
   */
  get sharingAllowed(): boolean {
    return this.inputAllowed || (this.session?.role === 'teacher' && this.session.id !== null);
  }

  /** Teacher: ask for a session. */
  request(deviceId: string): void {
    if (this.session) return;
    this.session = { role: 'teacher', id: null, token: null, offline: false };
    if (!this.options.send({ type: 'session.request', deviceId })) {
      this.session = null;
      this.options.emit({ type: 'request-failed', code: 'NOT_CONNECTED' });
    }
  }

  /** Student: the password from the teacher. The student is asked only after the right one. */
  checkOtp(input: string): OtpResult | null {
    const session = this.session;
    if (session?.role !== 'student' || session.phase !== 'otp') return null;
    const result = this.options.otp.check(input);
    if (!result.ok) {
      if (result.attemptsLeft === 0) this.end('too-many-attempts');
      return result;
    }
    session.phase = 'pending';
    clearTimeout(this.answerTimer);
    this.answerTimer = setTimeout(() => this.end('consent-timeout'), CONSENT_TIMEOUT_MS);
    this.options.indicators.prepare(session.teacherName);
    this.options.setAttention(true);
    this.options.emit({ type: 'consent', screens: this.options.listScreens() });
    return result;
  }

  /** Student: accept the pending request, or decline it with null. */
  async respond(consent: Consent | null): Promise<Grant | null> {
    const session = this.session;
    if (session?.role !== 'student' || session.phase !== 'pending') return null;
    if (!consent) {
      this.end('declined');
      return null;
    }
    const { access, screenIds } = consent;
    session.access = access === 'control' && this.options.canControl() ? 'control' : 'view-only';
    session.mode = session.access;
    session.allowedScreens = new Set(screenIds);
    session.phase = 'accepting';
    clearTimeout(this.answerTimer);
    this.options.setAttention(false);
    const first = defaultScreen(this.visibleScreens);
    if (!first) {
      this.end('screen-removed');
      return null;
    }
    session.activeScreen = first.id;
    try {
      await this.options.indicators.show(session.mode, first.id);
    } catch (err) {
      console.error('Session indicators failed, refusing the session', err);
      if (this.session === session) this.end('capture-failed', 'indicators');
      return null;
    }
    // The session may have ended while the indicators were loading.
    if (this.session !== session) return null;
    session.phase = 'active';
    return {
      access: session.access,
      screens: this.visibleScreens,
      activeId: session.activeScreen,
    };
  }

  /** Student: the teacher wants to see another monitor. Only the allowed ones are possible. */
  selectScreen(screenId: string): void {
    if (this.activeScreenId === null || this.activeScreenId === screenId) return;
    if (!this.visibleScreens.some(({ id }) => id === screenId)) return;
    this.activateScreen(screenId);
    this.emitScreens();
  }

  /** A monitor was connected, removed or changed. */
  displaysChanged(): void {
    const session = this.session;
    if (session?.role !== 'student' || session.phase === 'otp') return;
    if (session.phase !== 'pending') {
      const screens = this.visibleScreens;
      if (!screens.some(({ id }) => id === session.activeScreen)) {
        const next = defaultScreen(screens);
        if (!next) return this.end('screen-removed');
        this.activateScreen(next.id);
      }
    }
    this.emitScreens();
  }

  /** Student: the teacher switched the mode. Cannot go beyond what the student allowed. */
  setMode(mode: ControlMode): ControlMode {
    const session = this.session;
    if (session?.role !== 'student' || session.phase !== 'active') return 'view-only';
    if (mode === session.mode || (mode === 'control' && session.access !== 'control')) {
      return session.mode;
    }
    session.mode = mode;
    if (mode === 'view-only') {
      this.options.releaseInput();
      this.options.sharingEnded();
    }
    this.options.indicators.setMode(mode);
    return mode;
  }

  /**
   * Student: the teacher's pointer. Like input, only while the teacher controls, and only on the
   * monitor in their picture; it is drawn over the screen and never reaches other programs.
   */
  showPointer(message: PointerMessage): void {
    if (!this.inputAllowed) return;
    if (message.type !== 'pointer.hide' && message.screenId !== this.activeScreenId) return;
    this.options.indicators.showPointer(message);
  }

  /**
   * Student: the peer connection is broken and being restored, or works again. The session goes
   * on, but keys and buttons held by the teacher are released and the banner says what happens.
   */
  setInterrupted(interrupted: boolean): void {
    if (this.session?.role !== 'student' || this.session.phase !== 'active') return;
    if (interrupted) this.options.releaseInput();
    this.options.indicators.setReconnecting(interrupted);
  }

  /** Ends the current session from this side. */
  end(reason: SessionEndReason, detail?: CaptureFailure): void {
    const session = this.session;
    if (!session) return;
    if (session.id) {
      const sent = this.options.send({
        type: 'session.end',
        sessionId: session.id,
        reason,
        detail,
      });
      if (!sent && session.token) {
        // Otherwise the other side would wait for this one until the server gives up.
        this.unsentEnd = {
          sessionId: session.id,
          token: session.token,
          reason,
          detail,
          at: Date.now(),
        };
      }
    }
    this.finish(reason, detail);
  }

  /** Ends the session because of the hotkey, the banner, or the app window closing. */
  stop(): void {
    if (this.session?.role === 'teacher') this.end('teacher-ended');
    else this.end(this.captureAllowed ? 'student-ended' : 'declined');
  }

  /**
   * The connection to the server is gone. `recoverable`: it is being restored, and an active
   * session waits for it (`SESSION_RECOVERY_MS`); the peer connection may even keep working.
   */
  connectionLost(recoverable: boolean): void {
    const session = this.session;
    if (!session) return;
    const active = session.role === 'teacher' || session.phase === 'active';
    if (!recoverable || !session.id || !session.token || !active) {
      this.finish('peer-disconnected');
      return;
    }
    if (session.offline) return;
    session.offline = true;
    this.recoveryTimer = setTimeout(() => {
      if (this.session === session) this.finish('connection-failed');
    }, SESSION_RECOVERY_MS);
  }

  /** Connected to the server again: take the session back, or tell how it ended. */
  connectionRestored(): void {
    const unsent = this.unsentEnd;
    this.unsentEnd = null;
    if (unsent && Date.now() - unsent.at < SESSION_RECOVERY_MS) {
      const { sessionId, token, reason, detail } = unsent;
      this.options.send({ type: 'session.resume', sessionId, resumeToken: token });
      this.options.send({ type: 'session.end', sessionId, reason, detail });
    }
    const session = this.session;
    if (session?.offline && session.id && session.token) {
      this.options.send({
        type: 'session.resume',
        sessionId: session.id,
        resumeToken: session.token,
      });
    }
  }

  /** Forwards a WebRTC message of the renderer to the other side. */
  signal(message: RtcMessage): void {
    if (this.session?.id === message.sessionId) this.options.send(message);
  }

  handle(message: ServerMessage): void {
    switch (message.type) {
      case 'session.incoming':
        this.onIncoming(message.sessionId, message.teacherName);
        break;
      case 'session.ready':
        this.onReady(message);
        break;
      case 'session.end':
        if (this.session?.id === message.sessionId) this.finish(message.reason, message.detail);
        break;
      case 'session.resumed':
        if (this.session?.id !== message.sessionId) break;
        this.session.offline = false;
        clearTimeout(this.recoveryTimer);
        this.options.emit({ type: 'resumed' });
        break;
      case 'rtc.offer':
      case 'rtc.answer':
      case 'rtc.ice':
        if (this.session?.id === message.sessionId) this.options.emit({ type: 'signal', message });
        break;
      case 'error':
        if (this.session?.role === 'teacher' && !this.session.id) {
          this.session = null;
          this.options.emit({ type: 'request-failed', code: message.code });
        } else {
          console.warn(`Server error: ${message.code}`);
        }
        break;
      case 'hello.ok':
      case 'device.status.result':
        break;
    }
  }

  private onIncoming(sessionId: string, teacherName: string): void {
    if (this.session) this.finish('peer-disconnected');
    this.session = {
      role: 'student',
      id: sessionId,
      teacherName,
      phase: 'otp',
      access: 'view-only',
      mode: 'view-only',
      allowedScreens: new Set(),
      activeScreen: null,
      token: null,
      offline: false,
    };
    this.answerTimer = setTimeout(() => this.end('otp-timeout'), OTP_TIMEOUT_MS);
    this.options.emit({ type: 'incoming', teacherName });
  }

  private activateScreen(screenId: string): void {
    if (this.session?.role !== 'student') return;
    this.session.activeScreen = screenId;
    this.options.releaseInput();
    this.options.indicators.setScreen(screenId);
  }

  private emitScreens(): void {
    if (this.session?.role !== 'student') return;
    const { phase, activeScreen } = this.session;
    const screens = phase === 'pending' ? this.options.listScreens() : this.visibleScreens;
    this.options.emit({ type: 'screens', screens, activeId: activeScreen });
  }

  private onReady(message: Extract<ServerMessage, { type: 'session.ready' }>): void {
    const { sessionId, iceServers } = message;
    if (this.session?.role === 'teacher' && !this.session.id) this.session.id = sessionId;
    if (this.session?.id !== sessionId) {
      // The teacher cancelled before the server answered.
      this.options.send({ type: 'session.end', sessionId, reason: 'teacher-ended' });
      return;
    }
    this.session.token = message.resumeToken;
    const { relayOnly } = this.options;
    this.options.emit({ type: 'ready', sessionId, iceServers, relayOnly });
  }

  private finish(reason: SessionEndReason, detail?: CaptureFailure): void {
    const session = this.session;
    const role = session?.role;
    this.session = null;
    // Used: the next session needs a new one.
    if (session?.role === 'student' && session.phase !== 'otp') this.options.otp.renew();
    clearTimeout(this.answerTimer);
    clearTimeout(this.recoveryTimer);
    this.options.sharingEnded();
    if (role === 'student') {
      this.options.releaseInput();
      this.options.setAttention(false);
      this.options.indicators.hide();
    }
    this.options.emit({ type: 'ended', reason, detail });
  }
}

function defaultScreen(screens: ScreenInfo[]): ScreenInfo | undefined {
  return screens.find(({ primary }) => primary) ?? screens[0];
}
