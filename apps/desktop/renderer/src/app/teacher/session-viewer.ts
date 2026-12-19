import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { TranslocoDirective } from '@jsverse/transloco';
import { TeacherSession } from './teacher-session.service';

/** The student's screen: fit to the window or 1:1 pixels, with a full screen mode. */
@Component({
  selector: 'rd-session-viewer',
  imports: [MatButtonModule, MatButtonToggleModule, TranslocoDirective],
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
  protected readonly session = inject(TeacherSession);

  protected readonly scale = signal<'fit' | 'actual'>('fit');
  protected readonly fullscreen = signal(false);
  private readonly videoWidth = signal(0);
  private readonly pixelRatio = signal(window.devicePixelRatio);

  protected readonly hasPicture = computed(() => this.videoWidth() > 0);
  /** One video pixel per physical pixel, whatever the display scaling is. */
  protected readonly cssWidth = computed(() =>
    this.scale() === 'actual' && this.hasPicture() ? this.videoWidth() / this.pixelRatio() : null,
  );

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
    if (document.fullscreenElement) await document.exitFullscreen();
    else await this.host.requestFullscreen();
  }
}
