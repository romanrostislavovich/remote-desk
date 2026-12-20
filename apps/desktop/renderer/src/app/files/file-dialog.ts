import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { TranslocoDirective } from '@jsverse/transloco';

export type FileDialogData =
  | { kind: 'create-folder' }
  | { kind: 'rename'; name: string }
  /** `onStudent`: whose files they are has to be clear. */
  | { kind: 'delete'; names: string[]; onStudent: boolean }
  | { kind: 'conflict'; names: string[] };

/** A name, `'delete'`, or what to do with the conflict. Nothing when it is cancelled. */
export type FileDialogResult = string;

const SHOWN_NAMES = 5;

@Component({
  imports: [
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    TranslocoDirective,
  ],
  template: `
    <ng-container *transloco="let t">
      <h2 mat-dialog-title>{{ t('files.dialog.' + data.kind) }}</h2>
      @switch (data.kind) {
        @case ('delete') {
          <mat-dialog-content>
            <p>
              {{ t(data.onStudent ? 'files.dialog.deleteRemote' : 'files.dialog.deleteLocal') }}
            </p>
            <ul>
              @for (name of shown; track name) {
                <li>{{ name }}</li>
              }
            </ul>
            @if (more) {
              <p>{{ t('files.dialog.more', { count: more }) }}</p>
            }
          </mat-dialog-content>
          <mat-dialog-actions align="end">
            <button mat-button type="button" mat-dialog-close>
              {{ t('files.dialog.cancel') }}
            </button>
            <button mat-flat-button type="button" mat-dialog-close="delete">
              {{ t('files.command.delete') }}
            </button>
          </mat-dialog-actions>
        }
        @case ('conflict') {
          <mat-dialog-content>
            <p>{{ t('files.dialog.conflictText') }}</p>
            <ul>
              @for (name of shown; track name) {
                <li>{{ name }}</li>
              }
            </ul>
            @if (more) {
              <p>{{ t('files.dialog.more', { count: more }) }}</p>
            }
          </mat-dialog-content>
          <mat-dialog-actions align="end">
            <button mat-button type="button" mat-dialog-close>
              {{ t('files.dialog.cancel') }}
            </button>
            <button mat-button type="button" mat-dialog-close="skip">
              {{ t('files.dialog.skip') }}
            </button>
            <button mat-button type="button" mat-dialog-close="replace">
              {{ t('files.dialog.replace') }}
            </button>
            <button mat-flat-button type="button" mat-dialog-close="keep-both">
              {{ t('files.dialog.keepBoth') }}
            </button>
          </mat-dialog-actions>
        }
        @default {
          <form (submit)="$event.preventDefault(); save()">
            <mat-dialog-content>
              <mat-form-field appearance="outline" class="field">
                <mat-label>{{ t('files.dialog.name') }}</mat-label>
                <input
                  matInput
                  name="fileName"
                  autocomplete="off"
                  maxlength="255"
                  [value]="name()"
                  (input)="name.set($any($event.target).value)"
                />
              </mat-form-field>
            </mat-dialog-content>
            <mat-dialog-actions align="end">
              <button mat-button type="button" mat-dialog-close>
                {{ t('files.dialog.cancel') }}
              </button>
              <button mat-flat-button type="submit" [disabled]="!name().trim()">
                {{ t('files.dialog.ok') }}
              </button>
            </mat-dialog-actions>
          </form>
        }
      }
    </ng-container>
  `,
  styles: `
    .field {
      width: 100%;
      min-width: 320px;
      margin-top: 8px;
    }
    li {
      overflow-wrap: anywhere;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FileDialog {
  protected readonly data = inject<FileDialogData>(MAT_DIALOG_DATA);
  private readonly dialog = inject<MatDialogRef<FileDialog, FileDialogResult>>(
    MatDialogRef<FileDialog, FileDialogResult>,
  );

  private readonly names = 'names' in this.data ? this.data.names : [];
  protected readonly shown = this.names.slice(0, SHOWN_NAMES);
  protected readonly more = this.names.length - this.shown.length;
  protected readonly name = signal(this.data.kind === 'rename' ? this.data.name : '');

  protected save(): void {
    const name = this.name().trim();
    if (name) this.dialog.close(name);
  }
}
