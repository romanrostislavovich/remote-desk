import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { TranslocoDirective } from '@jsverse/transloco';
import type { SystemPermission } from '../../../../shared/api';
import { DesktopApi } from '../core/desktop-api';

/** Explains which macOS privacy settings are missing and opens them. */
@Component({
  selector: 'rd-mac-permissions',
  imports: [MatButtonModule, MatCardModule, TranslocoDirective],
  template: `
    <mat-card appearance="outlined" *transloco="let t">
      <mat-card-header>
        <mat-card-title>{{ t('permissions.title') }}</mat-card-title>
      </mat-card-header>
      <mat-card-content>
        <p>{{ t('permissions.text') }}</p>
        @for (permission of missing(); track permission) {
          <div class="row">
            <span>{{ t('permissions.' + permission) }}</span>
            <button mat-button type="button" (click)="open(permission)">
              {{ t('permissions.open') }}
            </button>
          </div>
        }
      </mat-card-content>
    </mat-card>
  `,
  styles: `
    :host {
      display: block;
      max-width: 560px;
      margin-bottom: 16px;
    }
    .row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MacPermissions {
  private readonly api = inject(DesktopApi).api;
  readonly missing = input.required<SystemPermission[]>();

  protected open(permission: SystemPermission): void {
    void this.api.requestPermission(permission);
  }
}
