import { Injectable, inject, signal } from '@angular/core';
import type { SessionEndReason } from '@remote-desk/protocol';
import type { AppInfo, SessionEvent } from '../../../../shared/api';
import { DesktopApi } from '../core/desktop-api';
import { SettingsService } from '../core/settings.service';
import { StudentPeer } from '../rtc/peer';

export interface StudentSessionState {
  phase: 'idle' | 'incoming' | 'starting' | 'active';
  teacherName: string;
  /** Why the previous session ended; shown until the next one. */
  endReason: SessionEndReason | null;
}

const IDLE: StudentSessionState = { phase: 'idle', teacherName: '', endReason: null };
const MAX_FRAME_RATE = 30;

/** Student side of a session: consent, screen capture, sending the picture. */
@Injectable({ providedIn: 'root' })
export class StudentSession {
  private readonly api = inject(DesktopApi).api;
  private readonly settings = inject(SettingsService);
  private readonly current = signal<StudentSessionState>(IDLE);
  readonly state = this.current.asReadonly();

  private peer: StudentPeer | null = null;
  private track: MediaStreamTrack | null = null;

  constructor() {
    this.api.onSession((event) => this.onEvent(event));
  }

  async accept(): Promise<void> {
    if (this.current().phase !== 'incoming') return;
    this.current.update((s) => ({ ...s, phase: 'starting' }));

    // Resolves once the frame, the banner and the hotkey are in place.
    if (!(await this.api.respondToSession(true))) return;
    try {
      const track = await this.captureScreen();
      const info: AppInfo = await this.api.getAppInfo();
      if (this.current().phase !== 'starting' || !this.peer) {
        track.stop();
        return;
      }
      this.track = track;
      track.addEventListener('ended', () => void this.api.endSession('capture-failed'));
      this.peer.share(track, {
        type: 'auth.ok',
        studentName: this.settings.settings().displayName,
        os: info.platform,
      });
      this.current.update((s) => ({ ...s, phase: 'active' }));
    } catch (err) {
      console.error('Screen capture failed', err);
      await this.api.endSession('capture-failed');
    }
  }

  async decline(): Promise<void> {
    await this.api.respondToSession(false);
  }

  async disconnect(): Promise<void> {
    await this.api.endSession('student-ended');
  }

  private async captureScreen(): Promise<MediaStreamTrack> {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { max: MAX_FRAME_RATE } },
      audio: false,
    });
    const track = stream.getVideoTracks()[0];
    if (!track) throw new Error('No video track');
    track.contentHint = 'text';
    return track;
  }

  private onEvent(event: SessionEvent): void {
    if (event.type === 'incoming') {
      this.current.set({ phase: 'incoming', teacherName: event.teacherName, endReason: null });
      return;
    }
    if (this.current().phase === 'idle') return; // a teacher session, not ours
    switch (event.type) {
      case 'ready':
        this.peer = new StudentPeer({
          sessionId: event.sessionId,
          iceServers: event.iceServers,
          send: (message) => void this.api.sendSignal(message),
          onFailed: () => void this.api.endSession('connection-failed'),
        });
        break;
      case 'signal':
        this.peer?.handleSignal(event.message);
        break;
      case 'ended':
        this.track?.stop();
        this.track = null;
        this.peer?.close();
        this.peer = null;
        this.current.set({ ...IDLE, endReason: event.reason });
        break;
    }
  }
}
