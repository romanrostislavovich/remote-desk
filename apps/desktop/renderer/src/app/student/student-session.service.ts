import { Injectable, computed, effect, inject, resource, signal } from '@angular/core';
import type {
  AuthOk,
  ControlMessage,
  ControlMode,
  Obstacle,
  ScreenInfo,
  SessionEndReason,
} from '@remote-desk/protocol';
import type { FileActivity, ScreensState, SessionEvent } from '../../../../shared/api';
import { DesktopApi } from '../core/desktop-api';
import { SettingsService } from '../core/settings.service';
import { FileServer } from '../files/file-server';
import { StudentPeer } from '../rtc/peer';

export interface StudentSessionState {
  /** `connecting`: the teacher has to enter the password first. */
  phase: 'idle' | 'connecting' | 'incoming' | 'starting' | 'active';
  teacherName: string;
  /** All monitors while the student decides, then the ones they have allowed. */
  screens: ScreenInfo[];
  /** The student's choice for this request. Never carried over to the next one. */
  checkedScreens: string[];
  /** What the teacher can do right now. */
  mode: ControlMode;
  /** The student's own switch of the shared clipboard. */
  clipboard: boolean;
  /** The same of the teacher. */
  teacherClipboard: boolean;
  /** The teacher has asked for administrator rights. */
  elevationAsked: boolean;
  /** What the teacher did with the files, the newest first. Also shown after the session. */
  activity: FileActivity[];
  /** Why the previous session ended; shown until the next one. */
  endReason: SessionEndReason | null;
}

const IDLE: StudentSessionState = {
  phase: 'idle',
  teacherName: '',
  screens: [],
  checkedScreens: [],
  mode: 'view-only',
  clipboard: true,
  teacherClipboard: true,
  elevationAsked: false,
  activity: [],
  endReason: null,
};
const MAX_FRAME_RATE = 30;
const MAX_ACTIVITY = 500;
/** A removed monitor ends its track; the main process needs a moment to pick another one. */
const RECAPTURE_DELAY_MS = 1000;

/** Student side of a session: consent, screen capture, sending the picture. */
@Injectable({ providedIn: 'root' })
export class StudentSession {
  private readonly api = inject(DesktopApi).api;
  private readonly settings = inject(SettingsService);
  private readonly current = signal<StudentSessionState>(IDLE);
  readonly state = this.current.asReadonly();

  private readonly clipboardShared = computed(() => {
    const { phase, mode, clipboard, teacherClipboard } = this.current();
    return phase === 'active' && mode === 'control' && clipboard && teacherClipboard;
  });

  /** What this computer can offer; may change in the system settings. */
  readonly capabilities = resource({ loader: () => this.api.getCapabilities() });
  readonly elevation = computed(() =>
    this.capabilities.hasValue() ? this.capabilities.value().elevation : 'unavailable',
  );
  /** The Windows prompt is open, or the app is about to quit. */
  readonly restarting = signal(false);

  private peer: StudentPeer | null = null;
  private files: FileServer | null = null;
  /** Set once the student has agreed; nothing is captured without it. */
  private auth: AuthOk | null = null;
  private track: MediaStreamTrack | null = null;

  /** What the main process wants to be shown. */
  private screens: ScreensState = { screens: [], activeId: null };
  /** Grows with every change of `screens`, to notice one that happens during a capture. */
  private revision = 0;
  private capturedId: string | null = null;
  private capturing = false;
  private sendingThumbnails = false;
  private obstacle: Obstacle | null = null;

  constructor() {
    this.api.onSession((event) => this.onEvent(event));
    effect(() => void this.api.enableClipboard(this.clipboardShared()));
  }

  async accept(requested: ControlMode, screenIds: string[]): Promise<void> {
    if (this.current().phase !== 'incoming') return;
    this.current.update((s) => ({ ...s, phase: 'starting' }));
    const info = await this.api.getAppInfo();
    const { elevation } = await this.api.getCapabilities();

    // Resolves once the frame, the banner and the hotkey are in place.
    const grant = await this.api.respondToSession({ access: requested, screenIds });
    if (!grant || this.current().phase !== 'starting') return;
    this.setScreens(grant);
    this.auth = {
      type: 'auth.ok',
      studentName: this.settings.settings().displayName,
      os: info.platform,
      access: grant.access,
      elevation,
    };
    await this.captureActiveScreen();
  }

