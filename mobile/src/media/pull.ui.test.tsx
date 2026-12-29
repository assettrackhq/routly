// The clip ask watch: a fresh 201 is queued with no files, so the row reads the queue until the
// stored id appears, for a bounded time, and lets the read go when the row leaves.
import { act } from 'react';
import { create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SdRequest } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { usePullClip } from './pull';

interface Call {
  method: string;
  path: string;
  query?: Record<string, unknown>;
  signal?: AbortSignal;
}
const probe = vi.hoisted(() => ({
  calls: [] as Call[],
  lost: vi.fn(),
  call: vi.fn(),
}));

vi.mock('expo-router', () => ({ useFocusEffect: () => {} }));
vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({ base: 'https://fleet.test', lost: probe.lost }),
}));
vi.mock('@/api/client', () => ({
  call: probe.call,
  ApiError: class ApiError extends Error {
    constructor(
      public readonly status: number,
      message: string,
    ) {
      super(message);
    }
  },
}));
vi.mock('@/lib/feel', () => ({ feel: { done: vi.fn(), refused: vi.fn() } }));

const queued = (extra: Partial<SdRequest> = {}): SdRequest => ({
  id: 'pull-1',
  vehicleId: 'unit-1',
  vehicleName: 'Unit 1',
  channels: [1],
  from: '2026-03-29T05:59:30.000Z',
  to: '2026-03-29T06:00:30.000Z',
  mode: 'when_online',
  quality: 'sd',
  status: 'queued',
  progress: 0,
  sizeBytes: 0,
  mediaIds: [],
  error: null,
  askedBy: 'me',
  askedAt: '2026-03-29T06:00:00.000Z',
  attempts: 0,
  dueAt: null,
  sentAt: null,
  eventId: null,
  ...extra,
});

let clip: ReturnType<typeof usePullClip> | null = null;
function Asking() {
  clip = usePullClip();
  return null;
}

let row: SdRequest;
let tree: ReactTestRenderer | undefined;
const reads = () => probe.calls.filter((one) => one.method === 'get').length;
const ask = {
  vehicleId: 'unit-1',
  channels: [1],
  from: '2026-03-29T05:59:30.000Z',
  to: '2026-03-29T06:00:30.000Z',
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  probe.calls.length = 0;
  probe.call.mockReset();
  row = queued();
  probe.call.mockImplementation(
    async (_base: string, method: string, path: string, options?: Record<string, unknown>) => {
      probe.calls.push({
        method,
        path,
        query: options?.query as Record<string, unknown> | undefined,
        signal: options?.signal as AbortSignal | undefined,
      });
      if (method === 'post' && path === '/v1/sd/requests') return row;
      if (method === 'get' && path === '/v1/sd/requests') {
        return { requests: [row], total: 1, page: 1, pageSize: LIMITS.pageSize };
      }
      throw new Error(`unexpected ${method} ${path}`);
    },
  );
});
afterEach(() => {
  vi.useRealTimers();
});

describe('clip request watch', () => {
  it('reads the queue for the created request until the stored media id appears', async () => {
    vi.useFakeTimers();
    await act(async () => {
      tree = create(<Asking />);
    });
    expect(probe.call).not.toHaveBeenCalled();

    await act(async () => {
      await clip!.pull(ask);
    });
    await act(async () => {});
    expect(reads()).toBe(1);
    const first = probe.calls.find((one) => one.method === 'get');
    expect(first?.query).toEqual({
      units: 'unit-1',
      page: '1',
      pageSize: String(LIMITS.pageSize),
    });
    expect(clip?.media).toBeNull();

    row = queued({ status: 'done', progress: 1, mediaIds: ['clip-1'] });
    await act(async () => {
      vi.advanceTimersByTime(LIMITS.pollMs);
    });
    await act(async () => {});
    expect(clip?.media).toBe('clip-1');

    const settled = reads();
    await act(async () => {
      vi.advanceTimersByTime(LIMITS.pollMs * 3);
      await Promise.resolve();
    });
    expect(reads()).toBe(settled);
    await act(async () => tree?.unmount());
  });

  it('stops reading the queue when the watch bound passes without a stored clip', async () => {
    vi.useFakeTimers();
    await act(async () => {
      tree = create(<Asking />);
    });
    await act(async () => {
      await clip!.pull(ask);
    });
    await act(async () => {});
    expect(reads()).toBe(1);

    await act(async () => {
      vi.advanceTimersByTime(LIMITS.clipWatchMs);
      await Promise.resolve();
    });
    await act(async () => {});
    const stopped = reads();
    await act(async () => {
      vi.advanceTimersByTime(LIMITS.pollMs * 4);
      await Promise.resolve();
    });
    expect(reads()).toBe(stopped);
    expect(clip?.media).toBeNull();
    await act(async () => tree?.unmount());
  });

  it('aborts the queue read when the result row leaves before the clip lands', async () => {
    let held: ((answer: unknown) => void) | undefined;
    probe.call.mockImplementation(
      async (_base: string, method: string, path: string, options?: Record<string, unknown>) => {
        probe.calls.push({
          method,
          path,
          query: options?.query as Record<string, unknown> | undefined,
          signal: options?.signal as AbortSignal | undefined,
        });
        if (method === 'post' && path === '/v1/sd/requests') return row;
        if (method === 'get' && path === '/v1/sd/requests') {
          return new Promise((resolve) => {
            held = resolve;
          });
        }
        throw new Error(`unexpected ${method} ${path}`);
      },
    );
    await act(async () => {
      tree = create(<Asking />);
    });
    await act(async () => {
      await clip!.pull(ask);
    });
    await act(async () => {});
    const read = probe.calls.find((one) => one.method === 'get');
    expect(read?.signal?.aborted).toBe(false);
    await act(async () => tree?.unmount());
    expect(read?.signal?.aborted).toBe(true);
    held?.({ requests: [], total: 0, page: 1, pageSize: LIMITS.pageSize });
  });
});
