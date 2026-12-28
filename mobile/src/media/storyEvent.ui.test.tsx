// Turning an existing server story into its event: the contract route, both accepted answers,
// refusal, permissions, disabled states and double taps.
import type { ComponentProps, ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import type { MediaItem, MediaRow } from '@/api/schema';
import { MEDIA_FILE, MEDIA_STORY } from './media.fixtures';
import { StoryEvent } from './storyEvent';

vi.hoisted(() => Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }));

const probe = vi.hoisted(() => ({
  call: vi.fn(),
  push: vi.fn(),
  done: vi.fn(),
  refused: vi.fn(),
  lost: vi.fn(),
  onMade: vi.fn(),
  base: 'https://fleet.test',
  phase: 'in' as string,
  rows: [] as Array<ComponentProps<typeof import('@/ui')['ListRow']>>,
  refusals: [] as ReactNode[],
}));

vi.mock('@/api/client', async (original) => ({
  ...(await original<typeof import('@/api/client')>()),
  call: probe.call,
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({
    base: probe.base,
    phase: probe.phase,
    lost: probe.lost,
  }),
}));
vi.mock('expo-router', () => ({
  useFocusEffect: () => {},
  router: { push: probe.push },
}));
vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
  useColorScheme: () => 'light',
  StyleSheet: { hairlineWidth: 1 },
}));
vi.mock('@/lib/feel', () => ({
  feel: { done: probe.done, refused: probe.refused, select: vi.fn(), tap: vi.fn() },
}));
vi.mock('@/ui', () => ({
  Group: ({ title, note, children }: { title?: string; note?: string; children?: ReactNode }) => (
    <section aria-label={title}>
      {children}
      {note}
    </section>
  ),
  ListRow: (props: ComponentProps<typeof import('@/ui')['ListRow']>) => {
    probe.rows.push(props);
    return (
      <button type="button" disabled={!props.onPress} onClick={props.onPress}>
        {props.title}
        {props.subtitle}
      </button>
    );
  },
  Refusal: ({ children }: { children?: ReactNode }) => {
    probe.refusals.push(children);
    return <aside>{children}</aside>;
  },
}));

const story = (parts: MediaRow[] = [MEDIA_FILE], over: Partial<MediaItem> = {}): MediaItem => ({
  ...MEDIA_STORY,
  eventId: null,
  eventType: null,
  parts,
  ...over,
});

const screens: ReactTestRenderer[] = [];

async function mount(item: MediaItem, canRecord = true) {
  let screen!: ReactTestRenderer;
  await act(async () => {
    screen = create(
      <StoryEvent id="media-1" item={item} canRecord={canRecord} onMade={probe.onMade} />,
    );
  });
  screens.push(screen);
  return screen;
}

const row = (title: string) => probe.rows.findLast((one) => one.title === title);

