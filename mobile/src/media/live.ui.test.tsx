import { createElement, type ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIMITS } from '@/config/limits';
import { LiveView, openLive, type Stream } from './live';
import { stopLiveFor } from './liveStop';
import { LIVE_SESSION_ENDED } from './liveText';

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
const markup = (screen: ReactTestRenderer) => JSON.stringify(screen.toJSON());
const advance = (time: number) =>
  act(() => vi.advanceTimersByTimeAsync(time).then(() => undefined));
const stopCookies = () =>
  native.send.mock.calls.flatMap((call) => {
    const options = call[3];
    return options.body.stop === true ? [options.cookie] : [];
  });
const startCall = (body: unknown) =>
  [native.base, 'post', '/v1/live/{vehicleId}', expect.objectContaining({ body })] as const;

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

describe('native live status', () => {
  it('shows asking until the first frame and sends the cookie only in player headers', async () => {
    const screen = await mount();
    expect(markup(screen)).toContain('Asking the camera');
    expect(markup(screen)).not.toContain('Playing');
    expect(native.source?.headers).toEqual({ Cookie: 'routly.session=secret' });
    expect(native.source?.uri).toContain('/v1/live/unit-1/1/index.m3u8?q=sd');
    expect(native.source?.uri).not.toMatch(/secret|cookie|routly\.session/i);

    await act(async () => native.video?.onFirstFrameRender());
    expect(markup(screen)).toContain('Playing');
    expect(markup(screen)).toContain('"type":"video"');
    expect(markup(screen)).not.toContain('Asking the camera');
  });

  it('separates a stall from playing and recovers when playback resumes', async () => {
    const screen = await mount();
    await act(async () => native.video?.onFirstFrameRender());
    await act(async () => native.listeners.statusChange?.({ status: 'loading' } as never));
    expect(markup(screen)).toContain('Stalled');
    expect(markup(screen)).toContain('"type":"video"');
    expect(markup(screen)).not.toContain('Playing');
    await act(async () => native.listeners.playingChange?.({ isPlaying: true } as never));
    expect(markup(screen)).toContain('Playing');
  });

  it('shows a native player reason and retries after failure', async () => {
    const screen = await mount();
    await act(async () =>
      native.listeners.statusChange?.({
        status: 'error',
        error: { message: 'decoder refused the stream' },
      } as never),
    );
    expect(markup(screen)).toContain('decoder refused the stream');
    expect(markup(screen)).toContain('Try again');
    native.send.mockClear();
    await act(async () => {
      screen.root.findAll((one) => typeof one.props.onPress === 'function')[0]!.props.onPress();
    });
    expect(native.send).toHaveBeenCalledWith(...startCall({ channel: 1, sub: true }));
  });

  it('shows expiry and retry when a keepalive ends the started session', async () => {
    native.send
      .mockResolvedValueOnce(answer)
      .mockResolvedValueOnce(Response.json({ error: 'expired' }, { status: 401 }));
    const screen = await mount();
    await act(async () => native.video?.onFirstFrameRender());
    await advance(LIMITS.keepaliveMs);
    expect(markup(screen)).toContain(LIVE_SESSION_ENDED);
    expect(markup(screen)).toContain('Try again');
    expect(native.lost).toHaveBeenCalledOnce();
  });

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

  it('starts SD and HD and card playback with their existing live bodies', async () => {
    await mount();
    expect(native.send).toHaveBeenLastCalledWith(...startCall({ channel: 1, sub: true }));
    native.send.mockClear();
    const screen = screens.at(-1)!;
    const from = '2026-01-02T03:04:05.000Z';
    await update(screen, { ...stream, hd: true, from });
    expect(native.send).toHaveBeenCalledWith(...startCall({ channel: 1, sub: false, from }));
    expect(native.source?.uri).toContain('q=hd&from=');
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

  it.each([null, 'replacement'])('keeps a late start from stopping %s', async (replacement) => {
    const start = delayedResponse();
    const screen = await mount();
    if (replacement) {
      native.headers = { Cookie: 'fs_session=replacement' };
      await update(screen);
    }
    await unmount(screen);
    if (replacement) {
      const drained = stopLiveFor(native.base, replacement);
      await advance(LIMITS.stopGraceMs);
      await drained;
      expect(stopCookies()).toEqual(['fs_session=replacement']);
    }
    await act(async () => {
      start.resolve(answer);
      await Promise.resolve();
    });
    if (!replacement) expect(stopCookies()).toEqual([]);
    await advance(LIMITS.stopGraceMs);
    expect(stopCookies()).toEqual([
      replacement ? 'fs_session=replacement' : 'routly.session=secret',
    ]);
  });

  it.each(['signout', 'install', 'background', 'leave'] as const)(
    'stops after the existing grace period on %s',
    async (why) => {
      const screen = await mount();
      native.send.mockClear();
      if (why === 'signout') {
        native.phase = 'out';
        native.headers = {};
        await update(screen);
      } else if (why === 'install') {
        native.base = 'https://two.example.com';
        native.phase = 'out';
        await update(screen);
      } else if (why === 'background') {
        native.watching = false;
        await update(screen);
      } else {
        await unmount(screen);
      }
      expect(native.send).not.toHaveBeenCalled();
      if (why !== 'leave') expect(markup(screen)).toContain('Stopped');
      await advance(LIMITS.stopGraceMs);
      expect(native.send).toHaveBeenCalledWith(...stopRequest());
    },
  );
});

describe('bounded live starts', () => {
  // Retry attempts cancel the refused answer's body, so every attempt needs its own response.
  it.each([
    [
      'a gateway refusal',
      () => Response.json({ error: 'still dialling' }, { status: 502 }),
      502,
      'The gateway could not start the camera. Try again.',
    ] as const,
    [
      'an offline fault',
      () => Response.json({ error: 'not attached', fault: 'offline' }, { status: 409 }),
      409,
      'The camera is offline. Try again when it reconnects.',
    ] as const,
  ])('bounds retries and preserves %s', async (_name, answer, status, message) => {
    native.send.mockImplementation(async () => answer());
    const pending = expect(openLive(native.base, 'unit-1', { channel: 1 })).rejects.toMatchObject({
      status,
      message,
    });
    await advance(LIMITS.startAgainMs * LIMITS.startTries);
    await pending;
    expect(native.send).toHaveBeenCalledTimes(LIMITS.startTries);
  });

  it('cancels the retry pause immediately when the view leaves', async () => {
    native.send.mockResolvedValue(Response.json({ error: 'still dialling' }, { status: 502 }));
    const gone = new AbortController();
    const pending = expect(
      openLive(native.base, 'unit-1', { channel: 1 }, gone.signal),
    ).rejects.toMatchObject({ message: 'The view was closed.' });
    await vi.advanceTimersByTimeAsync(0);
    gone.abort();
    await pending;
    await vi.advanceTimersByTimeAsync(LIMITS.startAgainMs * LIMITS.startTries);
    expect(native.send).toHaveBeenCalledOnce();
  });
});
