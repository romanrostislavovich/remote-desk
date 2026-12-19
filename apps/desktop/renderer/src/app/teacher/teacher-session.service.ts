import { Injectable, computed, inject, signal } from '@angular/core';
import type {
  ControlMessage,
  ControlMode,
  InputEvent,
  Os,
  SessionEndReason,
} from '@remote-desk/protocol';
import type { SessionEvent } from '../../../../shared/api';
import { DesktopApi } from '../core/desktop-api';
import { TeacherPeer } from '../rtc/peer';

type RequestError = Extract<SessionEvent, { type: 'request-failed' }>['code'];

export interface TeacherSessionState {
  phase: 'idle' | 'connecting' | 'waiting-consent' | 'active';
  studentName: string;
  studentOs: Os;
  /** The most the student has allowed. */
  access: ControlMode;
  mode: ControlMode;
  /** Why the previous attempt or session ended; shown until the next one. */
  endReason: SessionEndReason | null;
  error: RequestError | null;
}

const IDLE: TeacherSessionState = {
  phase: 'idle',
  studentName: '',
  studentOs: 'windows',
  access: 'view-only',
  mode: 'view-only',
  endReason: null,
  error: null,
};

/** Teacher side of a session: request, waiting for consent, receiving the picture. */
@Injectable({ providedIn: 'root' })
export class TeacherSession {
  private readonly api = inject(DesktopApi).api;
  private readonly current = signal<TeacherSessionState>(IDLE);
  private readonly incoming = signal<MediaStream | null>(null);
  readonly state = this.current.asReadonly();
  /** The picture; never exposed before the student has allowed the session. */
  readonly stream = computed(() => (this.current().phase === 'active' ? this.incoming() : null));

  private peer: TeacherPeer | null = null;

  constructor() {
    this.api.onSession((event) => this.onEvent(event));
  }

  async connect(deviceId: string): Promise<void> {
    if (this.current().phase !== 'idle') return;
    this.current.set({ ...IDLE, phase: 'connecting' });
    await this.api.requestSession(deviceId);
  }

  async disconnect(): Promise<void> {
    await this.api.endSession('teacher-ended');
  }

  setMode(mode: ControlMode): void {
    const { phase, access } = this.current();
    if (phase !== 'active' || (mode === 'control' && access !== 'control')) return;
    this.current.update((s) => ({ ...s, mode }));
    this.peer?.setMode(mode);
  }

  sendInput(event: InputEvent): void {
    this.peer?.sendInput(event);
  }

  private onEvent(event: SessionEvent): void {
    if (this.current().phase === 'idle') return; // a student session, not ours
    switch (event.type) {
      case 'request-failed':
        this.current.set({ ...IDLE, error: event.code });
        break;
      case 'ready':
        this.peer = new TeacherPeer({
          sessionId: event.sessionId,
          iceServers: event.iceServers,
          send: (message) => void this.api.sendSignal(message),
          onFailed: () => void this.api.endSession('connection-failed'),
          onControl: (message) => this.onControl(message),
          onTrack: (stream) => this.incoming.set(stream),
        });
        break;
      case 'signal':
        this.peer?.handleSignal(event.message);
        break;
      case 'ended':
        this.peer?.close();
        this.peer = null;
        this.incoming.set(null);
        // The teacher knows about their own click; no need to explain it.
        this.current.set({
          ...IDLE,
          endReason: event.reason === 'teacher-ended' ? null : event.reason,
        });
        break;
      case 'incoming':
        break;
    }
  }

  private onControl(message: ControlMessage): void {
    switch (message.type) {
      case 'auth.pending-consent':
        this.current.update((s) =>
          s.phase === 'connecting' ? { ...s, phase: 'waiting-consent' } : s,
        );
        break;
      case 'auth.ok':
        this.current.update((s) => ({
          ...s,
          phase: 'active',
          studentName: message.studentName,
          studentOs: message.os,
          access: message.access,
          mode: message.access,
        }));
        break;
      case 'control.mode':
        break; // only the teacher sends it
    }
  }
}
