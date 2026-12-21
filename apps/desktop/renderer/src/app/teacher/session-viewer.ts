import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  resource,
  signal,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatMenuModule } from '@angular/material/menu';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslocoDirective } from '@jsverse/transloco';
import type { VideoQuality } from '@remote-desk/protocol';
import { DesktopApi } from '../core/desktop-api';
import { SettingsService } from '../core/settings.service';
import { FileManager } from '../files/file-manager';
import { FileTransfers } from '../files/file-transfers.service';
import { InputCapture } from './input-capture';
import { PointerTool } from './pointer-tool';
import { shouldSwapModifiers } from './input-mapping';
import { TeacherSession } from './teacher-session.service';

/** https://wicg.github.io/keyboard-lock/ (not in the TypeScript DOM library) */
interface KeyboardLock {
  lock(): Promise<void>;
}

/** The student's screen: fit to the window or 1:1 pixels, full screen, mouse and keyboard. */
@Component({
  selector: 'rd-session-viewer',
  imports: [
    MatButtonModule,
    MatButtonToggleModule,
    MatMenuModule,
    MatSlideToggleModule,
    TranslocoDirective,
    FileManager,
  ],
  templateUrl: './session-viewer.html',
  styleUrl: './session-viewer.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(fullscreenchange)': 'updateFullscreen()',
    '(window:resize)': 'updatePixelRatio()',
  },
})
export class SessionViewer {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly api = inject(DesktopApi).api;
  private readonly settings = inject(SettingsService).settings;
  protected readonly session = inject(TeacherSession);
  private readonly transfers = inject(FileTransfers);

  private readonly video = viewChild.required<ElementRef<HTMLVideoElement>>('video');
  private readonly app = resource({ loader: () => this.api.getAppInfo() });

  protected readonly qualities: readonly VideoQuality[] = ['auto', 'sharp', 'smooth'];
  protected readonly scale = signal<'fit' | 'actual'>('fit');
  protected readonly fullscreen = signal(false);
  private readonly videoWidth = signal(0);
  private readonly pixelRatio = signal(window.devicePixelRatio);

  protected readonly controlling = computed(() => this.session.state().mode === 'control');
  private readonly filesRequested = signal(false);
  /** The mouse over the picture is a pointer instead of input. */
  protected readonly pointing = signal(false);
  /** The file manager covers the picture; the mouse and the keyboard belong to it then. */
  protected readonly filesOpen = computed(() => this.filesRequested() && this.controlling());
  protected readonly transferring = computed(() =>
    this.transfers.jobs().some(({ status }) => status === 'counting' || status === 'running'),
  );
  /** What the teacher should know about the administrator rights; a key of `viewer.notice`. */
  protected readonly notice = computed(() => {
    const { obstacle, assisted, elevation, elevationRequest, reconnecting } = this.session.state();
    if (reconnecting) return 'reconnecting';
    if (!this.controlling()) return null;
    if (obstacle === 'secure-desktop') return assisted ? 'windowsPrompt' : null;
    if (elevationRequest === 'asked') return 'asked';
    if (elevationRequest === 'declined') return 'declined';
    if (obstacle !== 'administrator-window') return null;
    return elevation === 'available' ? 'administratorWindow' : 'noRights';
  });
  protected readonly hasPicture = computed(() => this.videoWidth() > 0);
  /** One video pixel per physical pixel, whatever the display scaling is. */
  protected readonly cssWidth = computed(() =>
    this.scale() === 'actual' && this.hasPicture() ? this.videoWidth() / this.pixelRatio() : null,
  );
  protected readonly activeScreen = computed(() => {
    const { screens, activeScreenId } = this.session.state();
    return screens.find(({ id }) => id === activeScreenId) ?? null;
  });
  private readonly activeScreenId = computed(() => this.session.state().activeScreenId);
  private readonly studentOs = computed(() => this.session.state().studentOs);
  private readonly modifierMapping = computed(() => this.settings().modifierMapping);

  constructor() {
    // Back to control: with the mouse and the keyboard, not with the pointer.
    effect(() => {
      if (!this.controlling()) this.pointing.set(false);
    });
    effect((onCleanup) => {
      const app = this.app.value();
      const screenId = this.activeScreenId();
      if (!app || !this.controlling() || !this.hasPicture() || !screenId) return;
      if (this.filesOpen()) return;
      if (this.pointing()) {
        const tool = new PointerTool(this.video().nativeElement, {
          send: (message) => this.session.sendPointer(message),
          screenId,
          onExit: () => this.pointing.set(false),
        });
        onCleanup(() => tool.stop());
        return;
      }
      const capture = new InputCapture(this.video().nativeElement, {
        send: (event) => this.session.sendInput(event),
        screenId,
        isMac: app.platform === 'macos',
        swapModifiers: shouldSwapModifiers(this.modifierMapping(), app.platform, this.studentOs()),
      });
      onCleanup(() => capture.stop());
    });
  }

  protected megabits(kbps: number): string {
    return (kbps / 1000).toFixed(1);
  }

  protected togglePointer(): void {
    this.pointing.update((on) => !on);
    this.focusVideo();
  }

  protected toggleFiles(): void {
    this.filesRequested.update((open) => !open);
  }

  protected setScale(scale: 'fit' | 'actual'): void {
    this.scale.set(scale);
    this.focusVideo();
  }

  protected onVideoResize(video: HTMLVideoElement): void {
    this.videoWidth.set(video.videoWidth);
  }

  protected updatePixelRatio(): void {
    this.pixelRatio.set(window.devicePixelRatio);
  }

  protected updateFullscreen(): void {
    this.fullscreen.set(document.fullscreenElement === this.host);
  }

  protected async toggleFullscreen(): Promise<void> {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else {
      await this.host.requestFullscreen();
      // Alt+Tab, Win and Esc then go to the student; holding Esc still leaves full screen.
      const keyboard = (navigator as Navigator & { keyboard?: KeyboardLock }).keyboard;
      await keyboard?.lock().catch((err: unknown) => console.warn('No keyboard lock', err));
    }
    this.focusVideo();
  }

  /** A click on the toolbar takes the focus, and the keys must keep going to the student. */
  protected focusVideo(): void {
    if (this.controlling() && !this.filesOpen()) this.video().nativeElement.focus();
  }
}
