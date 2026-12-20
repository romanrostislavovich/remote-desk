import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { TranslocoDirective } from '@jsverse/transloco';
import { StudentSession } from './student-session.service';

/** Offers to restart the app as administrator, or tells that it already runs so (ADR-0002). */
@Component({
  selector: 'rd-administrator-rights',
  imports: [MatButtonModule, MatCardModule, TranslocoDirective],
  template: `
    <ng-container *transloco="let t">
      @if (session.elevation() === 'elevated') {
        <p class="elevated">{{ t('elevation.active') }}</p>
      } @else if (session.elevation() === 'available') {
        @let state = session.state();
        <mat-card appearance="outlined" [class.asked]="state.elevationAsked">
          <mat-card-header>
            <mat-card-title role="status">
              {{
                state.elevationAsked
                  ? t('elevation.asked', { name: state.teacherName })
                  : t('elevation.title')
              }}
            </mat-card-title>
          </mat-card-header>
          <mat-card-content>
            <p>{{ t('elevation.text') }}</p>
            <p>{{ t('elevation.steps') }}</p>
          </mat-card-content>
          <mat-card-actions align="end" class="actions">
            @if (state.elevationAsked) {
              <button
                mat-button
                type="button"
                [disabled]="session.restarting()"
                (click)="session.declineElevation()"
              >
                {{ t('elevation.decline') }}
              </button>
            }
            <button
              mat-stroked-button
              type="button"
              [disabled]="session.restarting()"
              (click)="session.restartElevated()"
            >
              {{ t('elevation.restart') }}
            </button>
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
    .elevated {
      margin: 0;
      padding: 12px 16px;
      border-radius: var(--mat-sys-corner-medium);
      background: var(--mat-sys-surface-container-high);
    }
    .asked {
      border: 2px solid var(--mat-sys-primary);
    }
    .actions {
      gap: 8px;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AdministratorRights {
  protected readonly session = inject(StudentSession);
}
