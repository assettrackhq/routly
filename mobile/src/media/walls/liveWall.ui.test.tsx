import { createElement, type ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PERSON } from '@/api/account.fixture';
import { fixtureUnit } from '@/api/unit.fixture';
import { LIMITS } from '@/config/limits';
import { LiveWall } from './LiveWall';

const one = {
  ...fixtureUnit(1),
  id: 'unit-1',
  name: 'Van One',
  channels: [
    { name: 'Road', on: true },
    { name: 'Cabin', on: true },
  ],
};
const two = {
  ...fixtureUnit(2),
  id: 'unit-2',
  name: 'Van Two',
  channels: [{ name: 'Side', on: true }],
};
const wall = {
  id: 'wall-1',
  name: 'Yard watch',
  updatedAt: '2026-12-25T06:00:00.000Z',
  tiles: [
    { id: 'one', vehicleId: 'unit-1', channel: 1, span: 2 as const },
    { id: 'two', vehicleId: 'unit-1', channel: 2, span: 1 as const },
    { id: 'three', vehicleId: 'unit-2', channel: 1, span: 1 as const },
    { id: 'missing', vehicleId: 'deleted-unit', channel: 1, span: 1 as const },
  ],
};
let layouts = [wall];
const native = vi.hoisted(() => ({
  base: 'https://one.example.com',
  phase: 'in',
  watching: true,
  headers: { Cookie: 'fs_session=secret' } as Record<string, string>,
  receive: vi.fn(),
  send: vi.fn(),
  lost: vi.fn(),
  opened: [] as unknown[],
  live: new Set<string>(),
}));
vi.mock('expo-router', () => ({ router: { back: vi.fn() } }));
vi.mock('expo', () => ({ useEventListener: vi.fn() }));
vi.mock('expo-video', () => ({
  useVideoPlayer: (_source: unknown, setup: (player: { play: () => void }) => void) => {
    const player = { muted: true, play: vi.fn() };
    setup(player);
    return player;
  },
  VideoView: () => createElement('video'),
}));
vi.mock('@/api/hooks', () => ({
  useWatching: () => native.watching,
  usePoll: (path: string) => ({
    data: path === '/v1/live/layouts' ? { layouts } : { vehicles: [one, two] },
    loading: false,
    error: null,
    reload: vi.fn(),
  }),
  useSend: () => ({ busy: false, error: null, send: vi.fn() }),
}));
vi.mock('@/api/client', async (original) => ({
  ...(await original<typeof import('@/api/client')>()),
  send: native.send,
  receive: native.receive,
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({
    base: native.base,
    phase: native.phase,
    headers: native.headers,
    lost: native.lost,
    me: { ...PERSON, limits: { ...PERSON.limits, liveTilesMost: 2 } },
  }),
}));
vi.mock('@/flows/go', () => ({
  go: (href: unknown) => () => native.opened.push(href),
}));
vi.mock('@/lib/feel', () => ({ feel: { done: vi.fn(), refused: vi.fn() } }));
vi.mock('@/theme', () => ({
  FIXED: { ink: '#fff', inkDim: '#aaa', ground: '#000', still: '#222' },
  GUTTER: 16,
  SPACE: { xs: 4, sm: 8, md: 12, lg: 16 },
}));
vi.mock('react-native', () => ({
  ActivityIndicator: 'spinner',
  ScrollView: 'scroll',
  useWindowDimensions: () => ({ width: 390 }),
  View: 'view',
}));
vi.mock('@/ui', () => ({
  ask: vi.fn(),
  Busy: () => null,
  Button: ({ label, onPress }: { label: string; onPress: () => void }) =>
    createElement('button', { type: 'button', label, onPress }, label),
  Empty: ({ children }: { children: ReactNode }) => createElement('empty', null, children),
  Group: ({ children }: { children: ReactNode }) => createElement('group', null, children),
  Icon: () => null,
  Refusal: ({ children }: { children: ReactNode }) => createElement('text', null, children),
  Row: ({ children }: { children: ReactNode }) => createElement('view', null, children),
  Tap: ({
    children,
    label,
    onPress,
  }: {
    children: ReactNode;
    label: string;
    onPress: () => void;
  }) => createElement('tap', { label, onPress }, children),
  Txt: ({ children }: { children: ReactNode }) => createElement('text', null, children),
}));

const screens: ReactTestRenderer[] = [];
const answer = () => Response.json({}, { status: 200 });
const opens = () =>
  native.receive.mock.calls.map((call) => ({
    base: call[0] as string,
    unit: (call[3] as { params: { vehicleId: string } }).params.vehicleId,
    channel: (call[3] as { body: { channel: number } }).body.channel,
  }));
const stops = () =>
  native.send.mock.calls.map((call) => ({
    base: call[0] as string,
    unit: (call[3] as { params: { vehicleId: string } }).params.vehicleId,
    channel: (call[3] as { body: { channel: number } }).body.channel,
  }));
const key = (base: string, options: { params: { vehicleId: string }; body: { channel: number } }) =>
  `${base}:${options.params.vehicleId}:${options.body.channel}`;
const advanceStop = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(LIMITS.stopGraceMs);
  });
