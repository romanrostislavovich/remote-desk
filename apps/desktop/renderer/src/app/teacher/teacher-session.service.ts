import { Injectable, computed, effect, inject, signal } from '@angular/core';
import type {
  CaptureFailure,
  ControlMessage,
  ControlMode,
  Elevation,
  InputEvent,
  Obstacle,
  Os,
  PointerMessage,
  ScreenInfo,
  SessionEndReason,
  VideoQuality,
} from '@remote-desk/protocol';
import type { SessionEvent } from '../../../../shared/api';
import { DesktopApi } from '../core/desktop-api';
import { FileTransfers } from '../files/file-transfers.service';
import { summarizeStats, type ConnectionStats, type StatsSample } from '../rtc/connection-stats';
import { ClipboardImageChannel, reencodePng } from '../rtc/clipboard-image-channel';
import { TeacherPeer } from '../rtc/peer';
import { Contacts } from './contacts.service';

type RequestError = Extract<SessionEvent, { type: 'request-failed' }>['code'];

const STATS_INTERVAL_MS = 1000;

export interface TeacherSessionState {
  phase: 'idle' | 'connecting' | 'wrong-otp' | 'waiting-consent' | 'active';
  /** Left to enter the password, after a wrong one. */
  attemptsLeft: number;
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
  /** How the student's computer sends the video; chosen by the teacher. */
  quality: VideoQuality;
  /** The teacher's own switch of the shared clipboard. */
  clipboard: boolean;
  /** The same of the student. */
  studentClipboard: boolean;
  /** Administrator rights of the student's app. */
  elevation: Elevation;
  elevationRequest: 'none' | 'asked' | 'declined';
  /** Why the input has no effect right now. */
  obstacle: Obstacle | null;
  /** The student's RemoteDesk service passes the input there; a UAC prompt is in the picture. */
  assisted: boolean;
  /** The connection to the student is broken and being restored. */
  reconnecting: boolean;
  /** Why the previous attempt or session ended; shown until the next one. */
  endReason: SessionEndReason | null;
  /** More about `capture-failed`, if known. */
  endDetail: CaptureFailure | null;
  error: RequestError | null;
}

const IDLE: TeacherSessionState = {
  phase: 'idle',
  attemptsLeft: 0,
  studentName: '',
  studentOs: 'windows',
  access: 'view-only',
  mode: 'view-only',
  screens: [],
  activeScreenId: null,
  thumbnails: {},
  quality: 'auto',
  clipboard: true,
  studentClipboard: true,
  elevation: 'unavailable',
  elevationRequest: 'none',
  obstacle: null,
  assisted: false,
  reconnecting: false,
  endReason: null,
  endDetail: null,
  error: null,
};

/** Teacher side of a session: request, waiting for consent, receiving the picture. */
@Injectable({ providedIn: 'root' })
export class TeacherSession {
  private readonly api = inject(DesktopApi).api;
  private readonly files = inject(FileTransfers);
  private readonly contacts = inject(Contacts);
  private readonly current = signal<TeacherSessionState>(IDLE);
  private readonly incoming = signal<MediaStream | null>(null);
  private readonly measured = signal<ConnectionStats | null>(null);
  readonly state = this.current.asReadonly();
  /** Updated every second during the session. */
  readonly stats = this.measured.asReadonly();
  /** The picture; never exposed before the student has allowed the session. */
  readonly stream = computed(() => (this.current().phase === 'active' ? this.incoming() : null));

  private readonly active = computed(() => this.current().phase === 'active');

  private readonly clipboardShared = computed(() => {
    const { phase, mode, clipboard, studentClipboard } = this.current();
    return phase === 'active' && mode === 'control' && clipboard && studentClipboard;
  });

  private peer: TeacherPeer | null = null;
  private clipboardImages: ClipboardImageChannel | null = null;
  /** What the teacher has entered; kept only until it has been sent. */
  private otp: string | null = null;
  /** The student of the last session; stays to make connecting again easier. */
  deviceId: string | null = null;

  constructor() {
    this.api.onSession((event) => this.onEvent(event));
    effect(() => void this.api.enableClipboard(this.clipboardShared()));
    effect((onCleanup) => {
      if (!this.active()) return;
      let previous: StatsSample | null = null;
      let measuring = false;
      const timer = setInterval(() => {
        const peer = this.peer;
        if (!peer || measuring) return;
        measuring = true;
        peer
          .getStats()
          .then((report) => {
            if (peer !== this.peer) return;
            const result = summarizeStats(report.values(), previous);
            if (!result) return;
            previous = result.sample;
            this.measured.set(result.stats);
          })
          .catch((err: unknown) => console.warn('No connection statistics', err))
          .finally(() => (measuring = false));
      }, STATS_INTERVAL_MS);
      onCleanup(() => {
        clearInterval(timer);
        this.measured.set(null);
      });
    });
  }

  async connect(deviceId: string, otp: string): Promise<void> {
    if (this.current().phase !== 'idle') return;
    this.deviceId = deviceId;
    this.otp = otp;
    this.current.set({ ...IDLE, phase: 'connecting' });
    await this.api.requestSession(deviceId);
  }