async function press(title = 'Create event') {
  const control = row(title);
  expect(control).toBeDefined();
  await act(async () => {
    control?.onPress?.();
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((ok) => {
    resolve = ok;
  });
  return { promise, resolve };
}

beforeEach(() => {
  vi.clearAllMocks();
  probe.rows.length = 0;
  probe.refusals.length = 0;
  probe.base = 'https://fleet.test';
  probe.phase = 'in';
});

afterEach(async () => {
  while (screens.length) {
    await act(async () => screens.pop()?.unmount());
  }
});

describe('story event control', () => {
  it('creates the event through the media contract route and opens the returned id', async () => {
    probe.call.mockResolvedValue({ eventId: 'event-9' });
    await mount(story());
    await press();
    await vi.waitFor(() => expect(probe.push).toHaveBeenCalledOnce());
    expect(probe.call).toHaveBeenCalledWith(probe.base, 'post', '/v1/media/{id}/event', {
      params: { id: 'media-1' },
    });
    expect(probe.call.mock.calls.some((call) => String(call[2]).startsWith('/v1/live'))).toBe(
      false,
    );
    expect(probe.push).toHaveBeenCalledWith({
      pathname: '/event/[id]',
      params: { id: 'event-9' },
    });
    expect(probe.onMade).toHaveBeenCalledOnce();
    expect(probe.done).toHaveBeenCalledOnce();
    expect(probe.refused).not.toHaveBeenCalled();
  });

  it('opens the event it already is when a stale screen receives the 200 answer', async () => {
    probe.call.mockResolvedValue({ eventId: 'event-existing' });
    await mount(story());
    await press();
    await vi.waitFor(() => expect(probe.push).toHaveBeenCalledOnce());
    expect(probe.call).toHaveBeenCalledWith(probe.base, 'post', '/v1/media/{id}/event', {
      params: { id: 'media-1' },
    });
    expect(probe.push).toHaveBeenCalledWith({
      pathname: '/event/[id]',
      params: { id: 'event-existing' },
    });
    expect(probe.onMade).toHaveBeenCalledOnce();
  });

  it('shows a direct 403 refusal without opening an event or refreshing the story', async () => {
    probe.call.mockRejectedValue(new ApiError(403, 'Your role does not allow video.record.'));
    const screen = await mount(story());
    await press();
    await vi.waitFor(() =>
      expect(probe.refusals.at(-1)).toBe('Your role does not allow video.record.'),
    );
    expect(probe.call).toHaveBeenCalledOnce();
    expect(probe.push).not.toHaveBeenCalled();
    expect(probe.onMade).not.toHaveBeenCalled();
    expect(probe.refused).toHaveBeenCalledOnce();
    expect(probe.done).not.toHaveBeenCalled();
    expect(JSON.stringify(screen.toJSON())).toContain('Your role does not allow video.record.');
  });

  it('offers nothing without video.record', async () => {
    const screen = await mount(story(), false);
    expect(screen.toJSON()).toBeNull();
    expect(probe.rows).toHaveLength(0);
    expect(probe.call).not.toHaveBeenCalled();
  });

  it('does not create a second event for a story that already has one', async () => {
    const already = story([{ ...MEDIA_FILE, eventId: 'event-1' }], { eventId: 'event-1' });
    const screen = await mount(already);
    expect(screen.toJSON()).toBeNull();
    expect(probe.rows).toHaveLength(0);
    expect(probe.call).not.toHaveBeenCalled();
  });

  it('disables creation while a file is pending or every file is gone', async () => {
    await mount(story([{ ...MEDIA_FILE, status: 'pending' }]));
    expect(row('Create event')?.onPress).toBeUndefined();
    expect(row('Create event')?.subtitle).toContain('Wait until every file');
    await mount(story([{ ...MEDIA_FILE, status: 'gone' }]));
    expect(row('Create event')?.onPress).toBeUndefined();
    expect(row('Create event')?.subtitle).toContain('no file left');
    await press();
    expect(probe.call).not.toHaveBeenCalled();
  });

  it('asks for a signed-in session instead of sending when the phone is signed out', async () => {
    probe.phase = 'out';
    await mount(story());
    await press();
    expect(probe.call).not.toHaveBeenCalled();
    expect(probe.refused).toHaveBeenCalledOnce();
    expect(probe.refusals.at(-1)).toContain('Sign in to create an event from this story.');
  });

  it('creates only one event when the control is pressed twice before the answer arrives', async () => {
    const answer = deferred<{ eventId: string }>();
    probe.call.mockReturnValue(answer.promise);
    await mount(story());
    const control = row('Create event');
    expect(control).toBeDefined();
    await act(async () => {
      control?.onPress?.();
      control?.onPress?.();
    });
    expect(probe.call).toHaveBeenCalledOnce();
    expect(row('Creating event…')).toBeDefined();
    await act(async () => {
      answer.resolve({ eventId: 'event-9' });
    });
    await vi.waitFor(() => expect(probe.push).toHaveBeenCalledOnce());
    expect(probe.push).toHaveBeenCalledWith({
      pathname: '/event/[id]',
      params: { id: 'event-9' },
    });
  });
});
