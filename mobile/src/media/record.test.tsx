import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Recording, StoredEvent } from '@/api/schema';
import { useRecord } from './record';

vi.hoisted(() => Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }));

const fixture = vi.hoisted(() => ({
  call: vi.fn(),
  send: vi.fn(),
  arm: vi.fn(),
  allowed: true,
  base: 'https://one.example.com',
  cookie: 'fs_session=one',
  lost: vi.fn(),
  feel: { done: vi.fn(), refused: vi.fn() },
}));
vi.mock('@/api/client', async (original) => ({
  ...(await original<typeof import('@/api/client')>()),
  call: fixture.call,
  send: fixture.send,
}));
vi.mock('@/api/access', () => ({
  useAccess: () => ({
    can: (action: string) => fixture.allowed && action === 'video.record',
    error: null,
  }),
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({
    base: fixture.base,
    headers: fixture.cookie ? { Cookie: fixture.cookie } : {},
    lost: fixture.lost,
  }),
}));
vi.mock('./liveRequest', () => ({ openLive: fixture.arm }));
vi.mock('@/lib/feel', () => ({ feel: fixture.feel }));

const ROW = {
  id: 'recording-1',
  vehicleId: 'unit-1',
  ident: 'camera-1',
  startedAt: '2026-10-01T12:00:00.000Z',
  endedAt: null,
  eventId: null,
  discarded: false,
  by: 'person-1',
};
const EVENT = { id: 'event-1' } as StoredEvent;
const RECORDINGS = '/v1/live/{vehicleId}/recordings';
const END = '/v1/live/{vehicleId}/recordings/{id}/{what}';
const screens: ReactTestRenderer[] = [];
let current: ReturnType<typeof useRecord>;

function Probe({ channel = 1 }: { channel?: number }) {
  current = useRecord('unit-1', channel);
  return null;
}
async function mount(channel = 1) {
  let screen!: ReactTestRenderer;
  await act(async () => {
    screen = create(<Probe channel={channel} />);
  });
  screens.push(screen);
  return screen;
}
const flush = () => act(async () => undefined);
const press = (action: () => Promise<unknown>) => act(async () => void (await action()));
const callsTo = (path: string) => fixture.call.mock.calls.filter((call) => call[2] === path);
const commandStops = () => fixture.send.mock.calls.filter((call) => call[3]?.body?.stop === true);

beforeEach(() => {
  vi.clearAllMocks();
  fixture.allowed = true;
  fixture.base = 'https://one.example.com';
  fixture.cookie = 'fs_session=one';
  fixture.call.mockImplementation(async (_base, _method, path, options) => {
    if (path === RECORDINGS) return { ...ROW };
    if (options?.params?.what === 'event') return EVENT;
    if (options?.params?.what === 'discard') return { removed: 1 };
    return { ...ROW, endedAt: '2026-10-01T12:02:00.000Z' };
  });
  fixture.send.mockResolvedValue(new Response(null, { status: 200 }));
  fixture.arm.mockResolvedValue(undefined);
});
afterEach(async () => {
  while (screens.length) {
    await act(async () => screens.pop()?.unmount());
  }
});