  toggleScreen(id: string, checked: boolean): void {
    this.current.update((s) => {
      const others = s.checkedScreens.filter((other) => other !== id);
      return { ...s, checkedScreens: checked ? [...others, id] : others };
    });
  }

  async decline(): Promise<void> {
    await this.api.endSession('declined');
  }

  async disconnect(): Promise<void> {
    await this.api.endSession('student-ended');
  }

  setClipboard(enabled: boolean): void {
    this.current.update((s) => ({ ...s, clipboard: enabled }));
    this.peer?.send({ type: 'clipboard.sync', enabled });
  }

  async restartElevated(): Promise<void> {
    if (this.restarting()) return;
    this.restarting.set(true);
    if (await this.api.restartElevated()) return; // the app quits
    this.restarting.set(false);
    this.declineElevation();
  }

  declineElevation(): void {
    if (!this.current().elevationAsked) return;
    this.current.update((s) => ({ ...s, elevationAsked: false }));
    this.peer?.send({ type: 'elevation.declined' });
    void this.api.showElevationRequest(false);
  }

  private onElevationRequest(peer: StudentPeer): void {
    const { phase, mode } = this.current();
    if (phase !== 'active' || mode !== 'control' || this.elevation() !== 'available') {
      peer.send({ type: 'elevation.declined' });
      return;
    }
    this.current.update((s) => ({ ...s, elevationAsked: true }));
    void this.api.showElevationRequest(true);
  }

  private onObstacle(obstacle: Obstacle | null): void {
    this.obstacle = obstacle;
    if (this.current().phase === 'active') this.peer?.send({ type: 'system.obstacle', obstacle });
    // The capture may have stopped meanwhile.
    if (obstacle !== 'secure-desktop' && this.auth) void this.captureActiveScreen();
  }

  private onControl(peer: StudentPeer, message: ControlMessage): void {
    switch (message.type) {
      case 'auth.otp':
        void this.checkOtp(peer, message.otp);
        break;
      case 'control.mode':
        this.onMode(message.mode);
        break;
      case 'elevation.request':
        this.onElevationRequest(peer);
        break;
      case 'screens.select':
        void this.api.selectScreen(message.screenId);
        break;
      case 'screens.get-thumbnails':
        void this.sendThumbnails(peer);
        break;
      case 'clipboard.set':
        void this.api.applyClipboard(message.text);
        break;
      case 'clipboard.sync':
        this.current.update((s) => ({ ...s, teacherClipboard: message.enabled }));
        break;
      default:
        break; // only the student sends the others
    }
  }

  private async checkOtp(peer: StudentPeer, otp: string): Promise<void> {
    const result = await this.api.checkOtp(otp);
    if (result?.ok) peer.send({ type: 'auth.pending-consent' });
    else if (result?.attemptsLeft) {
      peer.send({ type: 'auth.fail', attemptsLeft: result.attemptsLeft });
    }
  }

  private onMode(mode: ControlMode): void {
    // Refused by the main process if it goes beyond what the student has allowed.
    void this.api.setControlMode(mode).then((actual) => {
      this.current.update((s) => (s.phase === 'active' ? { ...s, mode: actual } : s));
      if (actual === 'view-only') this.declineElevation();
    });
  }

  private setScreens(state: ScreensState): void {
    this.screens = state;
    this.revision++;
    // A monitor that is connected while the student decides stays unchecked.
    this.current.update((s) => ({
      ...s,
      screens: state.screens,
      checkedScreens: s.checkedScreens.filter((id) => state.screens.some((x) => x.id === id)),
    }));
  }

  private onScreens(state: ScreensState): void {
    this.setScreens(state);
    if (!this.auth) return;
    if (state.activeId === this.capturedId) this.peer?.update(null, state);
    else void this.captureActiveScreen();
  }

