import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, cancelRequests, holdCookie } from '@/api/client';
import type { TachoDue } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { deleteTracking, putTracking, trackedVehicles, trackingFailure } from './tracking';

const BASE = 'https://fleet.test';
const fetched = vi.fn<typeof fetch>();

const due = (id: string, trackedFrom = '2026-12-01'): TachoDue => ({
  subject: 'vehicle',
  id,
  name: `Vehicle ${id}`,
  trackedFrom,
  coveredThrough: null,
  dueOn: '2027-03-01',
  state: 'ok',
  cardExpiresOn: null,
  cardExpired: false,
  lockGaps: [],
});

beforeEach(() => {
  vi.stubGlobal('fetch', fetched);
  holdCookie('fs_session=tracking-test');
  fetched.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  holdCookie(null);
  cancelRequests();
});

/** The URL and init of one fetch call, with the request body decoded when JSON was sent. */
const callAt = (at: number) => {
  const [url, init] = fetched.mock.calls[at] ?? [];
  const text = typeof init?.body === 'string' ? init.body : undefined;
  return { url: String(url), init, body: text ? JSON.parse(text) : undefined };
};

describe('tracking requests', () => {
  it('turns a unit on with PUT /v1/tacho/units/{id} sending trackedFrom and returning the unit', async () => {
    fetched.mockResolvedValue(Response.json({ vehicleId: 'van-7', trackedFrom: '2026-12-20' }));
    await expect(putTracking(BASE, 'van-7', '2026-12-20')).resolves.toEqual({
      vehicleId: 'van-7',
      trackedFrom: '2026-12-20',
    });
    const { url, init, body } = callAt(0);
    expect(url).toBe('https://fleet.test/v1/tacho/units/van-7');
    expect(init?.method).toBe('PUT');
    expect(new Headers(init?.headers).get('content-type')).toBe('application/json');
    expect(body).toEqual({ trackedFrom: '2026-12-20' });
  });

  it('turns a unit off with DELETE /v1/tacho/units/{id} and returns { ok: true }', async () => {
    fetched.mockResolvedValue(Response.json({ ok: true }));
    await expect(deleteTracking(BASE, 'van-7')).resolves.toEqual({ ok: true });
    const { url, init } = callAt(0);
    expect(url).toBe('https://fleet.test/v1/tacho/units/van-7');
    expect(init?.method).toBe('DELETE');
    expect(init?.body).toBeUndefined();
  });

  it('keeps the server wording of a 404 refusal when turning off an untracked unit', async () => {
    fetched.mockResolvedValue(
      Response.json({ error: 'this vehicle is not tracked' }, { status: 404 }),
    );
    await expect(deleteTracking(BASE, 'van-7')).rejects.toMatchObject({
      status: 404,
      message: 'This vehicle is not tracked',
    });
  });

  it('reads tracked units from GET /v1/tacho/due?subject=vehicle and follows its pages', async () => {
    const page = (rows: TachoDue[], number: number, total: number) =>
      Response.json({
        due: rows,
        total,
        page: number,
        pageSize: LIMITS.pageSize,
      });
    fetched.mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.searchParams.get('page') === '1') return page([due('v1'), due('v2')], 1, 3);
      return page([due('v3', '2026-11-15')], 2, 3);
    });

    const rows = await trackedVehicles(BASE);
    expect(rows.map((row) => row.id)).toEqual(['v1', 'v2', 'v3']);
    expect(rows[2]?.trackedFrom).toBe('2026-11-15');
    expect(fetched).toHaveBeenCalledTimes(2);
    expect(callAt(0).url).toBe(
      `https://fleet.test/v1/tacho/due?subject=vehicle&page=1&pageSize=${LIMITS.pageSize}`,
    );
    expect(callAt(1).url).toBe(
      `https://fleet.test/v1/tacho/due?subject=vehicle&page=2&pageSize=${LIMITS.pageSize}`,
    );
    expect(callAt(0).init?.method).toBe('GET');
  });

  it('deduplicates repeated rows by id so a repeat does not count toward the total', async () => {
    fetched.mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.searchParams.get('page') === '1') {
        return Response.json({
          due: [due('v1'), due('v2')],
          total: 3,
          page: 1,
          pageSize: LIMITS.pageSize,
        });
      }
      return Response.json({
        due: [due('v2'), due('v3', '2026-11-15')],
        total: 3,
        page: 2,
        pageSize: LIMITS.pageSize,
      });
    });

    const rows = await trackedVehicles(BASE);
    expect(rows.map((row) => row.id)).toEqual(['v1', 'v2', 'v3']);
    expect(fetched).toHaveBeenCalledTimes(2);
  });

  it('ends the walk when a page adds only rows already read', async () => {
    fetched.mockImplementation(async () =>
      Response.json({
        due: [due('v1'), due('v2')],
        total: 5,
        page: 1,
        pageSize: LIMITS.pageSize,
      }),
    );

    const rows = await trackedVehicles(BASE);
    expect(rows.map((row) => row.id)).toEqual(['v1', 'v2']);
    expect(fetched).toHaveBeenCalledTimes(2);
  });

  it('ends the page walk on an empty page even when total disagrees', async () => {
    fetched.mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.searchParams.get('page') === '1') {
        return Response.json({
          due: [due('v1')],
          total: 5,
          page: 1,
          pageSize: LIMITS.pageSize,
        });
      }
      return Response.json({
        due: [],
        total: 5,
        page: 2,
        pageSize: LIMITS.pageSize,
      });
    });

    const rows = await trackedVehicles(BASE);
    expect(rows.map((row) => row.id)).toEqual(['v1']);
    expect(fetched).toHaveBeenCalledTimes(2);
  });

  it('reports an offline attempt as unreachable without changing anything', async () => {
    fetched.mockRejectedValue(new Error('Network request failed'));
    const failed = putTracking(BASE, 'van-7', '2026-12-20');
    await expect(failed).rejects.toBeInstanceOf(ApiError);
    await expect(failed).rejects.toMatchObject({ status: 0 });
    expect(trackingFailure(await failed.catch((reason: unknown) => reason))).toBe(
      'The install could not be reached. Try again.',
    );
  });
});

describe('tracking failure wording', () => {
  it('keeps a 400, 403 or 404 reason from the server', () => {
    expect(trackingFailure(new ApiError(400, 'TrackedFrom must be YYYY-MM-DD'))).toBe(
      'TrackedFrom must be YYYY-MM-DD',
    );
    expect(trackingFailure(new ApiError(403, 'Forbidden'))).toBe('Forbidden');
    expect(trackingFailure(new ApiError(404, 'No such vehicle'))).toBe('No such vehicle');
  });

  it('reports 401 as an ended session and a cancellation as interrupted', () => {
    expect(trackingFailure(new ApiError(401, 'Not signed in'))).toBe(
      'Your session has ended. Sign in again.',
    );
    expect(trackingFailure(new ApiError(0, 'The request was cancelled.', true))).toBe(
      'The request was interrupted. Try again.',
    );
  });

  it('reports a lost connection as unreachable', () => {
    expect(trackingFailure(new ApiError(0, 'Cannot reach https://fleet.test.'))).toBe(
      'The install could not be reached. Try again.',
    );
  });
});
