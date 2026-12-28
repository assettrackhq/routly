import { createElement, type ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Unit } from '@/api/schema';
import Live from '../../app/(app)/(fleet)/unit/[id]/live';

vi.hoisted(() => Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }));

const native = vi.hoisted(() => ({
  push: vi.fn(),
  setParams: vi.fn(),
  toggle: vi.fn(),
  event: vi.fn(),
  discard: vi.fn(),
  ask: vi.fn(),
  record: {
    since: null as number | null,
    phase: 'idle',
    recording: null,
    busy: false,
    granted: true,
    error: null as string | null,
  },
}));
vi.mock('expo-router', () => ({
  router: { push: native.push, setParams: native.setParams },
  useLocalSearchParams: () => ({ id: 'unit-1' }),
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
vi.mock('@/api/hooks', () => ({
  usePoll: () => ({ data: unit, error: null, loading: false }),
}));
vi.mock('@/media', () => ({
  LiveView: () => null,
  PULL_LANDS: 'The clip appears in the media list.',
  useRecord: () => ({
    ...native.record,
    toggle: native.toggle,
    event: native.event,
    discard: native.discard,
  }),
  usePullClip: () => ({ asked: false, busy: false, error: null, pull: vi.fn() }),
}));
vi.mock('@/navigation/back', () => ({ useBack: () => vi.fn() }));
vi.mock('react-native', () => ({ View: 'view' }));
vi.mock('@/theme', () => ({
  FIXED: { ground: '#000', ink: '#fff' },
  GUTTER: 16,
  RADIUS: { pill: 20 },
  SPACE: { sm: 8, md: 12, lg: 16 },
}));
vi.mock('@/ui', () => ({
  ask: native.ask,
  Busy: () => null,
  Button: (props: { children?: ReactNode }) =>
    createElement('button', { ...props, type: 'button' }, props.children),
  Glass: ({ children }: { children?: ReactNode }) => createElement('glass', null, children),
  Icon: () => null,
  Refusal: () => null,
  Row: ({ children }: { children?: ReactNode }) => createElement('row', null, children),
  Segments: () => null,
  Tap: ({ children }: { children?: ReactNode }) => createElement('tap', null, children),
  Txt: ({ children }: { children?: ReactNode }) => <text>{children}</text>,
}));

const unit = {
  id: 'unit-1',
  name: 'Van 1',
  channels: [{ name: 'Camera 1', on: true }],
  cameraLostChannels: [],
} as unknown as Unit;
const screens: ReactTestRenderer[] = [];
const button = (screen: ReactTestRenderer, label: string) =>
  screen.root.findAllByType('button').find((one) => one.props.label === label);
const present = (screen: ReactTestRenderer, label: string) =>
  expect(button(screen, label)).toBeDefined();

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(native.record, {
    since: null,
    phase: 'idle',
    recording: null,
    busy: false,
    granted: true,
    error: null,
  });
});
afterEach(async () => {
  while (screens.length) await act(async () => screens.pop()?.unmount());
});
async function mount() {
  let screen!: ReactTestRenderer;
  await act(async () => {
    screen = create(<Live />);
  });
  screens.push(screen);
  return screen;
}
async function press(screen: ReactTestRenderer, label: string) {
  const control = button(screen, label);
  if (!control) throw new Error(`Missing ${label}`);
  await act(async () => void control.props.onPress());
}

describe('live typed recording controls', () => {
  it('offers a granted recorder its only start action', async () => {
    const screen = await mount();
    present(screen, 'Record');
    expect(button(screen, 'Keep as event')).toBeUndefined();
    expect(button(screen, 'Discard recording')).toBeUndefined();
    await press(screen, 'Record');
    expect(native.toggle).toHaveBeenCalledOnce();
    expect(native.ask).not.toHaveBeenCalled();
  });

  it('offers viewers no recording control, including while a stale recording state is supplied', async () => {
    Object.assign(native.record, { granted: false, phase: 'stopped', since: 123 });
    const screen = await mount();
    for (const label of ['Record', 'Stop', 'Keep as event', 'Discard recording']) {
      expect(button(screen, label)).toBeUndefined();
    }
    expect(native.toggle).not.toHaveBeenCalled();
    expect(native.event).not.toHaveBeenCalled();
    expect(native.discard).not.toHaveBeenCalled();
  });

  it('opens the event returned by a completed recording, never a guessed ID', async () => {
    Object.assign(native.record, { phase: 'stopped', since: null });
    native.event.mockResolvedValue({ id: 'event-1', discarded: undefined });
    const screen = await mount();
    await press(screen, 'Keep as event');
    expect(native.event).toHaveBeenCalledOnce();
    expect(native.push).toHaveBeenCalledWith({
      pathname: '/event/[id]',
      params: { id: 'event-1' },
    });
    expect(native.discard).not.toHaveBeenCalled();
  });

  it('keeps a stopped recording until discard is confirmed', async () => {
    Object.assign(native.record, { phase: 'stopped', since: null });
    const screen = await mount();
    present(screen, 'Discard recording');
    await press(screen, 'Discard recording');
    expect(native.discard).not.toHaveBeenCalled();
    expect(native.ask).toHaveBeenCalledWith(
      'Discard this recording?',
      [{ label: 'Discard recording', destructive: true }],
      expect.any(Function),
      'The recording will be permanently deleted. This cannot be undone.',
    );
    const confirmed = native.ask.mock.calls[0]?.[2];
    await act(async () => confirmed?.(null));
    expect(native.discard).not.toHaveBeenCalled();
    await act(async () => confirmed?.(0));
    expect(native.discard).toHaveBeenCalledOnce();
    expect(native.event).not.toHaveBeenCalled();
  });

  it('surfaces the unfinished stop for retry rather than either final action', async () => {
    Object.assign(native.record, {
      phase: 'recording',
      since: 123,
      error: 'The row did not stop.',
    });
    const screen = await mount();
    present(screen, 'Stop');
    expect(button(screen, 'Keep as event')).toBeUndefined();
    expect(button(screen, 'Discard recording')).toBeUndefined();
    await press(screen, 'Stop');
    expect(native.toggle).toHaveBeenCalledOnce();
  });
});
