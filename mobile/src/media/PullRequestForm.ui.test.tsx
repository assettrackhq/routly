// Real pull-request form composition: limits, permissions, exact body and a double tap.
import type { ComponentProps, ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PullRequestScreen from '../../app/(app)/(videos)/pull';
import { PullRequestForm } from './PullRequestForm';

const probe = vi.hoisted(() => ({
  rows: [] as Array<ComponentProps<typeof import('@/ui')['ListRow']>>,
  fields: [] as Array<ComponentProps<typeof import('@/ui')['RowField']>>,
  segments: [] as Array<ComponentProps<typeof import('@/ui')['Segments']>>,
  buttons: [] as Array<ComponentProps<typeof import('@/ui')['Button']>>,
  refusals: [] as ReactNode[],
  missing: [] as ReactNode[],
  allowed: [] as string[],
  vehicles: [] as unknown[],
  longest: 120,
  zone: 'UTC',
  posts: [] as unknown[],
  replace: vi.fn(),
  done: vi.fn(),
  refused: vi.fn(),
  lost: vi.fn(),
  release: null as (() => void) | null,
  postAnswer: {} as unknown,
}));

type Children = { children?: ReactNode };

vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
  useColorScheme: () => 'light',
  StyleSheet: { hairlineWidth: 1 },
}));
vi.mock('expo-router', () => ({
  useFocusEffect: () => {},
  useLocalSearchParams: () => ({}),
  router: { push: probe.replace, replace: probe.replace, dismissTo: probe.replace },
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({
    base: 'https://fleet.test',
    phase: 'in',
    lost: probe.lost,
    readerTimezone: probe.zone,
    me: { limits: { pullLongestMinutes: probe.longest } },
  }),
}));
vi.mock('@/api/access', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/access')>();
  return {
    ...actual,
    useAccess: () => ({
      loading: false,
      error: null,
      answer: { role: 'viewer', actions: probe.allowed, allowed: probe.allowed },
      can: (action: string) => probe.allowed.includes(action),
      reload: vi.fn(),
    }),
  };
});
vi.mock('@/lib/feel', () => ({
  feel: { done: probe.done, refused: probe.refused, select: vi.fn(), tap: vi.fn() },
}));
vi.mock('@/ui', () => ({
  Page: ({ children }: Children) => <main>{children}</main>,
  Group: ({ title, note, children }: Children & { title?: string; note?: string }) => (
    <section>
      {title}
      {children}
      {note}
    </section>
  ),
  Empty: ({ children }: Children) => <div>{children}</div>,
  Busy: ({ label }: { label?: string }) => <span>{label}</span>,
  Missing: ({ children }: Children) => {
    probe.missing.push(children);
    return <div>{children}</div>;
  },
  Refusal: ({ children }: Children) => {
    probe.refusals.push(children);
    return <aside>{children}</aside>;
  },
  ListRow: (props: ComponentProps<typeof import('@/ui')['ListRow']>) => {
    probe.rows.push(props);
    return (
      <div>
        <span>{props.title}</span>
        <span>{props.subtitle}</span>
      </div>
    );
  },
  RowField: (props: ComponentProps<typeof import('@/ui')['RowField']>) => {
    probe.fields.push(props);
    return (
      <label>
        {props.label}
        <input value={props.value} onChange={(event) => props.onChangeText(event.target.value)} />
      </label>
    );
  },
  Segments: (props: ComponentProps<typeof import('@/ui')['Segments']>) => {
    probe.segments.push(props);
    return <div>{props.choices.map((choice) => choice.label).join(' ')}</div>;
  },
  Button: (props: ComponentProps<typeof import('@/ui')['Button']>) => {
    probe.buttons.push(props);
    return <button type="button">{props.label}</button>;
  },
}));

