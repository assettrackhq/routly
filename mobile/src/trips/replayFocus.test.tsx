// A replay belongs to the screen showing it: another screen pushed on top or a phone put away
// stops the clock where it was left, and coming back stays paused at that moment.
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrackPoint } from '@/api/schema';
import { frameHoldMs, windowOfDay } from './replay';
import { type Replay, useReplay } from './useReplay';

type FocusEffect = () => undefined | (() => void);

const focus = vi.hoisted(() => ({ callback: null as FocusEffect | null }));
const app = vi.hoisted(() => ({
  current: 'active',
  listeners: new Set<(next: string) => void>(),
}));

vi.mock('expo-router', () => ({
  useFocusEffect: (callback: FocusEffect) => {
    focus.callback = callback;
  },
}));
vi.mock('react-native', () => ({
  AppState: {
    get currentState() {
      return app.current;
    },
    addEventListener: (_type: string, listener: (next: string) => void) => {
      app.listeners.add(listener);
      return { remove: () => app.listeners.delete(listener) };
    },
  },
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({ base: 'https://example.invalid', lost: vi.fn() }),
}));

const point = (at: string, latitude: number, longitude: number, speed: number): TrackPoint => ({
  at,
  position: { latitude, longitude, speed },
});
const P1 = point('2026-03-29T10:00:00.000Z', 52.5, 13.4, 37);
const P2 = point('2026-03-29T10:00:30.000Z', 52.51, 13.41, 44);
const P3 = point('2026-03-29T10:01:00.000Z', 52.52, 13.42, 51);
const POINTS = [P1, P2, P3];
const WINDOW = windowOfDay('2026-03-29', 'Europe/Berlin');

let latest: Replay | null = null;

function Harness() {
  latest = useReplay(POINTS, WINDOW);
  return null;
}

const advance = async (ms: number): Promise<void> => {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-03-29T12:00:00.000Z'));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  app.current = 'active';
  app.listeners.clear();
  focus.callback = null;
  latest = null;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('replay pauses when its screen is not being looked at', () => {
  it('stops on blur, stays put while hidden, and returns paused at the same time', async () => {
    let screen!: ReactTestRenderer;
    await act(async () => {
      screen = create(<Harness />);
    });
    // The navigator's focus effect has run and its cleanup is what blur calls.
    let blur: (() => void) | undefined;
    await act(async () => {
      blur = focus.callback?.() ?? undefined;
    });
    expect(latest?.clock).toMatchObject({ at: Date.parse(P1.at), playing: false });
    await act(async () => latest?.toggle());
    expect(latest?.clock.playing).toBe(true);
    await advance(frameHoldMs(1));
    expect(latest?.clock).toMatchObject({ at: Date.parse(P2.at), playing: true });

    await act(async () => blur?.());
    expect(latest?.clock).toMatchObject({ at: Date.parse(P2.at), playing: false });
    await advance(frameHoldMs(1) * 10);
    expect(latest?.clock).toMatchObject({ at: Date.parse(P2.at), playing: false });

    await act(async () => {
      blur = focus.callback?.() ?? undefined;
    });
    expect(latest?.clock).toMatchObject({ at: Date.parse(P2.at), playing: false });
    await advance(frameHoldMs(1) * 10);
    expect(latest?.clock).toMatchObject({ at: Date.parse(P2.at), playing: false });

    // Play after returning continues from the preserved point, not from a hidden later one.
    await act(async () => latest?.toggle());
    await advance(frameHoldMs(1));
    expect(latest?.clock).toMatchObject({ at: Date.parse(P3.at), playing: true });
    await act(async () => screen.unmount());
  });

  it('stops when the phone goes to the background and stays paused when it is awake again', async () => {
    let screen!: ReactTestRenderer;
    await act(async () => {
      screen = create(<Harness />);
    });
    await act(async () => latest?.toggle());
    await advance(frameHoldMs(1));
    expect(latest?.clock).toMatchObject({ at: Date.parse(P2.at), playing: true });

    app.current = 'background';
    await act(async () => {
      for (const listener of app.listeners) listener('background');
    });
    expect(latest?.clock).toMatchObject({ at: Date.parse(P2.at), playing: false });
    await advance(frameHoldMs(1) * 10);
    expect(latest?.clock).toMatchObject({ at: Date.parse(P2.at), playing: false });

    app.current = 'active';
    await act(async () => {
      for (const listener of app.listeners) listener('active');
    });
    await advance(frameHoldMs(1) * 10);
    expect(latest?.clock).toMatchObject({ at: Date.parse(P2.at), playing: false });
    await act(async () => screen.unmount());
  });
});
