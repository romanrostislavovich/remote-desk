import type {
  ClientMessage,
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
  show(): Promise<void>;
  hide(): void;
}

export interface SessionManagerOptions {
  send: (message: ClientMessage) => boolean;
  emit: (event: SessionEvent) => void;
  indicators: Indicators;
  /** Brings the app to the student's attention while a decision is pending. */
  setAttention: (needed: boolean) => void;
}

type Session =
  | { role: 'teacher'; id: string | null }
  | { role: 'student'; id: string; phase: 'pending' | 'accepting' | 'active' };

/**
 * Owns the session state in the main process. The renderer runs WebRTC, but whether the screen
 * may be captured is decided here: only after consent and with the indicators on screen.
 */
export class SessionManager {
  private session: Session | null = null;
  private consentTimer: NodeJS.Timeout | undefined;

  constructor(private readonly options: SessionManagerOptions) {}

  get captureAllowed(): boolean {
    return this.session?.role === 'student' && this.session.phase === 'active';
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

  /** Student: accept or decline the pending request. */
  async respond(accept: boolean): Promise<boolean> {
    const session = this.session;
    if (session?.role !== 'student' || session.phase !== 'pending') return false;
    if (!accept) {
      this.end('declined');
      return false;
    }
    session.phase = 'accepting';
    clearTimeout(this.consentTimer);
    this.options.setAttention(false);
    try {
      await this.options.indicators.show();
    } catch (err) {
      console.error('Session indicators failed, refusing the session', err);
      if (this.session === session) this.end('capture-failed');
      return false;
    }
    // The session may have ended while the indicators were loading.
    if (this.session !== session) return false;
    session.phase = 'active';
    return true;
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
    this.session = { role: 'student', id: sessionId, phase: 'pending' };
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
      this.options.setAttention(false);
      this.options.indicators.hide();
    }
    this.options.emit({ type: 'ended', reason });
  }
}
