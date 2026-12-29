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

const app = vi.hoisted(() => ({
  state: 'active',
  listeners: [] as Array<(next: string) => void>,
}));

vi.mock('expo-router', () => ({ useFocusEffect: () => {} }));
vi.mock('react-native', () => ({
  AppState: {
    get currentState() {
      return app.state;
    },
    addEventListener: (_: string, listener: (next: string) => void) => {
      app.listeners.push(listener);
      return {
        remove: () => {
          const at = app.listeners.indexOf(listener);
          if (at >= 0) app.listeners.splice(at, 1);
        },
      };
    },
  },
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
  app.state = 'active';
  app.listeners.length = 0;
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
    await act(async () => {
      app.state = 'background';
      for (const listener of app.listeners) listener('background');
    });
    await act(async () => {});
    await act(async () => {
      app.state = 'active';
      for (const listener of app.listeners) listener('active');
    });
    await act(async () => {});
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

  it('does not revive an expired watch when the app returns to the foreground', async () => {
    vi.useFakeTimers();
    await act(async () => {
      tree = create(<Asking />);
    });
    await act(async () => {
      await clip!.pull(ask);
    });
    await act(async () => {});
    expect(reads()).toBeGreaterThan(0);

    await act(async () => {
      vi.advanceTimersByTime(LIMITS.clipWatchMs);
      await Promise.resolve();
    });
    await act(async () => {});
    const stopped = reads();

    await act(async () => {
      app.state = 'background';
      for (const listener of app.listeners) listener('background');
    });
    await act(async () => {
      app.state = 'active';
      for (const listener of app.listeners) listener('active');
    });
    await act(async () => {});
    await act(async () => {
      vi.advanceTimersByTime(LIMITS.pollMs * 2);
      await Promise.resolve();
    });
    expect(reads()).toBe(stopped);
    expect(clip?.media).toBeNull();
    await act(async () => tree?.unmount());
  });

  it('finds a reused request past page one and stops once its stored id appears', async () => {
    probe.call.mockImplementation(
      async (_base: string, method: string, path: string, options?: Record<string, unknown>) => {
        const query = options?.query as Record<string, unknown> | undefined;
        probe.calls.push({
          method,
          path,
          query,
          signal: options?.signal as AbortSignal | undefined,
        });
        if (method === 'post' && path === '/v1/sd/requests') return queued();
        if (method === 'get' && path === '/v1/sd/requests' && query?.page === '1') {
          const newer = Array.from({ length: LIMITS.pageSize }, (_, at) =>
            queued({ id: `newer-${at}` }),
          );
          return {
            requests: newer,
            total: LIMITS.pageSize + 5,
            page: 1,
            pageSize: LIMITS.pageSize,
          };
        }
        if (method === 'get' && path === '/v1/sd/requests' && query?.page === '2') {
          return {
            requests: [queued({ status: 'done', progress: 1, mediaIds: ['clip-2'] })],
            total: LIMITS.pageSize + 5,
            page: 2,
            pageSize: LIMITS.pageSize,
          };
        }
        throw new Error(`unexpected ${method} ${path} page ${String(query?.page)}`);
      },
    );
    vi.useFakeTimers();
    await act(async () => {
      tree = create(<Asking />);
    });
    await act(async () => {
      await clip!.pull(ask);
    });
    await act(async () => {});
    const readsHere = probe.calls.filter((one) => one.method === 'get');
    expect(readsHere.map((one) => one.query?.page)).toEqual(['1', '2']);
    expect(clip?.media).toBe('clip-2');
    await act(async () => {
      vi.advanceTimersByTime(LIMITS.pollMs * 3);
      await Promise.resolve();
    });
    expect(probe.calls.filter((one) => one.method === 'get')).toHaveLength(2);
    await act(async () => tree?.unmount());
  });

  it('reads the page size the install answered with when deciding the walk has ended', async () => {
    // The server may cap a requested page size: here 25 was asked for and 10 came back.
    probe.call.mockImplementation(
      async (_base: string, method: string, path: string, options?: Record<string, unknown>) => {
        const query = options?.query as Record<string, unknown> | undefined;
        probe.calls.push({
          method,
          path,
          query,
          signal: options?.signal as AbortSignal | undefined,
        });
        if (method === 'post' && path === '/v1/sd/requests') return queued();
        if (method === 'get' && path === '/v1/sd/requests' && query?.page === '1') {
          const newer = Array.from({ length: 10 }, (_, at) => queued({ id: `newer-${at}` }));
          return { requests: newer, total: 15, page: 1, pageSize: 10 };
        }
        if (method === 'get' && path === '/v1/sd/requests' && query?.page === '2') {
          return {
            requests: [queued({ status: 'done', progress: 1, mediaIds: ['clip-paged'] })],
            total: 15,
            page: 2,
            pageSize: 10,
          };
        }
        throw new Error(`unexpected ${method} ${path} page ${String(query?.page)}`);
      },
    );
    vi.useFakeTimers();
    await act(async () => {
      tree = create(<Asking />);
    });
    await act(async () => {
      await clip!.pull(ask);
    });
    await act(async () => {});
    expect(probe.calls.filter((one) => one.method === 'get').map((one) => one.query?.page)).toEqual(
      ['1', '2'],
    );
    expect(clip?.media).toBe('clip-paged');
    await act(async () => tree?.unmount());
  });

  it('cuts off a page walk at the deadline and accepts no clip found after it', async () => {
    let held: ((answer: unknown) => void) | undefined;
    probe.call.mockImplementation(
      async (_base: string, method: string, path: string, options?: Record<string, unknown>) => {
        const query = options?.query as Record<string, unknown> | undefined;
        probe.calls.push({
          method,
          path,
          query,
          signal: options?.signal as AbortSignal | undefined,
        });
        if (method === 'post' && path === '/v1/sd/requests') return queued();
        if (method === 'get' && path === '/v1/sd/requests' && query?.page === '1') {
          const newer = Array.from({ length: LIMITS.pageSize }, (_, at) =>
            queued({ id: `newer-${at}` }),
          );
          return {
            requests: newer,
            total: LIMITS.pageSize * 3,
            page: 1,
            pageSize: LIMITS.pageSize,
          };
        }
        if (method === 'get' && path === '/v1/sd/requests' && query?.page === '2') {
          return new Promise((resolve) => {
            held = resolve;
          });
        }
        throw new Error(`unexpected ${method} ${path} page ${String(query?.page)}`);
      },
    );
    vi.useFakeTimers();
    await act(async () => {
      tree = create(<Asking />);
    });
    await act(async () => {
      await clip!.pull(ask);
    });
    await act(async () => {});
    const gets = () => probe.calls.filter((one) => one.method === 'get');
    expect(gets().map((one) => one.query?.page)).toEqual(['1', '2']);
    const second = gets()[1];
    expect(second?.signal?.aborted).toBe(false);

    // The watch deadline passes while page two is still out.
    await act(async () => {
      vi.advanceTimersByTime(LIMITS.clipWatchMs);
      await Promise.resolve();
    });
    expect(second?.signal?.aborted).toBe(true);

    // A later answer carrying the watched row with a stored file must not land as found.
    await act(async () => {
      held?.({
        requests: [queued({ status: 'done', progress: 1, mediaIds: ['late'] })],
        total: LIMITS.pageSize * 3,
        page: 2,
        pageSize: LIMITS.pageSize,
      });
      await Promise.resolve();
    });
    await act(async () => {});
    expect(gets().map((one) => one.query?.page)).toEqual(['1', '2']);
    expect(clip?.media).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(LIMITS.pollMs * 3);
      await Promise.resolve();
    });
    expect(gets()).toHaveLength(2);
    expect(clip?.media).toBeNull();
    await act(async () => tree?.unmount());
  });

  it('stops reading the queue while the app is in the background and resumes on return', async () => {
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
      app.state = 'background';
      for (const listener of app.listeners) listener('background');
    });
    const paused = reads();
    await act(async () => {
      vi.advanceTimersByTime(LIMITS.pollMs * 3);
      await Promise.resolve();
    });
    expect(reads()).toBe(paused);

    await act(async () => {
      app.state = 'active';
      for (const listener of app.listeners) listener('active');
    });
    await act(async () => {});
    expect(reads()).toBe(paused + 1);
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
