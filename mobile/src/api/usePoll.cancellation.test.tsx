// One fleet request at a time: a new poll cancels the older one, leaving the screen cancels the
// active request, and a failed refresh keeps the last positions under the error.
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePoll } from '@/api/hooks';

const requests = vi.hoisted(() => vi.fn());
const lost = vi.hoisted(() => vi.fn());
type Pending = {
  resolve: (answer: unknown) => void;
  reject: (reason: Error) => void;
  signal: AbortSignal;
};
const pending: Pending[] = [];
let current: {
  data: unknown;
  error: string | null;
  loading: boolean;
  reload: () => void;
} | null = null;

function FleetPoll() {
  const read = usePoll('/v1/vehicles', { every: 1000 });
  current = { data: read.data, error: read.error, loading: read.loading, reload: read.reload };
  return null;
}

vi.mock('expo-router', () => ({
  useFocusEffect: () => {},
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
vi.mock('@/api/client', () => ({ call: requests, ApiError: class extends Error {} }));

const vehicles = { vehicles: [{ id: 'u1' }] };

beforeEach(() => {
  requests.mockReset();
  requests.mockImplementation(
    (_base: string, _method: string, _path: string, options: { signal: AbortSignal }) =>
      new Promise((resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(new Error('Request aborted')));
        pending.push({
          resolve: (answer) => {
            if (!options.signal.aborted) resolve(answer);
          },
          reject: (reason) => {
            if (!options.signal.aborted) reject(reason);
          },
          signal: options.signal,
        });
      }),
  );
  pending.length = 0;
  current = null;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

describe('fleet polling cancellation', () => {
  it('aborts an in-flight read before the next poll and ignores its abort error', async () => {
    vi.useFakeTimers();
    let screen: ReactTestRenderer | undefined;
    try {
      await act(async () => {
        screen = create(<FleetPoll />);
      });
      expect(requests).toHaveBeenCalledTimes(1);
      const first = pending[0];
      expect(first?.signal.aborted).toBe(false);

      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      expect(requests).toHaveBeenCalledTimes(2);
      expect(first?.signal.aborted).toBe(true);
      expect(current?.error).toBeNull();
      expect(current?.data).toBeNull();

      await act(async () => pending[1]?.resolve(vehicles));
      expect(current?.data).toEqual(vehicles);
      expect(current?.error).toBeNull();
      await act(async () => screen?.unmount());
    } finally {
      vi.useRealTimers();
    }
  });

  it('cancels the active request when the Fleet screen leaves', async () => {
    let screen: ReactTestRenderer | undefined;
    await act(async () => {
      screen = create(<FleetPoll />);
    });
    expect(requests).toHaveBeenCalledTimes(1);
    const active = pending[0];
    expect(active?.signal.aborted).toBe(false);
    await act(async () => screen?.unmount());
    expect(active?.signal.aborted).toBe(true);
    expect(current?.error).toBeNull();
  });

  it('keeps the last fleet positions under a failed refresh error', async () => {
    vi.useFakeTimers();
    let screen: ReactTestRenderer | undefined;
    try {
      await act(async () => {
        screen = create(<FleetPoll />);
      });
      await act(async () => pending[0]?.resolve(vehicles));
      expect(current?.data).toEqual(vehicles);

      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      await act(async () => pending[1]?.reject(new Error('The install could not be reached.')));
      expect(current?.data).toEqual(vehicles);
      expect(current?.error).toBe('The install could not be reached.');
      expect(lost).not.toHaveBeenCalled();
      await act(async () => screen?.unmount());
    } finally {
      vi.useRealTimers();
    }
  });
});
