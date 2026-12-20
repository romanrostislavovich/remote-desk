import { Injectable, computed, effect, inject, signal } from '@angular/core';
import type {
  ControlMessage,
  ControlMode,
  InputEvent,
  Os,
  ScreenInfo,
  SessionEndReason,
} from '@remote-desk/protocol';
import type { SessionEvent } from '../../../../shared/api';
import { DesktopApi } from '../core/desktop-api';
import { FileTransfers } from '../files/file-transfers.service';
import { TeacherPeer } from '../rtc/peer';

type RequestError = Extract<SessionEvent, { type: 'request-failed' }>['code'];

export interface TeacherSessionState {
  phase: 'idle' | 'connecting' | 'waiting-consent' | 'active';
  studentName: string;
  studentOs: Os;
  /** The most the student has allowed. */
  access: ControlMode;
  mode: ControlMode;
  /** Monitors the student has allowed. */
  screens: ScreenInfo[];
  /** The one in the picture; null until the student has told. */
  activeScreenId: string | null;
  /** Data URLs by monitor id. */
  thumbnails: Record<string, string>;
  /** The teacher's own switch of the shared clipboard. */
  clipboard: boolean;
  /** The same of the student. */
  studentClipboard: boolean;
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
  screens: [],
  activeScreenId: null,
  thumbnails: {},
  clipboard: true,
  studentClipboard: true,
  endReason: null,
  error: null,
};

/** Teacher side of a session: request, waiting for consent, receiving the picture. */
@Injectable({ providedIn: 'root' })
export class TeacherSession {
  private readonly api = inject(DesktopApi).api;
  private readonly files = inject(FileTransfers);
  private readonly current = signal<TeacherSessionState>(IDLE);
  private readonly incoming = signal<MediaStream | null>(null);
  readonly state = this.current.asReadonly();
  /** The picture; never exposed before the student has allowed the session. */
  readonly stream = computed(() => (this.current().phase === 'active' ? this.incoming() : null));

  private readonly clipboardShared = computed(() => {
    const { phase, mode, clipboard, studentClipboard } = this.current();
    return phase === 'active' && mode === 'control' && clipboard && studentClipboard;
  });

  private peer: TeacherPeer | null = null;

  constructor() {
    this.api.onSession((event) => this.onEvent(event));
    effect(() => void this.api.enableClipboard(this.clipboardShared()));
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
    this.peer?.send({ type: 'control.mode', mode });
    if (mode === 'view-only') this.files.cancelAll();
  }

  setClipboard(enabled: boolean): void {
    this.current.update((s) => ({ ...s, clipboard: enabled }));
    this.peer?.send({ type: 'clipboard.sync', enabled });
  }

  /** The state changes when the student's computer confirms the switch. */
  selectScreen(screenId: string): void {
    if (screenId === this.current().activeScreenId) return;
    this.peer?.send({ type: 'screens.select', screenId });
  }

  refreshThumbnails(): void {
    this.peer?.send({ type: 'screens.get-thumbnails' });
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
        this.files.connect(this.peer.files);
        break;
      case 'signal':
        this.peer?.handleSignal(event.message);
        break;
      case 'clipboard':
        this.peer?.send({ type: 'clipboard.set', text: event.text });
        break;
      case 'ended':
        this.files.disconnect();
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
      case 'screens':
      case 'file-activity':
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
      case 'screens.list':
        this.current.update((s) => ({
          ...s,
          screens: message.screens,
          activeScreenId: message.activeId,
        }));
        break;
      case 'screens.thumbnail':
        this.current.update((s) =>
          s.screens.some(({ id }) => id === message.screenId)
            ? { ...s, thumbnails: { ...s.thumbnails, [message.screenId]: message.image } }
            : s,
        );
        break;
      case 'clipboard.set':
        void this.api.applyClipboard(message.text);
        break;
      case 'clipboard.sync':
        this.current.update((s) => ({ ...s, studentClipboard: message.enabled }));
        break;
      case 'control.mode':
      case 'screens.select':
      case 'screens.get-thumbnails':
        break; // only the teacher sends them
    }
  }
}
