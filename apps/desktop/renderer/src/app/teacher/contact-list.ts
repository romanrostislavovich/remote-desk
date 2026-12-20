import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatDialog } from '@angular/material/dialog';
import { MatInputModule } from '@angular/material/input';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import type { ImportResult } from '../../../../shared/api';
import type { Contact } from '../../../../shared/contacts';
import { formatDeviceId } from '../core/device-id';
import { ContactDialog } from './contact-dialog';
import { Contacts } from './contacts.service';

/** Address book: choosing a student fills in the id. */
@Component({
  selector: 'rd-contact-list',
  imports: [MatButtonModule, MatCardModule, MatInputModule, TranslocoDirective],
  templateUrl: './contact-list.html',
  styleUrl: './contact-list.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ContactList {
  readonly disabled = input(false);
  readonly chosen = output<Contact>();

  private readonly dialog = inject(MatDialog);
  private readonly transloco = inject(TranslocoService);
  private readonly language = toSignal(this.transloco.langChanges$, {
    initialValue: this.transloco.getActiveLang(),
  });
  protected readonly contacts = inject(Contacts);
  protected readonly search = signal('');
  protected readonly importResult = signal<ImportResult | null>(null);

  /** Online students first, then by name. */
  protected readonly found = computed(() => {
    const query = this.search().trim().toLowerCase();
    const digits = query.replace(/[\s-]/g, '');
    const online = this.contacts.online();
    const collator = new Intl.Collator(this.language(), { numeric: true });
    return this.contacts
      .list()
      .filter(
        ({ name, note, deviceId }) =>
          name.toLowerCase().includes(query) ||
          note.toLowerCase().includes(query) ||
          (digits !== '' && deviceId.includes(digits)),
      )
      .toSorted(
        (a, b) =>
          Number(online.has(b.deviceId)) - Number(online.has(a.deviceId)) ||
          collator.compare(a.name || a.deviceId, b.name || b.deviceId),
      );
  });
  protected readonly formatId = formatDeviceId;

  protected date(time: number): string {
    return new Intl.DateTimeFormat(this.language(), { dateStyle: 'medium' }).format(time);
  }

  protected edit(contact: Contact | null): void {
    this.dialog.open(ContactDialog, { data: contact });
  }

  protected async import(): Promise<void> {
    this.importResult.set(null);
    this.importResult.set(await this.contacts.import());
  }
}