  /** Another password for the same connection. */
  retry(otp: string): void {
    if (this.current().phase !== 'wrong-otp') return;
    this.current.update((s) => ({ ...s, phase: 'connecting' }));
    this.peer?.send({ type: 'auth.otp', otp });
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

  /** The student's app restarts if they agree, so the session ends then. */
  askElevation(): void {
    const { elevation, elevationRequest, mode } = this.current();
    if (mode !== 'control' || elevation !== 'available' || elevationRequest === 'asked') return;
    this.current.update((s) => ({ ...s, elevationRequest: 'asked' }));
    this.peer?.send({ type: 'elevation.request' });
  }

  setQuality(quality: VideoQuality): void {
    if (this.current().phase !== 'active') return;
    this.current.update((s) => ({ ...s, quality }));
    this.peer?.send({ type: 'video.quality', quality });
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

  /** Not while reconnecting: an old dot or stroke would show up late. */
  sendPointer(message: PointerMessage): void {
    const { phase, mode, reconnecting } = this.current();
    if (phase !== 'active' || mode !== 'control' || reconnecting) return;
    this.peer?.send(message);
  }

  private onEvent(event: SessionEvent): void {
    if (this.current().phase === 'idle') return; // a student session, not ours
    switch (event.type) {
      case 'request-failed':
        this.otp = null;
        this.current.set({ ...IDLE, error: event.code });
        break;
      case 'ready':
        this.peer = new TeacherPeer({
          sessionId: event.sessionId,
          iceServers: event.iceServers,
          relayOnly: event.relayOnly,
          send: (message) => void this.api.sendSignal(message),
          onFailed: () => void this.api.endSession('connection-failed'),
          onInterrupted: (reconnecting) => this.current.update((s) => ({ ...s, reconnecting })),
          onOpen: () => this.sendOtp(),
          onControl: (message) => this.onControl(message),
          onTrack: (stream) => this.incoming.set(stream),
        });
        this.files.connect(this.peer.files);
        this.clipboardImages = new ClipboardImageChannel(this.peer.clipboardImages, (png) =>
          this.applyClipboardImage(png),
        );
        break;
      case 'signal':
        this.peer?.handleSignal(event.message);
        break;
      case 'clipboard':
        this.peer?.send({ type: 'clipboard.set', text: event.text });
        break;
      case 'clipboard-image':
        this.clipboardImages?.send(event.png);
        break;
      case 'resumed':
        this.peer?.reconnect();
        break;
      case 'ended':
        this.otp = null;
        this.files.disconnect();
        this.clipboardImages?.close();
        this.clipboardImages = null;
        this.peer?.close();
        this.peer = null;
        this.incoming.set(null);
        // The teacher knows about their own click; no need to explain it.
        this.current.set({
          ...IDLE,
          endReason: event.reason === 'teacher-ended' ? null : event.reason,
          endDetail: event.detail ?? null,
        });
        break;
      case 'incoming':
      case 'consent':
      case 'screens':
      case 'obstacle':
      case 'service':
      case 'secure-frame':
      case 'file-activity':
        break;
    }
  }

  /** Main applies it only while the clipboard is shared. */
  private async applyClipboardImage(png: Uint8Array): Promise<void> {
    const clean = await reencodePng(png);
    if (clean) await this.api.applyClipboardImage(clean);
  }

  private sendOtp(): void {
    if (this.otp) this.peer?.send({ type: 'auth.otp', otp: this.otp });
    this.otp = null;
  }

  private onControl(message: ControlMessage): void {
    switch (message.type) {
      case 'auth.fail':
        this.current.update((s) =>
          s.phase === 'connecting'
            ? { ...s, phase: 'wrong-otp', attemptsLeft: message.attemptsLeft }
            : s,
        );
        break;
      case 'auth.pending-consent':
        this.current.update((s) =>
          s.phase === 'connecting' ? { ...s, phase: 'waiting-consent' } : s,
        );
        break;
      case 'auth.ok':
        if (this.current().phase !== 'waiting-consent') break;
        if (this.deviceId) void this.contacts.connected(this.deviceId, message.studentName);
        this.current.update((s) => ({
          ...s,
          phase: 'active',
          studentName: message.studentName,
          studentOs: message.os,
          access: message.access,
          mode: message.access,
          elevation: message.elevation,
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
      case 'system.obstacle':
        this.current.update((s) => ({
          ...s,
          obstacle: message.obstacle,
          assisted: message.assisted,
        }));
        break;
      case 'elevation.declined':
        this.current.update((s) =>
          s.elevationRequest === 'asked' ? { ...s, elevationRequest: 'declined' } : s,
        );
        break;
      case 'auth.otp':
      case 'elevation.request':
      case 'control.mode':
      case 'screens.select':
      case 'screens.get-thumbnails':
      case 'video.quality':
      case 'pointer.laser':
      case 'pointer.stroke':
      case 'pointer.hide':
        break; // only the teacher sends them
    }
  }
}
