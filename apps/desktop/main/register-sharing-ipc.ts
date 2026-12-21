import { z } from 'zod';
import {
  FileConflictSchema,
  FileOperationSchema,
  TransferItemSchema,
  type TransferItem,
} from '@remote-desk/protocol';
import { IPC, type TransferPart } from '../shared/api';
import type { ClipboardSync } from './clipboard-sync';
import type { FileService } from './files/file-service';

const IdSchema = z.number().int().nonnegative();
const PartSchema = z.union([
  z.object({ type: z.literal('chunk'), data: z.instanceof(Uint8Array) }),
  TransferItemSchema satisfies z.ZodType<TransferItem>,
]) satisfies z.ZodType<TransferPart>;

const OpenReaderSchema = z.object({ id: IdSchema, sources: z.array(z.string()).min(1) });
const OpenWriterSchema = z.object({
  id: IdSchema,
  targetFolder: z.string(),
  conflict: FileConflictSchema,
  bytes: z.number().nonnegative(),
});
const WriteSchema = z.object({ id: IdSchema, parts: z.array(PartSchema) });

/** Files and clipboard. The permission is checked inside the services, for every call. */
export function registerSharingIpc(
  handle: (channel: string, handler: (payload: unknown) => unknown) => void,
  files: FileService,
  clipboard: ClipboardSync,
): void {
  handle(IPC.filesRun, (operation) => files.run(FileOperationSchema.parse(operation)));
  handle(IPC.filesOpenReader, (payload) => {
    const { id, sources } = OpenReaderSchema.parse(payload);
    return files.openReader(id, sources);
  });
  handle(IPC.filesRead, (id) => files.read(IdSchema.parse(id)));
  handle(IPC.filesOpenWriter, (payload) => {
    const { id, ...options } = OpenWriterSchema.parse(payload);
    return files.openWriter(id, options);
  });
  handle(IPC.filesWrite, (payload) => {
    const { id, parts } = WriteSchema.parse(payload);
    return files.write(id, parts);
  });
  handle(IPC.filesClose, (id) => files.close(IdSchema.parse(id)));

  handle(IPC.clipboardEnable, (enabled) => clipboard.setEnabled(z.boolean().parse(enabled)));
  handle(IPC.clipboardApply, (text) => clipboard.apply(z.string().parse(text)));
  handle(IPC.clipboardApplyImage, (png) =>
    clipboard.applyImage(z.instanceof(Uint8Array).parse(png)),
  );
}
