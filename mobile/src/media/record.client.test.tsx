import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Recording } from '@/api/schema';
import { useRecord } from './record';

vi.hoisted(() => Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }));

vi.mock('@/api/access', () => ({
  useAccess: () => ({ can: () => true, error: null }),
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({
    base: 'https://install.example.com',
    headers: { Cookie: 'fs_session=owner' },
    lost: vi.fn(),
  }),
}));
vi.mock('./liveRequest', () => ({ openLive: vi.fn() }));
vi.mock('@/lib/feel', () => ({ feel: { done: vi.fn(), refused: vi.fn() } }));

const row: Recording = {
  id: 'accepted-but-unreadable',
  vehicleId: 'unit-1',
  ident: 'camera-1',
  startedAt: '2026-10-01T12:00:00.000Z',
  endedAt: null,
  eventId: null,
  discarded: false,
  by: 'person-1',
};
let record: ReturnType<typeof useRecord>;
function Probe({ channel }: { channel: number }) {
  record = useRecord('unit-1', channel);
  return null;
}
let screen: ReactTestRenderer | undefined;

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(async () => {
  await act(async () => screen?.unmount());
  screen = undefined;
  vi.unstubAllGlobals();
});

describe('record creation real cancellation', () => {
  it('aborts the response reader and never guesses an accepted create row whose ID is lost', async () => {
    const accepted = Promise.withResolvers<Response>();
    const requests: Array<{ url: string; signal?: AbortSignal }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
        const url = String(input);
        requests.push({ url, signal: options?.signal ?? undefined });
        if (url.endsWith('/recordings')) return accepted.promise;
        throw new Error(`Unexpected request after lost ownership: ${url}`);
      }),
    );
    await act(async () => {
      screen = create(<Probe channel={1} />);
    });
    act(() => {
      void record.toggle();
    });
    await act(async () => undefined);
    expect(requests).toHaveLength(1);
    const signal = requests[0]?.signal;
    await act(async () => screen?.update(<Probe channel={2} />));
    expect(signal?.aborted).toBe(true);
    // The server accepted create, but cancellation won before its ID reached the owner.
    await act(async () => {
      accepted.resolve(
        new Response(JSON.stringify(row), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).not.toContain('/recordings/accepted-but-unreadable/');
    expect(record.phase).toBe('idle');
  });
});
