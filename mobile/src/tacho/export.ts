// The originals overlapping a period as one zip. The server's bytes stream straight into the
// shared Routly handoff file before the system sheet opens. A failed download, refusal or cancel
// leaves no handoff file and says why.
import { ApiError } from '@/api/client';
import { download } from '@/api/download';
import { readFailure } from '@/api/failure';
import type { TachoExportQuery } from '@/api/schema';
import { createHandoffWriter } from '@/media/file';
import { createHandoffFile, HandoffError, handoffFile, removeHandoffFile } from '@/media/handoff';

export interface TachoExportFile {
  filename: string;
  received: number;
  total: number | null;
}

export type TachoExportPhase = 'download' | 'handoff';

export interface TachoExportOptions {
  signal?: AbortSignal;
  progress?: (received: number, total: number | null) => void;
  // The download can be cancelled cleanly; the system sheet cannot, so the screen hides cancel
  // once handoff starts and never claims the shared copy was withdrawn.
  onPhase?: (phase: TachoExportPhase) => void;
}

export const MISSING_NOTE =
  'MISSING.txt in the zip lists uncovered days of the period and originals the server no longer holds.';

const MIME = 'application/zip';
const INCOMPLETE = 'The whole file did not arrive. Nothing was saved or shared.';

const local = async <T>(operation: () => T | Promise<T>): Promise<T> => {
  try {
    return await operation();
  } catch (reason) {
    if (reason instanceof HandoffError) throw reason;
    throw new HandoffError('The archive could not be written on this phone.');
  }
};

/** Stream the whole zip into the handoff file, then open the system sheet for its URI. A failed
 * download or handoff leaves no file; a completed handoff keeps its shared copy for retention. */
export async function exportTacho(
  base: string,
  query: TachoExportQuery,
  options: TachoExportOptions = {},
): Promise<TachoExportFile> {
  // The server names this attachment from the same two days it was asked for.
  const filename = `tachograph_${query.from}_${query.to}.zip`;
  options.onPhase?.('download');
  const destination = await local(() => createHandoffFile('.zip'));
  const writer = createHandoffWriter(destination, local);
  let handedOff = false;
  try {
    const done = await download(base, '/v1/tacho/export', {
      query: {
        from: query.from,
        to: query.to,
        vehicleId: query.vehicleId,
        driverId: query.driverId,
      },
      signal: options.signal,
      write: writer.write,
      progress: options.progress,
    });
    await writer.close();
    if (options.signal?.aborted) throw new ApiError(0, 'The request was cancelled.', true);
    if ((await local(() => destination.size)) !== done.received) {
      throw new Error(INCOMPLETE);
    }
    // Past this point an abort cannot stop shareAsync. The handoff either resolves and keeps the
    // file for retention or fails; it never turns into a cancelled download message.
    options.onPhase?.('handoff');
    await handoffFile(destination, MIME, filename, options.signal);
    handedOff = true;
    return { filename, received: done.received, total: done.total };
  } finally {
    // An append may still be pending when receive rejects. It must finish before deletion so no
    // late completion can recreate a cancelled or partial file.
    await writer.close();
    if (!handedOff) removeHandoffFile(destination);
  }
}

/** A failed export is worded for the screen; server refusals keep their own wording. */
export function tachoExportFailure(reason: unknown): string {
  const nothing = 'Nothing was saved or shared.';
  if (reason instanceof HandoffError) return `${reason.message} ${nothing}`;
  if (reason instanceof Error && reason.message === INCOMPLETE) return reason.message;
  if (reason instanceof ApiError) {
    if (reason.cancelled) return `Export cancelled. ${nothing}`;
    if (reason.status === 401) return 'Your session has ended. Sign in again.';
    if ([400, 403, 413, 500].includes(reason.status)) return `${reason.message} ${nothing}`;
    return `${readFailure(reason)} ${nothing}`;
  }
  const lost = reason instanceof Error && reason.message.startsWith('The connection ended');
  return lost ? `${reason.message} ${nothing}` : `${readFailure(reason)} ${nothing}`;
}
