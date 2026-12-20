import { z } from 'zod';

/**
 * Reliable, ordered data channel for the file manager. Text messages are `FilesMessage`s; a binary
 * message is a piece of the file that is being transferred: 4 bytes of the transfer id (uint32,
 * big endian) and then the data.
 */
export const FILES_CHANNEL = 'files';
export const FILE_CHUNK_SIZE = 64 * 1024;
export const FILE_CHUNK_HEADER_SIZE = 4;

export const FileErrorCodeSchema = z.enum([
  'not-allowed',
  'not-found',
  'no-access',
  'exists',
  'in-use',
  'no-space',
  'invalid-name',
  'damaged',
  'unknown',
]);
export type FileErrorCode = z.infer<typeof FileErrorCodeSchema>;

/** Absolute path in the syntax of the computer it belongs to. */
const PathSchema = z.string().max(32_000);
const NameSchema = z.string().min(1).max(1024);
const IdSchema = z.number().int().nonnegative().max(0xffff_ffff);
const PathsSchema = z.array(PathSchema).min(1).max(10_000);
const CountSchema = z.number().int().nonnegative();

export const FileEntrySchema = z.object({
  name: NameSchema,
  kind: z.enum(['folder', 'file']),
  /** Shortcut made by the file system. Can be opened, but is never copied. */
  link: z.boolean(),
  size: CountSchema,
  /** Milliseconds since 1970. */
  modified: z.number(),
  /** Only in the list of places: where it leads. Otherwise it is the folder path plus the name. */
  path: PathSchema.optional(),
});
export type FileEntry = z.infer<typeof FileEntrySchema>;

export const FileListingSchema = z.object({
  /** Empty for the list of places (disks and the usual folders). */
  path: PathSchema,
  /** Null in the list of places. */
  parent: PathSchema.nullable(),
  separator: z.enum(['/', '\\']),
  entries: z.array(FileEntrySchema),
});
export type FileListing = z.infer<typeof FileListingSchema>;

/** What to do with files and folders that already exist in the target folder. */
export const FileConflictSchema = z.enum(['replace', 'keep-both', 'skip']);
export type FileConflict = z.infer<typeof FileConflictSchema>;

/** Path inside the transfer: `['project', 'src', 'index.ts']`. Checked by the receiver. */
const RelativePathSchema = z.array(NameSchema).min(1).max(512);

export const SkippedFileSchema = z.object({
  path: z.string().max(4096),
  code: FileErrorCodeSchema,
});
export type SkippedFile = z.infer<typeof SkippedFileSchema>;

/** Content of a transfer, in this order. The bytes of a file come between `file` and `file-end`. */
export const TransferItemSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('folder'), path: RelativePathSchema }),
  z.object({
    type: z.literal('file'),
    path: RelativePathSchema,
    size: CountSchema,
    modified: z.number(),
  }),
  z.object({ type: z.literal('file-end'), sha256: z.string().regex(/^[0-9a-f]{64}$/) }),
  /** Reading failed in the middle of the file: throw away what has arrived. */
  z.object({ type: z.literal('file-failed'), code: FileErrorCodeSchema }),
  /** The sender could not read it at all. */
  z.object({ type: z.literal('skipped'), file: SkippedFileSchema }),
  z.object({ type: z.literal('done') }),
]);
export type TransferItem = z.infer<typeof TransferItemSchema>;

export const FileOperationSchema = z.discriminatedUnion('op', [
  /** `''` lists the places, `'~'` the home folder. */
  z.object({ op: z.literal('list'), path: PathSchema }),
  z.object({ op: z.literal('create-folder'), parent: PathSchema, name: NameSchema }),
  z.object({ op: z.literal('rename'), path: PathSchema, name: NameSchema }),
  /** Moves to the recycle bin. */
  z.object({ op: z.literal('trash'), paths: PathsSchema }),
]);
export type FileOperation = z.infer<typeof FileOperationSchema>;

export const TransferTotalSchema = z.object({ files: CountSchema, bytes: CountSchema });
export type TransferTotal = z.infer<typeof TransferTotalSchema>;

export const FilesMessageSchema = z.discriminatedUnion('type', [
  // Teacher -> student
  z.object({ type: z.literal('fs.request'), id: IdSchema, request: FileOperationSchema }),
  z.object({ type: z.literal('transfer.download'), id: IdSchema, sources: PathsSchema }),
  z.object({
    type: z.literal('transfer.upload'),
    id: IdSchema,
    targetFolder: PathSchema,
    conflict: FileConflictSchema,
  }),

  // Student -> teacher. A long listing comes in parts, `more` is false in the last one.
  z.object({
    type: z.literal('fs.response'),
    id: IdSchema,
    listing: FileListingSchema.nullable(),
    more: z.boolean(),
  }),
  z.object({ type: z.literal('fs.error'), id: IdSchema, code: FileErrorCodeSchema }),

  // Sender -> receiver
  z.object({ type: z.literal('transfer.total'), id: IdSchema, total: TransferTotalSchema }),
  z.object({ type: z.literal('transfer.item'), id: IdSchema, item: TransferItemSchema }),

  // Receiver -> sender. `bytes` is everything processed so far and drives the flow control.
  z.object({
    type: z.literal('transfer.ack'),
    id: IdSchema,
    bytes: CountSchema,
    files: CountSchema,
  }),
  z.object({
    type: z.literal('transfer.finished'),
    id: IdSchema,
    files: CountSchema,
    skippedCount: CountSchema,
    /** The first of them. */
    skipped: z.array(SkippedFileSchema).max(50),
  }),

  // Both directions
  z.object({ type: z.literal('transfer.cancel'), id: IdSchema }),
  z.object({ type: z.literal('transfer.error'), id: IdSchema, code: FileErrorCodeSchema }),
]);
export type FilesMessage = z.infer<typeof FilesMessageSchema>;
