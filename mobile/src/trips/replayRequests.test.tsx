// A replay's reads belong to its screen, its day and its session: leaving, changing day or signing
// out cuts the pending request off instead of letting an old answer land.
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cancelRequests } from '@/api/client';
import { useLoad } from '@/api/hooks';
import { dayWindow } from '@/lib/readerTime';

type TrackAnswer = { points: Array<{ at: string }> };
const lost = vi.hoisted(() => vi.fn());
const focus = vi.hoisted(() => ({ current: (): (() => void) => () => {} }));

vi.mock('expo-router', () => ({
  useFocusEffect: (callback: () => () => void) => {
    focus.current = callback;
  },
}));
vi.mock('react-native', () => ({
  AppState: {
    currentState: 'active',
    addEventListener: () => ({ remove: vi.fn() }),
  },
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({ base: 'https://example.invalid', lost }),
}));

let current: {
  data: unknown;
  error: string | null;
  pending: boolean;
  loading: boolean;
} | null = null;

function Harness({ day }: { day: string }) {
  const read = useLoad('/v1/vehicles/{id}/track', {
    params: { id: 'unit-1' },
    query: dayWindow(day, 'Europe/Berlin'),
    resetOnKeyChange: true,
  });
  current = {
    data: read.data,
    error: read.error,
    pending: read.pending,
    loading: read.loading,
  };
  return null;
}

type Pending = {
  signal: AbortSignal;
  resolve: (answer: Response) => void;
  reject: (reason: unknown) => void;
};
const pending: Pending[] = [];

beforeEach(() => {
  cancelRequests();
  pending.length = 0;
  current = null;
  lost.mockReset();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'fetch',
    vi.fn((_url: string, init?: RequestInit) => {
      const signal = init?.signal as AbortSignal;
      return new Promise<Response>((resolve, reject) => {
        pending.push({
          signal,
          resolve: (answer) => {
            if (!signal.aborted) resolve(answer);
          },
          reject: (reason) => {
            if (!signal.aborted) reject(reason);
          },
        });
        signal.addEventListener('abort', () => reject(new Error('aborted')));
      });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  cancelRequests();
  vi.restoreAllMocks();
});

describe('replay requests are cancelled with their owner', () => {
  it('leaving the screen aborts its pending track request', async () => {
    let screen!: ReactTestRenderer;
    await act(async () => {
      screen = create(<Harness day="2026-03-29" />);
    });
    expect(pending).toHaveLength(1);
    expect(pending[0]?.signal.aborted).toBe(false);
    await act(async () => screen.unmount());
    expect(pending[0]?.signal.aborted).toBe(true);
  });

  it('changing the day cancels the old day request and clears the old day state', async () => {
    let screen!: ReactTestRenderer;
    await act(async () => {
      screen = create(<Harness day="2026-03-29" />);
    });
    const answer: TrackAnswer = { points: [{ at: '2026-03-29T10:00:00.000Z' }] };
    await act(async () => pending[0]?.resolve(Response.json(answer)));
    expect(current?.data).toEqual(answer);
    expect(current?.pending).toBe(false);

    // The next day's read is still pending when a third day is chosen: it is cancelled and the
    // old answer is already gone from the screen.
    await act(async () => screen.update(<Harness day="2026-03-28" />));
    expect(pending).toHaveLength(2);
    expect(current).toMatchObject({ data: null, pending: true });
    await act(async () => screen.update(<Harness day="2026-03-27" />));
    expect(pending).toHaveLength(3);
    expect(pending[1]?.signal.aborted).toBe(true);
    expect(current).toMatchObject({ data: null, pending: true });
    await act(async () => screen.unmount());
    expect(pending[2]?.signal.aborted).toBe(true);
  });

  it('signing out cancels the pending replay request for the session', async () => {
    let screen!: ReactTestRenderer;
    await act(async () => {
      screen = create(<Harness day="2026-03-29" />);
    });
    expect(pending).toHaveLength(1);
    await act(async () => cancelRequests());
    expect(pending[0]?.signal.aborted).toBe(true);
    await act(async () => screen.unmount());
  });
});
