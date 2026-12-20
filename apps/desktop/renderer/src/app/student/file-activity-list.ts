import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { MatCardModule } from '@angular/material/card';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import type { FileActivity } from '../../../../shared/api';

/** Tells the student what the teacher did with their files, during the session and after it. */
@Component({
  selector: 'rd-file-activity-list',
  imports: [MatCardModule, TranslocoDirective],
  template: `
    <mat-card appearance="outlined" *transloco="let t">
      <mat-card-header>
        <mat-card-title>{{ t('activity.title') }}</mat-card-title>
      </mat-card-header>
      <mat-card-content>
        <ul>
          @for (item of activity(); track $index) {
            <li>
              <time>{{ time(item) }}</time> {{ t('activity.' + item.action) }}:
              <span class="path">{{ item.path }}</span>
            </li>
          }
        </ul>
      </mat-card-content>
    </mat-card>
  `,
  styles: `
    :host {
      display: block;
      max-width: 560px;
      margin: 16px 0;
    }
    ul {
      max-height: 200px;
      margin: 8px 0 0;
      padding: 0;
      overflow: auto;
      list-style: none;
    }
    time {
      color: var(--mat-sys-on-surface-variant);
    }
    .path {
      overflow-wrap: anywhere;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FileActivityList {
  private readonly transloco = inject(TranslocoService);
  /** The newest first. */
  readonly activity = input.required<FileActivity[]>();

  protected time({ time }: FileActivity): string {
    return new Intl.DateTimeFormat(this.transloco.getActiveLang(), { timeStyle: 'short' }).format(
      time,
    );
  }
}