const fetched = vi.fn<typeof fetch>();
const row = (title: string) => probe.rows.findLast((one) => one.title === title);
const field = (label: string) => probe.fields.findLast((one) => one.label === label);
const segment = (label: string) => probe.segments.findLast((one) => one.label === label);

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}
async function until(check: () => boolean) {
  for (let turn = 0; turn < 50; turn += 1) {
    await settle();
    if (check()) return;
  }
  expect(check()).toBe(true);
}
async function mount(component = <PullRequestForm />) {
  let widget!: ReactTestRenderer;
  await act(async () => {
    widget = create(component);
  });
  await until(() => probe.rows.some((one) => one.title === 'Van One'));
  return widget;
}
async function edit(label: string, value: string) {
  await act(async () => {
    field(label)?.onChangeText?.(value);
  });
}
async function choose(title: string) {
  await act(async () => row(title)?.onPress?.());
}
async function pressRequest(times = 1) {
  const button = probe.buttons.findLast((one) => one.label === 'Request the pull');
  expect(button).toBeDefined();
  await act(async () => {
    for (let at = 0; at < times; at += 1) button?.onPress?.();
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  probe.rows.length = 0;
  probe.fields.length = 0;
  probe.segments.length = 0;
  probe.buttons.length = 0;
  probe.refusals.length = 0;
  probe.missing.length = 0;
  probe.allowed = ['sd.request'];
  probe.vehicles = [
    {
      id: 'unit-7',
      name: 'Van One',
      plate: 'B-ONE',
      cameraLostChannels: [],
      channels: [
        { name: 'Front', on: true },
        { name: 'Rear', on: true },
      ],
    },
  ];
  probe.longest = 120;
  probe.zone = 'Europe/Berlin';
  probe.posts.length = 0;
  probe.release = null;
  probe.postAnswer = { id: 'pull-1' };
  vi.clearAllMocks();
  vi.stubGlobal('fetch', fetched);
  fetched.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const method = (init?.method ?? 'GET').toUpperCase();
    if (method === 'GET' && url.pathname === '/v1/vehicles')
      return Response.json({ vehicles: probe.vehicles });
    if (method === 'POST' && url.pathname === '/v1/sd/requests') {
      probe.posts.push(JSON.parse(String(init?.body)));
      return new Promise<Response>((resolve) => {
        probe.release = () => resolve(Response.json(probe.postAnswer, { status: 201 }));
      });
    }
    throw new Error(`Unexpected test request: ${method} ${String(input)}`);
  });
});

describe('SD pull request form', () => {
  it('sends one exact body from a double tap and opens the queue', async () => {
    const widget = await mount();
    await choose('Van One');
    await choose('Front');
    await edit('From day', '2026-12-24');
    await edit('From time', '10:00');
    await edit('To day', '2026-12-24');
    await edit('To time', '10:05');
    await act(async () => segment('Mode')?.onChoose('now'));
    await act(async () => segment('Quality')?.onChoose('hd'));
    expect(field('Card note')).toBeUndefined();

    await pressRequest(2);
    await until(() => probe.posts.length === 1);
    expect(probe.posts).toHaveLength(1);
    expect(probe.posts[0]).toEqual({
      vehicleId: 'unit-7',
      channels: [1],
      from: '2026-12-24T09:00:00.000Z',
      to: '2026-12-24T09:05:00.000Z',
      mode: 'now',
      quality: 'hd',
    });
    await act(async () => {
      probe.release?.();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(probe.posts).toHaveLength(1);
    expect(probe.replace).toHaveBeenCalledWith({
      pathname: '/videos',
      params: { shelf: 'pulled' },
    });
    await act(async () => widget.unmount());
  });

  it('offers the card note and sends card only when card.write is also allowed', async () => {
    probe.allowed = ['sd.request', 'card.write'];
    const widget = await mount();
    await choose('Van One');
    await choose('Rear');
    await edit('From day', '2026-12-24');
    await edit('From time', '10:00');
    await edit('To day', '2026-12-24');
    await edit('To time', '10:05');
    await edit('Card note', '  Check the tail lift  ');
    await pressRequest();
    await until(() => probe.posts.length === 1);
    expect(probe.posts[0]).toEqual(
      expect.objectContaining({
        channels: [2],
        card: { at: '2026-12-24T09:00:00.000Z', note: 'Check the tail lift' },
      }),
    );
    await act(async () => {
      probe.release?.();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => widget.unmount());
  });

  it('checks the period against the signed-in pullLongestMinutes across a clock change', async () => {
    probe.longest = 60;
    const widget = await mount();
    await choose('Van One');
    await choose('Front');
    await edit('From day', '2026-10-25');
    await edit('From time', '02:55');
    await edit('To day', '2026-10-25');
    await edit('To time', '03:05');
    await pressRequest();
    await settle();
    expect(probe.posts).toHaveLength(0);
    expect(probe.refusals).toContain('At most 60 minutes in one pull.');
    await act(async () => widget.unmount());
  });

  it('denies a direct route without sd.request before showing the form', async () => {
    probe.allowed = [];
    let widget!: ReactTestRenderer;
    await act(async () => {
      widget = create(<PullRequestScreen />);
    });
    await settle();
    expect(JSON.stringify(probe.missing)).toContain('needs sd.request');
    expect(probe.buttons).toHaveLength(0);
    await act(async () => widget.unmount());
  });
});
