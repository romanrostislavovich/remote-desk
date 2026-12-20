import { Injectable, inject, signal } from '@angular/core';
import type { ImportResult } from '../../../../shared/api';
import type { Contact, ContactEdit } from '../../../../shared/contacts';
import { DesktopApi } from '../core/desktop-api';

/** Address book of the teacher (stored by the main process). */
@Injectable({ providedIn: 'root' })
export class Contacts {
  private readonly api = inject(DesktopApi).api.contacts;
  private readonly current = signal<Contact[]>([]);
  private readonly onlineIds = signal<ReadonlySet<string>>(new Set());
  readonly list = this.current.asReadonly();
  readonly online = this.onlineIds.asReadonly();

  constructor() {
    this.api.onOnline((ids) => this.onlineIds.set(new Set(ids)));
    void this.update(this.api.list());
  }

  save(contact: ContactEdit): Promise<void> {
    return this.update(this.api.save(contact));
  }

  remove(deviceId: string): Promise<void> {
    return this.update(this.api.remove(deviceId));
  }

  connected(deviceId: string, studentName: string): Promise<void> {
    return this.update(this.api.connected(deviceId, studentName));
  }

  async export(): Promise<void> {
    await this.api.export();
  }

  async import(): Promise<ImportResult | null> {
    const result = await this.api.import();
    if (result?.ok) this.current.set(result.contacts);
    return result;
  }

  private async update(contacts: Promise<Contact[]>): Promise<void> {
    try {
      this.current.set(await contacts);
    } catch (err) {
      console.error('The address book is not available', err);
    }
  }
}