async function mount() {
  let screen!: ReactTestRenderer;
  await act(async () => {
    screen = create(<LiveWall id="wall-1" />);
  });
  screens.push(screen);
  return screen;
}
async function unmount(screen: ReactTestRenderer) {
  screens.splice(screens.indexOf(screen), 1);
  await act(async () => screen.unmount());
}
const press = async (screen: ReactTestRenderer, label: string) => {
  const button = screen.root.findAllByType('button').find((one) => one.props.label === label);
  expect(button, label).toBeDefined();
  await act(async () => button?.props.onPress());
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  native.base = 'https://one.example.com';
  native.phase = 'in';
  native.watching = true;
  native.headers = { Cookie: 'fs_session=secret' };
  native.opened = [];
  layouts = [wall];
  native.live.clear();
  native.send.mockImplementation(async (base, _method, _path, options) => {
    native.live.delete(key(base, options));
    return answer();
  });
  native.receive.mockImplementation(async (base, _method, _path, options, consume) => {
    await consume(answer());
    native.live.add(key(base, options));
  });
});
afterEach(async () => {
  while (screens.length) await unmount(screens[0]!);
  await act(async () => {
    await vi.runOnlyPendingTimersAsync();
  });
  vi.useRealTimers();
  expect(native.live.size).toBe(0);
});

describe('live wall stream ownership', () => {
  it('admits the lower cap, leaves a deleted unit empty, and starts another by pausing the oldest', async () => {
    const screen = await mount();
    expect(opens()).toEqual([
      { base: native.base, unit: 'unit-1', channel: 1 },
      { base: native.base, unit: 'unit-1', channel: 2 },
    ]);
    const text = JSON.stringify(screen.toJSON());
    expect(text).toContain('Paused at the live tile limit');
    expect(text).toContain('deleted; no stream was opened');
    expect(
      screen.root
        .findAll((one) => String(one.type) === 'tap')
        .some((tap) => tap.props.label.includes('Open Van One, channel 1, Road alone')),
    ).toBe(true);
    const tile = screen.root
      .findAll((one) => String(one.type) === 'tap')
      .find((tap) => tap.props.label === 'Open Van One, channel 1, Road alone');
    await act(async () => tile?.props.onPress());
    expect(native.opened).toEqual([
      { pathname: '/unit/[id]/live', params: { id: 'unit-1', channel: '1' } },
    ]);
    await press(screen, 'Start Van Two, channel 1, Side');
    expect(opens()).toHaveLength(3);
    await advanceStop();
    expect(stops()).toEqual([{ base: native.base, unit: 'unit-1', channel: 1 }]);
    await press(screen, 'Stop all');
    await advanceStop();
    expect(native.live.size).toBe(0);
    expect(stops()).toHaveLength(3);
  });

  it('does not restart healthy tiles or undo stop-all when poll ids change', async () => {
    const screen = await mount();
    layouts = [{ ...wall, tiles: wall.tiles.map((tile, at) => ({ ...tile, id: `poll-a-${at}` })) }];
    await act(async () => screen.update(<LiveWall id="wall-1" />));
    expect(opens()).toHaveLength(2);
    expect(native.live.size).toBe(2);
    await press(screen, 'Stop all');
    await advanceStop();
    expect(native.live.size).toBe(0);
    layouts = [{ ...wall, tiles: wall.tiles.map((tile, at) => ({ ...tile, id: `poll-b-${at}` })) }];
    await act(async () => screen.update(<LiveWall id="wall-1" />));
    expect(opens()).toHaveLength(2);
    expect(native.live.size).toBe(0);
  });

  it('keeps the other cameras playing when one camera is busy', async () => {
    native.receive.mockImplementation(async (base, _method, _path, options, consume) => {
      const response =
        options.body.channel === 1
          ? Response.json({ error: 'camera busy' }, { status: 429 })
          : answer();
      await consume(response);
      if (response.ok) native.live.add(key(base, options));
    });
    const screen = await mount();
    expect(opens()).toHaveLength(2);
    expect(native.live.size).toBe(1);
    expect(JSON.stringify(screen.toJSON())).toContain('The camera is busy with another request');
    expect(screen.root.findAllByType('video')).toHaveLength(1);
    expect(stops()).toEqual([]);
  });

  it.each(['leave', 'background', 'signout', 'install'])(
    'drains every admitted stream after %s',
    async (scenario) => {
      const screen = await mount();
      const original = native.base;
      if (scenario === 'leave') await unmount(screen);
      else {
        if (scenario === 'background') native.watching = false;
        if (scenario === 'signout') {
          native.phase = 'out';
          native.headers = {};
        }
        if (scenario === 'install') native.base = 'https://two.example.com';
        await act(async () => screen.update(<LiveWall id="wall-1" />));
      }
      await advanceStop();
      expect(stops().filter((stop) => stop.base === original)).toHaveLength(2);
      expect([...native.live].filter((held) => held.startsWith(`${original}:`))).toEqual([]);
      expect(stops().filter((stop) => stop.base === original)).toEqual(
        expect.arrayContaining([
          { base: original, unit: 'unit-1', channel: 1 },
          { base: original, unit: 'unit-1', channel: 2 },
        ]),
      );
    },
  );
});
