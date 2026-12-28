// The originals overlapping a period as one zip. The server's bytes are downloaded whole and
// written into the shared Routly handoff file before the system sheet opens. A failed download,
// refusal or cancel creates no handoff file and leaves nothing behind.
import { ApiError } from '@/api/client';
import { download } from '@/api/download';
import { readFailure } from '@/api/failure';
import type { TachoExportQuery } from '@/api/schema';
import { createHandoffFile, HandoffError, handoffFile, removeHandoffFile } from '@/media/handoff';

export interface TachoExportFile {
  bytes: Uint8Array;
  filename: string;
  received: number;
  total: number | null;
}

export interface TachoExportOptions {
  signal?: AbortSignal;
  progress?: (received: number, total: number | null) => void;
}

export const MISSING_NOTE =
  'MISSING.txt in the zip lists uncovered days of the period and originals the server no longer holds.';

const MIME = 'application/zip';

const concat = (chunks: Uint8Array[], total: number): Uint8Array => {
  const all = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.byteLength;
  }
  return all;
};

/** Downloads the whole zip, keeping the status and server wording of a refusal. */
export async function fetchTachoExport(
  base: string,
  query: TachoExportQuery,
  options: Pick<TachoExportOptions, 'signal' | 'progress'> = {},
): Promise<TachoExportFile> {
  const chunks: Uint8Array[] = [];
  const done = await download(base, '/v1/tacho/export', {
    query: {
      from: query.from,
      to: query.to,
      vehicleId: query.vehicleId,
      driverId: query.driverId,
    },
    signal: options.signal,
    write: (chunk) => {
      chunks.push(chunk);
    },
    progress: options.progress,
  });
  // The server names this attachment from the same two days it was asked for.
  const filename = `tachograph_${query.from}_${query.to}.zip`;
  return {
    bytes: concat(chunks, done.received),
    filename,
    received: done.received,
    total: done.total,
  };
}

/** Fetch, write into the Routly handoff file, then open the system sheet for its URI. A failed
 * download or handoff leaves no file; a completed handoff keeps its shared copy for retention. */
export async function exportTacho(
  base: string,
  query: TachoExportQuery,
  options: TachoExportOptions = {},
): Promise<TachoExportFile> {
  const file = await fetchTachoExport(base, query, options);
  if (options.signal?.aborted) throw new ApiError(0, 'The request was cancelled.', true);
  let destination: ReturnType<typeof createHandoffFile> | null = null;
  let handedOff = false;
  try {
    destination = createHandoffFile('.zip');
    await destination.write(file.bytes);
    if (options.signal?.aborted) throw new ApiError(0, 'The request was cancelled.', true);
    await handoffFile(destination, MIME, file.filename, options.signal);
    handedOff = true;
  } catch (reason) {
    if (reason instanceof ApiError || reason instanceof HandoffError) throw reason;
    throw new HandoffError('The archive could not be written on this phone.');
  } finally {
    if (!handedOff && destination !== null) removeHandoffFile(destination);
  }
  return file;
}

/** A failed export is worded for the screen; server refusals keep their own wording. */
export function tachoExportFailure(reason: unknown): string {
  const nothing = 'Nothing was saved or shared.';
  if (reason instanceof HandoffError) return `${reason.message} ${nothing}`;
  if (reason instanceof ApiError) {
    if (reason.cancelled) return `Export cancelled. ${nothing}`;
    if (reason.status === 401) return 'Your session has ended. Sign in again.';
    if ([400, 403, 413, 500].includes(reason.status)) return `${reason.message} ${nothing}`;
    return `${readFailure(reason)} ${nothing}`;
  }
  const lost = reason instanceof Error && reason.message.startsWith('The connection ended');
  return lost ? `${reason.message} ${nothing}` : `${readFailure(reason)} ${nothing}`;
}
