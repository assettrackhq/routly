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

/** Re-reads the first page after an upload whose outcome the phone cannot know. */
export function listTachoFiles(base: string, signal?: AbortSignal): Promise<TachoFileList> {
  return call(base, 'get', '/v1/tacho/files', {
    query: { page: '1', pageSize: String(LIMITS.pageSize) },
    signal,
  });
}

/** Whether the upload with this name and size is among the list the install just answered. */
export function arrivedIn(
  list: TachoFileList,
  input: { name: string; size: number },
): TachoFile | null {
  return (
    list.files.find((file) => file.fileName === input.name && file.size === input.size) ?? null
  );
}
