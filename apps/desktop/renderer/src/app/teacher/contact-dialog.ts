import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatInputModule } from '@angular/material/input';
import { TranslocoDirective } from '@jsverse/transloco';
import type { Contact } from '../../../../shared/contacts';
import { formatDeviceId, parseDeviceId } from '../core/device-id';
import { Contacts } from './contacts.service';

/** Adds a student (no data) or changes one. */
@Component({
  imports: [MatButtonModule, MatDialogModule, MatInputModule, TranslocoDirective],
  template: `
    <form *transloco="let t" (submit)="$event.preventDefault(); save()">
      <h2 mat-dialog-title>{{ t(contact ? 'contacts.edit' : 'contacts.add') }}</h2>
      <mat-dialog-content class="fields">
        <mat-form-field appearance="outline">
          <mat-label>{{ t('teacher.deviceId') }}</mat-label>
          <input
            #id
            matInput
            name="contactId"
            inputmode="numeric"
            autocomplete="off"
            placeholder="123 456 789"
            [value]="idInput()"
            [disabled]="contact !== null"
            (input)="idInput.set(id.value)"
          />
          @if (idInput() && !deviceId()) {
            <mat-hint>{{ t('teacher.deviceIdInvalid') }}</mat-hint>
          }
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>{{ t('contacts.name') }}</mat-label>
          <input
            #nameField
            matInput
            name="contactName"
            autocomplete="off"
            maxlength="100"
            [value]="name()"
            (input)="name.set(nameField.value)"
          />
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>{{ t('contacts.note') }}</mat-label>
          <textarea
            #noteField
            matInput
            rows="3"
            maxlength="2000"
            [value]="note()"
            (input)="note.set(noteField.value)"
          ></textarea>
        </mat-form-field>
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        @if (contact) {
          <button mat-button type="button" class="delete" (click)="remove(contact)">
            {{ t('contacts.delete') }}
          </button>
        }
        <button mat-button type="button" mat-dialog-close>{{ t('teacher.cancel') }}</button>
        <button mat-flat-button type="submit" [disabled]="!deviceId()">
          {{ t('connection.save') }}
        </button>
      </mat-dialog-actions>
    </form>
  `,
  styles: `
    .fields {
      display: flex;
      flex-direction: column;
      min-width: 360px;
      padding-top: 8px !important;
    }
    .delete {
      margin-right: auto;
      --mat-button-text-label-text-color: var(--mat-sys-error);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ContactDialog {
  protected readonly contact = inject<Contact | null>(MAT_DIALOG_DATA);
  private readonly dialog = inject<MatDialogRef<ContactDialog>>(MatDialogRef);
  private readonly contacts = inject(Contacts);

  protected readonly idInput = signal(this.contact ? formatDeviceId(this.contact.deviceId) : '');
  protected readonly deviceId = computed(() => parseDeviceId(this.idInput()));
  protected readonly name = signal(this.contact?.name ?? '');
  protected readonly note = signal(this.contact?.note ?? '');

  protected async save(): Promise<void> {
    const deviceId = this.deviceId();
    if (!deviceId) return;
    await this.contacts.save({ deviceId, name: this.name(), note: this.note() });
    this.dialog.close();
  }

  protected async remove(contact: Contact): Promise<void> {
    await this.contacts.remove(contact.deviceId);
    this.dialog.close();
  }
}
