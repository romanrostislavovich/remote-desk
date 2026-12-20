import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { TranslocoDirective } from '@jsverse/transloco';
import type { UpdateState } from '../../../../shared/api';
import { DesktopApi } from '../core/desktop-api';

/** A new version of the app; nothing is downloaded before the click. */
@Component({
  selector: 'rd-update-notice',
  imports: [MatButtonModule, TranslocoDirective],
  template: `
    @let update = state();
    @if (update.status !== 'none') {
      <div class="notice" *transloco="let t">
        <span role="status">
          @switch (update.status) {
            @case ('available') {
              {{ t(update.manual ? 'update.manual' : 'update.available', update) }}
            }
            @case ('downloading') {
              {{ t('update.downloading', { version: update.version }) }}
            }
            @case ('failed') {
              {{ t('update.failed', { version: update.version }) }}
            }
          }
        </span>
        @if (update.status === 'downloading') {
          <span>{{ update.percent }}%</span>
        } @else {
          <button mat-stroked-button type="button" (click)="install()">
            {{
              t(
                update.status === 'failed'
                  ? 'update.retry'
                  : update.manual
                    ? 'update.open'
                    : 'update.install'
              )
            }}
          </button>
        }
      </div>
    }
  `,
  styles: `
    .notice {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding: 8px 24px;
      background: var(--mat-sys-secondary-container);
      color: var(--mat-sys-on-secondary-container);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UpdateNotice {
  private readonly api = inject(DesktopApi).api;
  protected readonly state = signal<UpdateState>({ status: 'none' });

  constructor() {
    this.api.onUpdate((state) => this.state.set(state));
    void this.api.getUpdate().then((state) => this.state.set(state));
  }

  protected install(): void {
    void this.api.installUpdate();
  }
}
