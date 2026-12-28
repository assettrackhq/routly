import { createElement, type ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIMITS } from '@/config/limits';
import { LiveView, type Stream } from './live';
import { stopLiveFor } from './liveStop';

const native = vi.hoisted(() => ({
  send: vi.fn(),
  receive: vi.fn(),
  lost: vi.fn(),
  base: 'https://one.example.com',
  phase: 'in',
  watching: true,
  headers: { Cookie: 'routly.session=secret' } as Record<string, string>,
  source: undefined as { uri: string; headers: Record<string, string> } | undefined,
  video: undefined as { onFirstFrameRender: () => void } | undefined,
  listeners: {} as Record<string, (payload: never) => void>,
  player: { muted: false, play: vi.fn() },
}));

vi.mock('@/api/client', async (original) => ({
  ...(await original<typeof import('@/api/client')>()),
  send: native.send,
  receive: native.receive,
}));
vi.mock('@/api/hooks', () => ({ useWatching: () => native.watching }));
vi.mock('@/api/session', () => ({
  useSession: () => ({
    base: native.base,
    lost: native.lost,
    phase: native.phase,
    headers: native.headers,
  }),
}));
vi.mock('expo', () => ({
  useEventListener: (_player: unknown, name: string, listen: (payload: never) => void) => {
    native.listeners[name] = listen;
  },
}));
vi.mock('expo-video', () => ({
  useVideoPlayer: (
    source: NonNullable<typeof native.source>,
    setup: (player: typeof native.player) => void,
  ) => {
    native.source = source;
    setup(native.player);
    return native.player;
  },
  VideoView: (props: { onFirstFrameRender: () => void }) => {
    native.video = props;
    return createElement('video');
  },
}));
vi.mock('react-native', () => ({ ActivityIndicator: 'spinner', View: 'view' }));
vi.mock('@/theme', () => ({
  FIXED: { ink: '#fff', inkDim: '#aaa', ground: '#000', still: '#222' },
  SPACE: { xs: 4, sm: 8, md: 12 },
}));
vi.mock('@/ui', () => ({
  Icon: () => null,
  Tap: ({ children, onPress }: { children?: ReactNode; onPress: () => void }) =>
    createElement('tap', { onPress }, children),
  Txt: 'text',
}));

const answer = { ok: true, status: 200 } as Response;
const stream: Stream = { vehicleId: 'unit-1', channel: 1 };
const screens: ReactTestRenderer[] = [];
const advance = (time: number) =>
  act(() => vi.advanceTimersByTimeAsync(time).then(() => undefined));
const stopCookies = () =>
  native.send.mock.calls.flatMap((call) => {
    const options = call[3];
    return options.body.stop === true ? [options.cookie] : [];
  });

const stopRequest = (cookie = 'routly.session=secret') =>
  [
    'https://one.example.com',
    'post',
    '/v1/live/{vehicleId}',
    expect.objectContaining({ body: { channel: 1, stop: true }, cookie, independent: true }),
  ] as const;
const delayedResponse = () => {
  const answer = Promise.withResolvers<Response>();
  native.send.mockImplementationOnce(() => answer.promise);
  return answer;
};

async function mount(value: Stream = stream) {
  let screen!: ReactTestRenderer;
  await act(async () => {
    screen = create(<LiveView stream={value} />);
  });
  screens.push(screen);
  return screen;
}

async function update(screen: ReactTestRenderer, value: Stream = stream) {
  await act(async () => void screen.update(<LiveView stream={value} />));
}
const useCookie = async (screen: ReactTestRenderer, cookie: string | null) => {
  native.phase = cookie === null ? 'out' : 'in';
  native.headers = cookie === null ? {} : { Cookie: cookie };
  await update(screen);
};
const unmount = async (screen: ReactTestRenderer) => {
  screens.splice(screens.indexOf(screen), 1);
  await act(async () => screen.unmount());
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  native.base = 'https://one.example.com';
  native.phase = 'in';
  native.watching = true;
  native.headers = { Cookie: 'routly.session=secret' };
  native.source = undefined;
  native.video = undefined;
  native.listeners = {};
  native.send.mockResolvedValue(answer);
  native.receive.mockImplementation(async (base, method, path, options, consume) => {
    await consume(await native.send(base, method, path, options));
  });
});

