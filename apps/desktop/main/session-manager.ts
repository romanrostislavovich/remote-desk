import type {
  ClientMessage,
  ControlMode,
  RtcMessage,
  ServerMessage,
  SessionEndReason,
} from '@remote-desk/protocol';
import type { SessionEvent } from '../shared/api';

export const CONSENT_TIMEOUT_MS = 60_000;

/** Frame, banner and hotkey that tell the student a session is active. */
export interface Indicators {
  /** Called when a request comes in, so that `show` is instant later. */
  prepare(teacherName: string): void;
  /** Resolves when everything is visible; rejects if the student would not be informed. */
  show(mode: ControlMode): Promise<void>;
  setMode(mode: ControlMode): void;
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
  /** The teacher may not control any more: release everything that is pressed. */
  onControlEnd: () => void;
}

type Session =
  | { role: 'teacher'; id: string | null }
  | {
      role: 'student';
      id: string;
      phase: 'pending' | 'accepting' | 'active';
      /** The most the student has agreed to. */
      access: ControlMode;
      /** What the teacher has switched to; never more than `access`. */
      mode: ControlMode;
    };

/**
 * Owns the session state in the main process. The renderer runs WebRTC, but whether the screen
 * may be captured and input applied is decided here: only after consent and with the indicators
 * on screen.
 */
export class SessionManager {
  private session: Session | null = null;
  private consentTimer: NodeJS.Timeout | undefined;

  constructor(private readonly options: SessionManagerOptions) {}

  get captureAllowed(): boolean {
    return this.session?.role === 'student' && this.session.phase === 'active';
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

  /** Teacher: ask for a session. */
  request(deviceId: string): void {
    if (this.session) return;
    this.session = { role: 'teacher', id: null };
    if (!this.options.send({ type: 'session.request', deviceId })) {
      this.session = null;
      this.options.emit({ type: 'request-failed', code: 'NOT_CONNECTED' });
    }
  }

  /** Student: accept the pending request with the given access, or decline it with null. */
  async respond(access: ControlMode | null): Promise<ControlMode | null> {
    const session = this.session;
    if (session?.role !== 'student' || session.phase !== 'pending') return null;
    if (!access) {
      this.end('declined');
      return null;
    }
    session.access = access === 'control' && this.options.canControl() ? 'control' : 'view-only';
    session.mode = session.access;
    session.phase = 'accepting';
    clearTimeout(this.consentTimer);
    this.options.setAttention(false);
    try {
      await this.options.indicators.show(session.mode);
    } catch (err) {
      console.error('Session indicators failed, refusing the session', err);
      if (this.session === session) this.end('capture-failed');
      return null;
    }
    // The session may have ended while the indicators were loading.
    if (this.session !== session) return null;
    session.phase = 'active';
    return session.access;
  }

  /** Student: the teacher switched the mode. Cannot go beyond what the student allowed. */
  setMode(mode: ControlMode): ControlMode {
    const session = this.session;
    if (session?.role !== 'student' || session.phase !== 'active') return 'view-only';
    if (mode === session.mode || (mode === 'control' && session.access !== 'control')) {
      return session.mode;
    }
    session.mode = mode;
    if (mode === 'view-only') this.options.onControlEnd();
    this.options.indicators.setMode(mode);
    return mode;
  }

  /** Ends the current session from this side. */
  end(reason: SessionEndReason): void {
    const session = this.session;
    if (!session) return;
    if (session.id) this.options.send({ type: 'session.end', sessionId: session.id, reason });
    this.finish(reason);
  }

  /** Ends the session because of the hotkey, the banner, or the app window closing. */
  stop(): void {
    if (this.session?.role === 'teacher') this.end('teacher-ended');
    else this.end(this.captureAllowed ? 'student-ended' : 'declined');
  }

  connectionLost(): void {
    if (this.session) this.finish('peer-disconnected');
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
        if (this.session?.id === message.sessionId) this.finish(message.reason);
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
        break;
    }
  }

  private onIncoming(sessionId: string, teacherName: string): void {
    if (this.session) this.finish('peer-disconnected');
    this.session = {
      role: 'student',
      id: sessionId,
      phase: 'pending',
      access: 'view-only',
      mode: 'view-only',
    };
    this.consentTimer = setTimeout(() => this.end('consent-timeout'), CONSENT_TIMEOUT_MS);
    this.options.indicators.prepare(teacherName);
    this.options.setAttention(true);
    this.options.emit({ type: 'incoming', teacherName });
  }

  private onReady(message: Extract<ServerMessage, { type: 'session.ready' }>): void {
    const { sessionId, iceServers } = message;
    if (this.session?.role === 'teacher' && !this.session.id) this.session.id = sessionId;
    if (this.session?.id !== sessionId) {
      // The teacher cancelled before the server answered.
      this.options.send({ type: 'session.end', sessionId, reason: 'teacher-ended' });
      return;
    }
    this.options.emit({ type: 'ready', sessionId, iceServers });
  }

  private finish(reason: SessionEndReason): void {
    const role = this.session?.role;
    this.session = null;
    clearTimeout(this.consentTimer);
    if (role === 'student') {
      this.options.onControlEnd();
      this.options.setAttention(false);
      this.options.indicators.hide();
    }
    this.options.emit({ type: 'ended', reason });
  }
}