  /** Captures the monitor chosen by the main process until the picture matches its choice. */
  private async captureActiveScreen(): Promise<void> {
    if (this.capturing) return; // the running loop notices the change
    this.capturing = true;
    try {
      while (this.auth && this.capturedId !== this.screens.activeId) {
        const { revision } = this;
        let track: MediaStreamTrack;
        try {
          track = await this.captureScreen();
        } catch (err) {
          if (revision !== this.revision) continue;
          if (this.obstacle === 'secure-desktop') return; // again when it is away
          throw err;
        }
        if (revision !== this.revision || !this.peer) {
          track.stop(); // it may show a monitor that is not the chosen one any more
          continue;
        }
        this.present(this.peer, this.auth, track);
      }
    } catch (err) {
      console.error('Screen capture failed', err);
      await this.api.endSession('capture-failed');
    } finally {
      this.capturing = false;
    }
  }

  private present(peer: StudentPeer, auth: AuthOk, track: MediaStreamTrack): void {
    this.capturedId = this.screens.activeId;
    this.track = track;
    track.addEventListener('ended', () => {
      setTimeout(() => {
        if (this.track !== track) return; // replaced, or the session is over
        this.capturedId = null;
        void this.captureActiveScreen();
      }, RECAPTURE_DELAY_MS);
    });
    if (this.current().phase === 'starting') {
      peer.share(track, this.screens, auth);
      this.current.update((s) => ({ ...s, phase: 'active', mode: auth.access }));
      if (this.obstacle) peer.send({ type: 'system.obstacle', obstacle: this.obstacle });
    } else {
      peer.update(track, this.screens);
    }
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

  private async sendThumbnails(peer: StudentPeer): Promise<void> {
    if (this.sendingThumbnails) return;
    this.sendingThumbnails = true;
    try {
      const thumbnails = await this.api.getThumbnails();
      for (const thumbnail of thumbnails) peer.send({ type: 'screens.thumbnail', ...thumbnail });
    } catch (err) {
      console.error('Thumbnails are not available', err);
    } finally {
      this.sendingThumbnails = false;
    }
  }

  private onEvent(event: SessionEvent): void {
    if (event.type === 'incoming') {
      this.current.update(({ activity }) => ({
        ...IDLE,
        phase: 'connecting',
        teacherName: event.teacherName,
        activity,
      }));
      return;
    }
    if (this.current().phase === 'idle') return; // a teacher session, not ours
    switch (event.type) {
      case 'ready': {
        const peer: StudentPeer = new StudentPeer({
          sessionId: event.sessionId,
          iceServers: event.iceServers,
          relayOnly: event.relayOnly,
          send: (message) => void this.api.sendSignal(message),
          onFailed: () => void this.api.endSession('connection-failed'),
          onControl: (message) => this.onControl(peer, message),
          onFiles: (channel) => (this.files = new FileServer(channel, this.api.files)),
          onInput: (input) => this.api.sendInput(input),
        });
        this.peer = peer;
        break;
      }
      case 'consent':
        this.current.update(({ teacherName }) => ({
          ...IDLE,
          phase: 'incoming',
          teacherName,
          screens: event.screens,
          checkedScreens: event.screens.filter((s) => s.primary).map((s) => s.id),
        }));
        break;
      case 'signal':
        this.peer?.handleSignal(event.message);
        break;
      case 'screens':
        this.onScreens(event);
        break;
      case 'obstacle':
        this.onObstacle(event.obstacle);
        break;
      case 'clipboard':
        this.peer?.send({ type: 'clipboard.set', text: event.text });
        break;
      case 'file-activity':
        this.current.update((s) => ({
          ...s,
          activity: [event.activity, ...s.activity].slice(0, MAX_ACTIVITY),
        }));
        break;
      case 'ended':
        this.auth = null;
        this.capturedId = null;
        this.obstacle = null;
        this.revision++;
        this.track?.stop();
        this.track = null;
        this.files?.close();
        this.files = null;
        this.peer?.close();
        this.peer = null;
        this.current.update(({ activity }) => ({ ...IDLE, activity, endReason: event.reason }));
        break;
    }
  }
}
