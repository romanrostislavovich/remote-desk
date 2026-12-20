import { copyFile, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MAX_CONTACTS } from '@remote-desk/protocol';
import {
  AddressBookFileSchema,
  ContactEditSchema,
  type Contact,
  type ContactEdit,
} from '../shared/contacts';

/** The students of the teacher, in a file on this computer. */
export class AddressBook {
  private readonly file: string;
  private contacts: Contact[] | null = null;
  /** Changes are made strictly one after another, otherwise one could undo another. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(userDataDir: string) {
    this.file = join(userDataDir, 'address-book.json');
  }

  list(): Promise<Contact[]> {
    return this.enqueue(() => this.load());
  }

  /** Adds a student or changes the name and the note. */
  save(edit: ContactEdit): Promise<Contact[]> {
    const { deviceId, name, note } = ContactEditSchema.parse(edit);
    return this.change((contacts) => {
      const existing = contacts.find((c) => c.deviceId === deviceId);
      const lastConnected = existing?.lastConnected ?? null;
      return replace(contacts, { deviceId, name, note, lastConnected });
    });
  }

  remove(deviceId: string): Promise<Contact[]> {
    return this.change((contacts) => contacts.filter((c) => c.deviceId !== deviceId));
  }

  /** A session has started. The name given by the teacher stays. */
  connected(deviceId: string, studentName: string): Promise<Contact[]> {
    return this.change((contacts) => {
      const existing = contacts.find((c) => c.deviceId === deviceId);
      return replace(contacts, {
        deviceId,
        name: existing?.name || studentName.trim(),
        note: existing?.note ?? '',
        lastConnected: Date.now(),
      });
    });
  }

  async exportTo(path: string): Promise<void> {
    await writeFile(path, serialize(await this.list()), 'utf8');
  }

  /** Adds the students that are not in the book yet. Throws if it is not an address book. */
  async importFrom(path: string): Promise<{ contacts: Contact[]; added: number }> {
    const imported = AddressBookFileSchema.parse(JSON.parse(await readFile(path, 'utf8'))).contacts;
    let added = 0;
    const contacts = await this.change((current) => {
      const byId = new Map(current.map((c) => [c.deviceId, c]));
      for (const contact of imported) {
        if (!byId.has(contact.deviceId)) byId.set(contact.deviceId, contact);
      }
      added = byId.size - current.length;
      return [...byId.values()];
    });
    return { contacts, added };
  }

  private change(update: (contacts: Contact[]) => Contact[]): Promise<Contact[]> {
    return this.enqueue(async () => {
      const next = update(await this.load());
      if (next.length > MAX_CONTACTS) throw new Error('The address book is full');
      const tmp = `${this.file}.tmp`;
      await writeFile(tmp, serialize(next), 'utf8');
      await rename(tmp, this.file);
      this.contacts = next;
      return next;
    });
  }

  private async load(): Promise<Contact[]> {
    if (this.contacts) return this.contacts;
    let text: string;
    try {
      text = await readFile(this.file, 'utf8');
    } catch (err) {
      // Anything else, such as a locked file, must not end in an empty book being saved over it.
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      return (this.contacts = []);
    }
    try {
      this.contacts = AddressBookFileSchema.parse(JSON.parse(text)).contacts;
    } catch (err) {
      console.error('The address book is damaged, keeping a copy', err);
      await copyFile(this.file, `${this.file}.damaged`);
      this.contacts = [];
    }
    return this.contacts;
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task);
    this.queue = result.catch(() => undefined);
    return result;
  }
}

function replace(contacts: Contact[], contact: Contact): Contact[] {
  return [...contacts.filter((c) => c.deviceId !== contact.deviceId), contact];
}

function serialize(contacts: Contact[]): string {
  return JSON.stringify({ version: 1, contacts }, null, 2);
}
