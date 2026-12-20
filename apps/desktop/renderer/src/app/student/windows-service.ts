import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { TranslocoDirective } from '@jsverse/transloco';
import type { ServiceChange } from '../../../../shared/api';
import { DesktopApi } from '../core/desktop-api';
import { StudentSession } from './student-session.service';

/** Installs and removes the RemoteDesk service (ADR-0002, stage 2). Outside a session only. */
@Component({
  selector: 'rd-windows-service',
  imports: [MatButtonModule, MatCardModule, TranslocoDirective],
  template: `
    <ng-container *transloco="let t">
      @if (status(); as status) {
        <mat-card appearance="outlined">
          <mat-card-header>
            <mat-card-title>{{ t('service.title') }}</mat-card-title>
          </mat-card-header>
          <mat-card-content>
            <p>{{ t('service.text') }}</p>
            <p class="risk">{{ t('service.risk') }}</p>
            <p class="status" role="status">
              @if (result(); as result) {
                @if (result !== 'done') {
                  {{ t('service.' + result) }}
                }
              }
              {{ t('service.status.' + status) }}
            </p>
          </mat-card-content>
          <mat-card-actions align="end" class="actions">
            @if (status === 'not-installed') {
              <button
                mat-stroked-button
                type="button"
                [disabled]="busy()"
                (click)="change('install')"
              >
                {{ t('service.install') }}
              </button>
            } @else {
              @if (status === 'stopped') {
                <button mat-button type="button" [disabled]="busy()" (click)="change('install')">
                  {{ t('service.repair') }}
                </button>
              }
              <button
                mat-stroked-button
                type="button"
                [disabled]="busy()"
                (click)="change('remove')"
              >
                {{ t('service.remove') }}
              </button>
            }
          </mat-card-actions>
        </mat-card>
      }
    </ng-container>
  `,
  styles: `
    :host {
      display: block;
      max-width: 560px;
      margin: 16px 0;
    }
    .risk {
      color: var(--mat-sys-on-surface-variant);
    }
    .status {
      margin-bottom: 0;
      font-weight: 500;
    }
    .actions {
      gap: 8px;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WindowsService {
  private readonly api = inject(DesktopApi).api;
  private readonly session = inject(StudentSession);

  protected readonly busy = signal(false);
  protected readonly result = signal<ServiceChange['result'] | null>(null);
  /** Null where the service cannot be used. */
  protected readonly status = computed(() => {
    const capabilities = this.session.capabilities.value();
    return capabilities && capabilities.service !== 'unavailable' ? capabilities.service : null;
  });

  protected async change(action: 'install' | 'remove'): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.result.set(null);
    try {
      const { result } = await this.api.changeService(action);
      this.result.set(result);
    } finally {
      this.session.capabilities.reload();
      this.busy.set(false);
    }
  }
}
