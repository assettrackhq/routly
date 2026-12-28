// The whole original DDD file is downloaded into a temporary cache copy, checked against the
// install's SHA-256, and only then handed to the system save/share sheet. The copy is removed on
// cancellation and on every failure; once handed off, it follows the shared media handoff's
// bounded retention, pruning and sign-out cleanup, because the system share callback does not
// prove the recipient finished reading it.
import { ApiError } from '@/api/client';
import { download } from '@/api/download';
import { readFailure } from '@/api/failure';
import type { TachoFile } from '@/api/schema';
import { createHandoffWriter } from '@/media/file';
import { createHandoffFile, HandoffError, handoffFile, removeHandoffFile } from '@/media/handoff';

const incomplete = () =>
  new Error('The whole original did not arrive. Nothing was saved or shared.');
const checksum = () =>
  new Error(
    'The downloaded original does not match the checksum the install recorded. Nothing was saved or shared.',
  );
class LocalFileError extends Error {
  name = 'LocalFileError';
}

async function local<T>(operation: () => T | Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (reason) {
    throw new LocalFileError('The original could not be written on this phone.', { cause: reason });
  }
}

export async function prepareOriginal(
  base: string,
  file: TachoFile,
  signal?: AbortSignal,
  progress?: (received: number, total: number | null) => void,
  handoff?: () => void,
): Promise<number> {
  // A server-provided name can add a display extension, never a path or a whole name.
  const extension = file.fileName?.match(/\.[a-z0-9]{1,10}$/i)?.[0] ?? '.ddd';
  const destination = await local(() => createHandoffFile(extension));
  const writer = createHandoffWriter(destination, local);
  let handedOff = false;
  try {
    const result = await download(base, '/v1/tacho/files/{id}/original', {
      params: { id: file.id },
      signal,
      progress,
      write: writer.write,
    });
    if (signal?.aborted) throw new ApiError(0, 'The request was cancelled.', true);
    if (result.received !== file.size || (await local(() => destination.size)) !== file.size)
      throw incomplete();
    const digest = (await local(() => destination.digest('SHA-256'))).toLowerCase();
    if (digest !== file.sha256.toLowerCase()) throw checksum();
    if (signal?.aborted) throw new ApiError(0, 'The request was cancelled.', true);
    handoff?.();
    await handoffFile(destination, 'application/octet-stream', undefined, signal);
    handedOff = true;
    return result.received;
  } finally {
    await writer.close();
    if (!handedOff) removeHandoffFile(destination);
  }
}

/** The 410 wording is the same everywhere, so a screen can make the absence stable. */
export const ORIGINAL_GONE =
  'The original is no longer on the server’s disk. It cannot be downloaded again.';

export const originalFailure = (reason: unknown): string => {
  if (reason instanceof HandoffError) return `${reason.message} Nothing was saved or shared.`;
  if (reason instanceof ApiError && reason.status === 410) return ORIGINAL_GONE;
  if (reason instanceof ApiError && reason.status === 404) {
    return 'This tachograph file is no longer available. Nothing was saved or shared.';
  }
  if (reason instanceof ApiError && reason.cancelled) {
    return 'Download cancelled. Nothing was saved or shared.';
  }
  if (reason instanceof LocalFileError) {
    return 'The original could not be written on this phone. Nothing was saved or shared.';
  }
  if (
    reason instanceof Error &&
    (reason.message === incomplete().message || reason.message === checksum().message)
  ) {
    return reason.message;
  }
  return `${readFailure(reason)} Nothing was saved or shared.`;
};