describe('typed recording ownership', () => {
  it('gates every recording action and read on video.record', async () => {
    fixture.allowed = false;
    await act(async () => void (await mount()));
    expect(current.granted).toBe(false);
    expect(current.recording).toBeNull();
    expect(current.phase).toBe('idle');
    expect(current.since).toBeNull();
    expect(await current.toggle()).toBeUndefined();
    expect(await current.event()).toBeNull();
    expect(await current.discard()).toBeNull();
    expect(fixture.call).not.toHaveBeenCalled();
    expect(fixture.send).not.toHaveBeenCalled();
    expect(fixture.arm).not.toHaveBeenCalled();
  });

  it('owns the typed row before awaiting channel setup and then records', async () => {
    await act(async () => void (await mount()));
    const created = Promise.withResolvers<typeof ROW>();
    const arm = Promise.withResolvers<void>();
    fixture.call.mockImplementationOnce(() => created.promise);
    fixture.arm.mockReturnValue(arm.promise);
    let starting!: Promise<void>;
    act(() => {
      starting = current.toggle();
    });
    await flush();
    expect(callsTo(RECORDINGS)).toHaveLength(1);
    expect(fixture.arm).not.toHaveBeenCalled();
    await act(async () => created.resolve(ROW));
    expect(fixture.arm).toHaveBeenCalledWith(
      fixture.base,
      'unit-1',
      { channel: 1, record: true },
      expect.any(AbortSignal),
      fixture.cookie,
    );
    expect(current.phase).toBe('starting');
    await act(async () => arm.resolve());
    await starting;
    expect(current.phase).toBe('recording');
    expect(current.recording).toEqual(ROW);
    expect(current.since).toBe(Date.parse(ROW.startedAt));
  });

  it('aborts a pending create and discards only its returned row, never arming the channel', async () => {
    const screen = await mount();
    const created = Promise.withResolvers<typeof ROW>();
    fixture.call.mockImplementationOnce((_base, _method, _path, options) => {
      expect(options?.cookie).toBe('fs_session=one');
      return created.promise;
    });
    let starting!: Promise<void>;
    act(() => {
      starting = current.toggle();
    });
    await flush();
    const signal = fixture.call.mock.calls[0]?.[3]?.signal;
    await act(async () => screen.update(<Probe channel={2} />));
    expect(signal?.aborted).toBe(true);
    expect(fixture.arm).not.toHaveBeenCalled();
    await act(async () => {
      created.resolve({ ...ROW });
      await starting;
    });
    expect(callsTo(RECORDINGS)).toHaveLength(1);
    expect(callsTo(END)).toEqual([
      expect.arrayContaining([
        'post',
        END,
        expect.objectContaining({
          params: { vehicleId: 'unit-1', id: 'recording-1', what: 'discard' },
          cookie: 'fs_session=one',
          independent: true,
        }),
      ]),
    ]);
    expect(commandStops()).toHaveLength(0);
  });

  it('compensates a late arm exactly once with the creator cookie and owned row', async () => {
    const screen = await mount();
    const arm = Promise.withResolvers<void>();
    fixture.arm.mockReturnValue(arm.promise);
    let starting!: Promise<void>;
    act(() => {
      starting = current.toggle();
    });
    await flush();
    const signal = fixture.arm.mock.calls[0]?.[3];
    await act(async () => screen.update(<Probe channel={2} />));
    expect(signal.aborted).toBe(true);
    await act(async () => {
      arm.resolve();
      await starting;
    });
    expect(fixture.arm).toHaveBeenCalledOnce();
    expect(commandStops()).toEqual([
      expect.arrayContaining([
        'post',
        '/v1/live/{vehicleId}/record',
        expect.objectContaining({ body: { channel: 1, stop: true }, cookie: 'fs_session=one' }),
      ]),
    ]);
    expect(callsTo(END)).toHaveLength(1);
    expect(callsTo(END)[0]?.[3]).toMatchObject({ params: { id: ROW.id, what: 'discard' } });
    expect(current.phase).toBe('idle');
  });

  it('withdraws an active owner when video.record permission is lost', async () => {
    const screen = await mount();
    await press(current.toggle);
    expect(current.phase).toBe('recording');
    fixture.allowed = false;
    await act(async () => screen.update(<Probe />));
    expect(current.granted).toBe(false);
    expect(await current.toggle()).toBeUndefined();
    expect(await current.event()).toBeNull();
    expect(await current.discard()).toBeNull();
    await vi.waitFor(() => expect(callsTo(END)).toHaveLength(1));
    expect(callsTo(END)[0]?.[3]).toMatchObject({
      params: { id: ROW.id, what: 'discard' },
      cookie: 'fs_session=one',
    });
  });

  it('allows a fresh typed owner after channel setup fails and compensates the old row', async () => {
    await mount();
    fixture.arm.mockRejectedValueOnce(new Error('The channel cannot record.'));
    await press(current.toggle);
    expect(current.phase).toBe('idle');
    expect(callsTo(END).map((call) => call[3]?.params?.what)).toEqual(['discard']);
    await press(current.toggle);
    expect(current.phase).toBe('recording');
    expect(callsTo(RECORDINGS)).toHaveLength(2);
    expect(fixture.arm).toHaveBeenCalledTimes(2);
  });

  it('retires keyed channel state while its late compensation settles', async () => {
    const screen = await mount();
    await press(current.toggle);
    const discarded = Promise.withResolvers<{ removed: number }>();
    fixture.call.mockImplementationOnce(() => discarded.promise);
    await act(async () => screen.update(<Probe channel={2} />));
    await flush();
    expect(callsTo(END).map((call) => call[3]?.params?.what)).toEqual(['discard']);
    await act(async () => screen.update(<Probe channel={1} />));
    expect(current.phase).toBe('idle');
    expect(current.recording).toBeNull();
    expect(current.since).toBeNull();
    await act(async () => discarded.resolve({ removed: 1 }));
    await act(async () => screen.update(<Probe channel={2} />));
    await act(async () => screen.update(<Probe channel={1} />));
    expect(current.phase).toBe('idle');
    expect(current.recording).toBeNull();
    fixture.call.mockImplementationOnce(async () => ({ ...ROW, id: 'recording-2' }));
    await press(current.toggle);
    expect(current.phase).toBe('recording');
    expect(current.recording?.id).toBe('recording-2');
    expect(callsTo(RECORDINGS)).toHaveLength(2);
    expect(fixture.arm).toHaveBeenCalledTimes(2);
    expect(callsTo(END).map((call) => call[3]?.params?.id)).toEqual(['recording-1']);
  });
  it('keeps late old-owner cleanup away from the replacement channel and session', async () => {
    const screen = await mount();
    await press(current.toggle);
    // Preserve the old hook and start a genuinely independent replacement owner.
    fixture.cookie = 'fs_session=new';
    await act(async () => screen.update(<Probe channel={2} />));
    await press(current.toggle);
    await act(async () => screen.unmount());
    screens.pop();
    await vi.waitFor(() => expect(callsTo(END)).toHaveLength(2));
    expect(callsTo(END).map((call) => call[3])).toEqual([
      expect.objectContaining({
        params: { vehicleId: 'unit-1', id: 'recording-1', what: 'discard' },
        cookie: 'fs_session=one',
      }),
      expect.objectContaining({
        params: { vehicleId: 'unit-1', id: 'recording-1', what: 'discard' },
        cookie: 'fs_session=new',
      }),
    ]);
    expect(fixture.arm).toHaveBeenCalledTimes(2);
    expect(fixture.arm.mock.calls.map((call) => call[2])).toEqual([
      { channel: 1, record: true },
      { channel: 2, record: true },
    ]);
  });

  it('retries only the server row stop after the device has accepted its stop', async () => {
    await act(async () => void (await mount()));
    await press(current.toggle);
    fixture.call.mockImplementationOnce(async () => {
      throw new Error('The row did not stop.');
    });
    await press(current.toggle);
    expect(current.phase).toBe('recording');
    expect(current.recording).toEqual(ROW);
    expect(current.since).toBe(Date.parse(ROW.startedAt));
    expect(current.error).toBe('The row did not stop.');
    expect(commandStops()).toHaveLength(1);
    expect(await current.event()).toBeNull();
    expect(await current.discard()).toBeNull();
    await press(current.toggle);
    expect(current.phase).toBe('stopped');
    expect(current.recording?.endedAt).not.toBeNull();
    expect(current.error).toBeNull();
    expect(commandStops()).toHaveLength(1);
    expect(callsTo(END).map((call) => call[3]?.params?.what)).toEqual(['stop', 'stop']);
  });

  it('never calls the row stop when the device stop fails', async () => {
    await act(async () => void (await mount()));
    await press(current.toggle);
    fixture.send.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'camera refused stop' }), { status: 502 }),
    );
    await press(current.toggle);
    expect(current.phase).toBe('recording');
    expect(current.error).toBe('Camera refused stop');
    expect(callsTo(END)).toHaveLength(0);
    await press(current.toggle);
    expect(commandStops()).toHaveLength(2);
    expect(callsTo(END).map((call) => call[3]?.params?.what)).toEqual(['stop']);
    expect(current.phase).toBe('stopped');
  });

  it('allows only a completed stop to become the returned event or confirmed discard target', async () => {
    await act(async () => void (await mount()));
    expect(await current.event()).toBeNull();
    await press(current.toggle);
    expect(await current.event()).toBeNull();
    expect(await current.discard()).toBeNull();
    await press(current.toggle);
    let made: unknown;
    await act(async () => {
      made = await current.event();
    });
    expect(fixture.call).toHaveBeenLastCalledWith(
      fixture.base,
      'post',
      END,
      expect.objectContaining({ params: { vehicleId: 'unit-1', id: ROW.id, what: 'event' } }),
    );
    expect(made).toEqual(EVENT);
    expect(callsTo(END).map((call) => call[3]?.params?.what)).toEqual(['stop', 'event']);
    expect(current.phase).toBe('idle');

    await press(current.toggle);
    await press(current.toggle);
    await press(current.discard);
    expect(await current.discard()).toBeNull();
    await act(async () => screens[0]?.unmount());
    screens.pop();
    expect(callsTo(END).map((call) => call[3]?.params?.what)).toEqual([
      'stop',
      'event',
      'stop',
      'discard',
    ]);
    expect(commandStops()).toHaveLength(2);
  });

  it('finishes an accepted device and row stop before detached discard', async () => {
    await mount();
    await press(current.toggle);
    const stopped = Promise.withResolvers<Recording>();
    fixture.call.mockImplementationOnce(() => stopped.promise);
    let stopping!: Promise<void>;
    await act(async () => {
      stopping = current.toggle();
      await vi.waitFor(() =>
        expect(callsTo(END).map((call) => call[3]?.params?.what)).toEqual(['stop']),
      );
    });
    await act(async () => screens[0]?.unmount());
    screens.pop();
    expect(commandStops()).toHaveLength(1);
    await act(async () => {
      stopped.resolve({ ...ROW, endedAt: '2026-10-01T12:02:00.000Z' });
      await stopping;
    });
    await vi.waitFor(() =>
      expect(callsTo(END).map((call) => call[3]?.params?.what)).toEqual(['stop', 'discard']),
    );
    expect(commandStops()).toHaveLength(1);
  });

  it.each([
    ['event', 'channel', 2, 'https://one.example.com', 'fs_session=one'],
    ['event', 'session', 2, 'https://one.example.com', 'fs_session=new'],
    ['event', 'install', 1, 'https://two.example.com', 'fs_session=one'],
    ['discard', 'channel', 2, 'https://one.example.com', 'fs_session=one'],
    ['discard', 'session', 2, 'https://one.example.com', 'fs_session=new'],
    ['discard', 'install', 1, 'https://two.example.com', 'fs_session=one'],
  ] as const)(
    'keeps a replacement through delayed %s after a %s change',
    async (action, _replacement, channel, base, cookie) => {
      const screen = await mount();
      await press(current.toggle);
      await press(current.toggle);
      const finalized = Promise.withResolvers<StoredEvent | { removed: number }>();
      fixture.call.mockImplementationOnce(() => finalized.promise);
      let finishing!: ReturnType<typeof current.event>;
      await act(async () => {
        finishing = current[action]();
        await vi.waitFor(() => expect(callsTo(END)).toHaveLength(2));
      });
      fixture.base = base;
      fixture.cookie = cookie;
      await act(async () => screen.update(<Probe channel={channel} />));
      fixture.call.mockImplementationOnce(async () => ({ ...ROW, id: 'recording-2' }));
      await press(current.toggle);
      expect(current.phase).toBe('recording');
      expect(current.recording?.id).toBe('recording-2');
      await act(async () => {
        finalized.resolve(action === 'event' ? EVENT : { removed: 1 });
        await finishing;
      });
      expect(current.phase).toBe('recording');
      expect(current.recording?.id).toBe('recording-2');
      expect(current.busy).toBe(false);
      await press(current.toggle);
      expect(current.phase).toBe('stopped');
      expect(callsTo(END).map((call) => call[3]?.params)).toEqual([
        { vehicleId: 'unit-1', id: 'recording-1', what: 'stop' },
        { vehicleId: 'unit-1', id: 'recording-1', what: action },
        { vehicleId: 'unit-1', id: 'recording-2', what: 'stop' },
      ]);
      expect(commandStops()).toHaveLength(2);
      expect(fixture.arm.mock.calls.map((call) => call[2])).toEqual([
        { channel: 1, record: true },
        { channel, record: true },
      ]);
      expect(fixture.arm.mock.calls[1]?.[4]).toBe(cookie);
    },
  );

  it('serializes double taps and never lets cancellation overtake finalization', async () => {
    await mount();
    await press(current.toggle);
    await act(async () => void (await Promise.all([current.toggle(), current.toggle()])));
    expect(commandStops()).toHaveLength(1);
    expect(current.phase).toBe('stopped');
    const kept = Promise.withResolvers<StoredEvent>();
    fixture.call.mockImplementationOnce(() => kept.promise);
    let keeping!: ReturnType<typeof current.event>;
    await act(async () => {
      keeping = current.event();
      await vi.waitFor(() =>
        expect(callsTo(END).map((call) => call[3]?.params?.what)).toEqual(['stop', 'event']),
      );
    });
    expect(await current.discard()).toBeNull();
    await act(async () => screens[0]?.unmount());
    screens.pop();
    await act(async () => {
      kept.resolve(EVENT);
      await keeping;
    });
    expect(callsTo(END).map((call) => call[3]?.params?.what)).toEqual(['stop', 'event']);
    expect(fixture.feel.done).toHaveBeenCalledTimes(3);
  });
});