afterEach(async () => {
  while (screens.length) {
    const screen = screens.pop();
    await act(async () => screen?.unmount());
  }
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('native live ownership', () => {
  it('does not stop a channel reclaimed before an older start answers', async () => {
    const start = delayedResponse();
    const screen = await mount();
    await update(screen, { ...stream, hd: true });
    await act(async () => {
      start.resolve(answer);
      await Promise.resolve();
    });
    expect(stopCookies()).toEqual([]);
  });

  it('reclaims a delayed stop under the replacement session cookie', async () => {
    native.headers = { Cookie: 'fs_session=old' };
    const screen = await mount();
    native.headers = { Cookie: 'fs_session=replacement' };
    await update(screen);
    await useCookie(screen, null);
    const drained = stopLiveFor(native.base, 'replacement');
    await advance(LIMITS.stopGraceMs);
    await drained;
    expect(native.send).toHaveBeenCalledWith(...stopRequest('fs_session=replacement'));
  });

  it.each([
    ['a replacement cookie', 'old', 'replacement'],
    ['a detached generation with the same cookie', 'shared', 'shared'],
  ])('drains stopped generations for %s', async (_name, old, current) => {
    native.headers = { Cookie: `fs_session=${old}` };
    const screen = await mount();
    const oldStop = delayedResponse();
    await useCookie(screen, null);
    await advance(LIMITS.stopGraceMs);
    await useCookie(screen, `fs_session=${current}`);
    await useCookie(screen, null);
    const newStop = delayedResponse();
    let settled = false;
    const drained = stopLiveFor(native.base, current).then(() => {
      settled = true;
    });
    await advance(LIMITS.stopGraceMs);
    expect(settled).toBe(false);
    expect(stopCookies()).toEqual([`fs_session=${old}`, `fs_session=${current}`]);
    if (old !== current) {
      newStop.resolve(answer);
      await drained;
      expect(settled).toBe(true);
    }
    oldStop.resolve(answer);
    await act(async () => {});
    expect(settled).toBe(old !== current);
    if (old === current) {
      newStop.resolve(answer);
      await drained;
    }
    expect(settled).toBe(true);
  });

  it.each([
    ['busy', 429, 'The camera is busy with another request', 1],
    ['offline', 409, 'The camera is offline', 3],
  ])(
    'keeps %s as this tile’s own terminal state after bounded asking',
    async (_name, status, text, tries) => {
      native.receive.mockImplementation(async (_base, _method, _path, _options, consume) => {
        await consume(
          Response.json(
            { error: text, ...(status === 409 ? { fault: 'offline' } : {}) },
            { status },
          ),
        );
      });
      const screen = await mount();
      await advance(LIMITS.startAgainMs * (tries - 1));
      expect(native.receive).toHaveBeenCalledTimes(tries);
      await advance(LIMITS.keepaliveMs * 2);
      expect(native.receive).toHaveBeenCalledTimes(tries);
      expect(JSON.stringify(screen.toJSON())).toContain(text);
      expect(stopCookies()).toEqual([]);
    },
  );

  it('ignores a stale release after sign-out and a grace-period reclaim', async () => {
    native.headers = { Cookie: 'fs_session=old' };
    const old = await mount();
    const drained = stopLiveFor(native.base, 'old');
    native.headers = { Cookie: 'fs_session=replacement' };
    await mount();
    await drained;
    await unmount(old);
    await advance(LIMITS.stopGraceMs);
    expect(stopCookies()).toEqual([]);
  });
});
