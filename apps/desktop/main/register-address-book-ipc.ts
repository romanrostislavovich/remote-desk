import { dialog, type BrowserWindow } from 'electron';
import { z } from 'zod';
import { DeviceIdSchema } from '@remote-desk/protocol';
import { IPC, type ImportResult } from '../shared/api';
import { ContactEditSchema, type Contact } from '../shared/contacts';
import type { AddressBook } from './address-book';

const ConnectedSchema = z.object({ deviceId: DeviceIdSchema, studentName: z.string().max(100) });
const FILTERS = [{ name: 'JSON', extensions: ['json'] }];

/** The renderer never names a file: the teacher picks it in the system dialog. */
export function registerAddressBookIpc(
  handle: (channel: string, handler: (payload: unknown) => unknown) => void,
  book: AddressBook,
  window: () => BrowserWindow | null,
  onChange: () => void,
): void {
  const changed = async (contacts: Promise<Contact[]>): Promise<Contact[]> => {
    const result = await contacts;
    onChange();
    return result;
  };
  handle(IPC.contactsList, () => book.list());
  handle(IPC.contactsSave, (edit) => changed(book.save(ContactEditSchema.parse(edit))));
  handle(IPC.contactsRemove, (id) => changed(book.remove(DeviceIdSchema.parse(id))));
  handle(IPC.contactsConnected, (payload) => {
    const { deviceId, studentName } = ConnectedSchema.parse(payload);
    return changed(book.connected(deviceId, studentName));
  });

  handle(IPC.contactsExport, async (): Promise<boolean> => {
    const parent = window();
    if (!parent) return false;
    const { filePath } = await dialog.showSaveDialog(parent, {
      defaultPath: 'remote-desk-students.json',
      filters: FILTERS,
    });
    if (!filePath) return false;
    await book.exportTo(filePath);
    return true;
  });
  handle(IPC.contactsImport, async (): Promise<ImportResult | null> => {
    const parent = window();
    if (!parent) return null;
    const { filePaths } = await dialog.showOpenDialog(parent, {
      properties: ['openFile'],
      filters: FILTERS,
    });
    const [path] = filePaths;
    if (!path) return null;
    try {
      const { added } = await book.importFrom(path);
      onChange();
      return { ok: true, added, contacts: await book.list() };
    } catch (err) {
      console.warn('Import failed', err);
      return { ok: false };
    }
  });
}
