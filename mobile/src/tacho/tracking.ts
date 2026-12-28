// A vehicle unit's tachograph tracking: the day counting starts from is set or moved with a PUT,
// stopped with a DELETE, and whether a unit is tracked is always read back from the due list.
import { ApiError, call } from '@/api/client';
import { readFailure } from '@/api/failure';
import type { Ok, TachoDue, TachoUnit } from '@/api/schema';
import { LIMITS } from '@/config/limits';

export const putTracking = (
  base: string,
  vehicleId: string,
  trackedFrom: string,
  signal?: AbortSignal,
): Promise<TachoUnit> =>
  call(base, 'put', '/v1/tacho/units/{id}', {
    params: { id: vehicleId },
    body: { trackedFrom },
    signal,
  });

export const deleteTracking = (
  base: string,
  vehicleId: string,
  signal?: AbortSignal,
): Promise<Ok> =>
  call(base, 'delete', '/v1/tacho/units/{id}', {
    params: { id: vehicleId },
    signal,
  });

/**
 * Every tracked vehicle unit from the due list, following pages until the server's total is read.
 * Rows are deduplicated by id so a repeated row never stands in for a missing one in the count.
 * An empty page, a page that adds nothing new, or a bad total ends the walk instead of looping.
 * Offset paging a re-sorted list can still miss a unit that moves across a page boundary while
 * the walk runs; only a consistent server listing can close that gap.
 */
export async function trackedVehicles(base: string, signal?: AbortSignal): Promise<TachoDue[]> {
  const due: TachoDue[] = [];
  const seen = new Set<string>();
  for (let page = 1; ; page += 1) {
    const answer = await call(base, 'get', '/v1/tacho/due', {
      query: {
        subject: 'vehicle',
        page: String(page),
        pageSize: String(LIMITS.pageSize),
      },
      signal,
    });
    let added = 0;
    for (const row of answer.due) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      due.push(row);
      added += 1;
    }
    if (added === 0 || seen.size >= answer.total) return due;
  }
}

/** A failed tracking change is worded for the screen; the server's refusal keeps its reason. */
export function trackingFailure(reason: unknown): string {
  if (reason instanceof ApiError) {
    if (reason.cancelled) return 'The request was interrupted. Try again.';
    if (reason.status === 401) return 'Your session has ended. Sign in again.';
    if (reason.status === 400 || reason.status === 403 || reason.status === 404) {
      return reason.message;
    }
  }
  return readFailure(reason);
}
