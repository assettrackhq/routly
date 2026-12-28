// Uploading, assigning and re-reading tachograph files over the contract's routes. Writes are
// never retried: an upload whose answer is lost is reconciled by re-reading the list instead.
import { ApiError, call, receive, refusal } from '@/api/client';
import type { TachoAssignBody, TachoFile, TachoFileList } from '@/api/schema';
import { LIMITS } from '@/config/limits';

export interface TachoUploadInput {
  name: string;
  bytes: Uint8Array;
}

export interface UploadedTachoFile {
  /** 201 when the install stored the bytes now, 200 when it already had them. */
  status: 200 | 201;
  file: TachoFile;
}

/** Sends the picked bytes unchanged, outside the JSON timeout, with cancellation still attached. */
export async function uploadTachoFile(
  base: string,
  input: TachoUploadInput,
  signal?: AbortSignal,
): Promise<UploadedTachoFile> {
  return receive(
    base,
    'post',
    '/v1/tacho/files',
    { query: { name: input.name }, raw: input.bytes, signal },
    async (answer) => {
      if (answer.status === 200 || answer.status === 201) {
        return { status: answer.status, file: (await answer.json()) as TachoFile };
      }
      throw new ApiError(answer.status, await refusal(answer));
    },
  );
}

/** Says whose an unmatched file is: a vehicle for a VU file, a driver for a card file. */
export function assignTachoFile(
  base: string,
  id: string,
  body: TachoAssignBody,
  signal?: AbortSignal,
): Promise<TachoFile> {
  return call(base, 'patch', '/v1/tacho/files/{id}', { params: { id }, body, signal });
}

/** One page of the install's list, newest received first. */
export function listTachoFiles(
  base: string,
  page = 1,
  signal?: AbortSignal,
): Promise<TachoFileList> {
  return call(base, 'get', '/v1/tacho/files', {
    query: { page: String(page), pageSize: String(LIMITS.pageSize) },
    signal,
  });
}

export interface TachoListScan {
  files: TachoFile[];
  total: number;
  /** Every retained row was read, so absence from these rows is proven. */
  complete: boolean;
}

/**
 * Reads list pages until the install's reported total or the page cap. A snapshot around an
 * upload has to exist before the upload is sent, because the list cannot be un-changed later.
 */
export async function scanTachoFiles(base: string, signal?: AbortSignal): Promise<TachoListScan> {
  const files: TachoFile[] = [];
  let total = 0;
  for (let page = 1; page <= LIMITS.tachoReconcilePages; page += 1) {
    const answer = await listTachoFiles(base, page, signal);
    total = answer.total;
    files.push(...answer.files);
    if (files.length >= total || answer.files.length === 0) {
      return { files, total, complete: true };
    }
  }
  return { files, total, complete: false };
}

export interface UploadRef {
  name: string;
  size: number;
}

/** The name the install would have stored, so a trimmed or truncated upload name still matches. */
const storedName = (name: string | null | undefined): string =>
  (name ?? '').trim().slice(0, LIMITS.tachoFileNameChars);

const refKey = (input: UploadRef): string => `${storedName(input.name)}\u0000${input.size}`;
const fileKey = (file: TachoFile): string => `${storedName(file.fileName)}\u0000${file.size}`;

export type UploadOutcome = 'arrived' | 'absent' | 'unconfirmed';

/**
 * Whether an upload whose answer was lost arrived. Only a same-name/same-size row with an id
 * absent from a complete before-snapshot can prove this attempt stored bytes; an older row with
 * the same key proves nothing about it. A scan that hit its page cap leaves the result undecided
 * rather than guessing either side.
 */
export function uploadOutcome(
  before: TachoListScan | null,
  after: TachoListScan,
  input: UploadRef,
): UploadOutcome {
  const key = refKey(input);
  const candidates = after.files.filter((file) => fileKey(file) === key);
  if (before?.complete) {
    const known = new Set(before.files.map((file) => file.id));
    if (candidates.some((file) => !known.has(file.id))) return 'arrived';
    return after.complete ? 'absent' : 'unconfirmed';
  }
  if (candidates.length > 0) return 'unconfirmed';
  return after.complete ? 'absent' : 'unconfirmed';
}
