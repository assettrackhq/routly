// The alarms screen against the real account write hook and the generated contract's whole set.
// Every choice is changed in turn, a conflict reloads before the write, and a failed write keeps
// the form standing with its reason.
import type { ComponentProps, ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Me, Notifying } from '@/api/schema';
import NotificationsScreen from './Notifications';
import { isZone } from './notifying';

vi.hoisted(() => Object.assign(globalThis, { __DEV__: false, IS_REACT_ACT_ENVIRONMENT: true }));
type Children = { children?: ReactNode };
type ListRowProps = ComponentProps<typeof import('@/ui')['ListRow']>;
type RowFieldProps = ComponentProps<typeof import('@/ui')['RowField']>;
type ButtonProps = ComponentProps<typeof import('@/ui')['Button']>;

interface Ask {
  title: string;
  picks: { label: string }[];
  then: (at: number | null) => void;
  answered: boolean;
}

const probe = vi.hoisted(() => ({
  me: null as Me | null,
  server: null as Me | null,
  base: 'https://fleet.test',
  call: vi.fn(),
  amend: vi.fn(),
  done: vi.fn(),
  refused: vi.fn(),
  puts: [] as Notifying[],
  putError: null as string | null,
  getError: null as string | null,
  rows: [] as ListRowProps[],
  fields: [] as RowFieldProps[],
  buttons: [] as ButtonProps[],
  switches: new Map<string, ComponentProps<typeof import('react-native')['Switch']>>(),
  asks: [] as Ask[],
  settings: {
    data: { eventTypes: ['overspeed', 'fatigue', 'phone_use', 'door', 'ignition_on'] },
    error: null as string | null,
  },
  groups: {
    data: {
      groups: [
        { id: 'fixture-ug-vans', name: 'Vans', unitIds: ['fixture-1'], createdAt: '' },
        { id: 'fixture-ug-trucks', name: 'Trucks', unitIds: ['fixture-2'], createdAt: '' },
      ],
    },
    error: null as string | null,
  },
  vehicles: {
    data: {
      vehicles: [
        { id: 'fixture-1', name: 'Evidence vehicle 1' },
        { id: 'fixture-2', name: 'Evidence vehicle 2' },
      ],
    },
    error: null as string | null,
  },
}));

const PERSON: Me = {
  id: 'fixture-user',
  email: 'reader@fixture.invalid',
  name: 'Fixture Reader',
  firstName: 'Fixture',
  lastName: 'Reader',
  role: 'viewer',
  twoFactor: false,
  appearance: null,
  measurement: { distance: 'km', speed: 'kmh', volume: 'l', temperature: 'c' },
  notifying: null,
  readerTimezone: 'UTC',
  organizationTimezone: null,
  timezone: null,
  limits: {
    shareDefaultDays: 7,
    shareMostDays: 90,
    pullLongestMinutes: 120,
    recordingLongestMinutes: 60,
    cardWatchMinutes: 60,
    liveTilesMost: 1,
    unitSpanDays: 31,
    mediaPageMost: 100,
    mailsLinks: false,
  },
};

const STORED: Notifying = {
  desktop: true,
  atLeast: 3,
  types: ['overspeed'],
  groups: ['fixture-ug-vans'],
  quiet: { from: '22:00', to: '07:00', zone: 'Europe/Berlin', letCritical: true },
  mutes: [{ unitId: 'fixture-2', type: 'door', until: null }],
};

vi.mock('@/api/session', () => ({
  useSession: () => ({ me: probe.me, base: probe.base, amend: probe.amend }),
}));
vi.mock('@/api/hooks', () => ({
  useLoad: (path: string) =>
    path === '/v1/settings'
      ? probe.settings
      : path === '/v1/unit-groups'
        ? probe.groups
        : probe.vehicles,
}));
vi.mock('@/api/client', async (original) => {
  const actual = await original<typeof import('@/api/client')>();
  return { ...actual, call: (...args: unknown[]) => probe.call(...args) };
});
vi.mock('@/lib/feel', () => ({
  feel: { done: probe.done, refused: probe.refused, select: vi.fn(), tap: vi.fn() },
}));
vi.mock('@/lib/format', () => ({ dateTime: (iso: string) => `dt ${iso}` }));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  Switch: (
    props: ComponentProps<typeof import('react-native')['Switch']> & {
      accessibilityLabel?: string;
    },
  ) => {
    if (props.accessibilityLabel) probe.switches.set(props.accessibilityLabel, props);
    const shown = `${props.accessibilityLabel}:${String(props.value)}`;
    return <span>{shown}</span>;
  },
}));
vi.mock('@/ui', () => ({
  ask: (title: string, picks: { label: string }[], then: (at: number | null) => void) => {
    probe.asks.push({ title, picks, then, answered: false });
  },
  Page: ({ children }: Children) => <main>{children}</main>,
  Group: ({ title, note, children }: Children & { title?: string; note?: string }) => (
    <section>
      {title}
      {children}
      {note}
    </section>
  ),
  Inset: ({ children }: Children) => <div>{children}</div>,
  ListRow: (props: ListRowProps) => {
    probe.rows.push(props);
    return (
      <div>
        <span>{props.title}</span>
        <span>{props.subtitle}</span>
        <span>{props.value}</span>
        {props.icon ? <span>{props.icon}</span> : null}
        {props.trailing}
      </div>
    );
  },
  RowField: (props: RowFieldProps) => {
    probe.fields.push(props);
    return (
      <label>
        {props.label}
        <input aria-label={props.accessibilityLabel ?? props.label} value={props.value} readOnly />
      </label>
    );
  },
  Button: (props: ButtonProps) => {
    probe.buttons.push(props);
    return (
      <button type="button" disabled={props.disabled}>
        {props.label}
      </button>
    );
  },
  Refusal: ({ children }: Children) => (children ? <p role="alert">{children}</p> : null),
  Txt: ({ children }: Children) => <span>{children}</span>,
}));

function textOf(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map(textOf).join(' ');
  if (typeof value === 'string') return value;
  if (typeof value !== 'object') return '';
  const node = value as { children?: unknown[] };
  return (node.children ?? []).map(textOf).join(' ');
}

const shown = (widget: ReactTestRenderer) => textOf(widget.toJSON());

const row = (title: string) => {
  const found = probe.rows.findLast((item) => item.title === title);
  if (!found) throw new Error(`Missing row ${title}`);
  return found;
};
const button = (label: string) => {
  const found = probe.buttons.findLast((item) => item.label === label);
  if (!found) throw new Error(`Missing button ${label}`);
  return found;
};
const field = (label: string) => {
  const found = probe.fields.findLast((item) => item.label === label);
  if (!found) throw new Error(`Missing field ${label}`);
  return found;
};
const toggle = (label: string, value: boolean) => {
  const found = probe.switches.get(label);
  if (!found) throw new Error(`Missing switch ${label}`);
  found.onValueChange?.(value);
};

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function mount() {
  let widget!: ReactTestRenderer;
  await act(async () => {
    widget = create(<NotificationsScreen />);
  });
  await settle();
  return widget;
}

async function pressRow(title: string) {
  await act(async () => row(title).onPress?.());
  await settle();
}

async function pressButton(label: string) {
  await act(async () => button(label).onPress());
  await settle();
}

async function type(label: string, value: string) {
  await act(async () => field(label).onChangeText(value));
  await settle();
}

async function flip(label: string, value: boolean) {
  await act(async () => toggle(label, value));
  await settle();
}

async function answerAsk(title: string, label: string) {
  const found = probe.asks.findLast((item) => item.title === title && !item.answered);
  if (!found) throw new Error(`Missing ask ${title}`);
  const at = found.picks.findIndex((pick) => pick.label === label);
  if (at === -1) throw new Error(`Missing pick ${label} in ${title}`);
  found.answered = true;
  await act(async () => found.then(at));
  await settle();
}

const lastPut = () => probe.puts.at(-1);
const without = <K extends keyof Notifying>(prior: Notifying, ...changed: K[]) => {
  const copy = { ...prior } as Record<string, unknown>;
  for (const key of changed) delete copy[key];
  return copy;
};

beforeEach(() => {
  vi.clearAllMocks();
  probe.me = { ...PERSON, notifying: { ...STORED } };
  probe.server = { ...PERSON, notifying: { ...STORED } };
  probe.puts.length = 0;
  probe.putError = null;
  probe.getError = null;
  probe.rows.length = 0;
  probe.fields.length = 0;
  probe.buttons.length = 0;
  probe.switches.clear();
  probe.asks.length = 0;
  probe.settings.error = null;
  probe.groups.error = null;
  probe.vehicles.error = null;
  probe.amend.mockImplementation((change: Partial<Me>) => {
    probe.me = probe.me ? { ...probe.me, ...change } : probe.me;
  });
  probe.call.mockImplementation(
    async (_base: string, method: string, path: string, options?: { body?: Notifying }) => {
      if (method === 'get' && path === '/v1/auth/me') {
        if (probe.getError) throw new Error(probe.getError);
        return probe.server;
      }
      if (method === 'put' && path === '/v1/auth/notifying') {
        const body = options?.body as Notifying;
        probe.puts.push(body);
        if (probe.putError) throw new Error(probe.putError);
        probe.server = { ...(probe.server ?? PERSON), notifying: body };
        return { ok: true };
      }
      throw new Error(`Unexpected call ${method} ${path}`);
    },
  );
});

describe('notifications screen', () => {
  it('starts a null saved set from the plain values and says what the choices mean', async () => {
    probe.me = { ...PERSON, notifying: null };
    probe.server = { ...PERSON, notifying: null };
    const widget = await mount();
    const text = shown(widget);
    expect(probe.switches.get('Browser notifications')?.value).toBe(true);
    expect(probe.switches.get('Quiet hours')?.value).toBe(false);
    expect(probe.puts).toHaveLength(0);
    expect(text).toContain('Lowest severity that alerts');
    expect(text).toContain('0 · Low');
    expect(text).toMatch(/console in a browser/);
    expect(text).toMatch(/does not deliver alarms while it is closed/);
    expect(text).toContain('No chosen type reads as every type.');
    expect(text).toContain('a unit in no group raises no alarm');
    expect(text).toContain('skipped, not delivered later');
    expect(text).toContain('Nothing is muted');
    expect(row('Every type').icon).toBe('checkmark.circle.fill');
    expect(row('Whole fleet').icon).toBe('checkmark.circle.fill');
    expect(row('0 · Low').selected).toBe(true);
    expect(row('5 · High').selected).toBe(false);
    expect(row('Every type').selected).toBe(true);
    expect(row('Whole fleet').selected).toBe(true);
    widget.unmount();
  });

  it('changes each choice in turn and sends the whole set with the other five unchanged', async () => {
    const widget = await mount();
    let prior: Notifying = { ...STORED };

    await flip('Browser notifications', false);
    expect(lastPut()).toEqual({ ...prior, desktop: false });
    prior = lastPut() as Notifying;

    await pressRow('8 · Critical');
    expect(lastPut()).toEqual({ ...prior, atLeast: 8 });
    expect(without(lastPut() as Notifying, 'atLeast')).toEqual(without(prior, 'atLeast'));
    prior = lastPut() as Notifying;

    await pressRow('Fatigue');
    expect(lastPut()).toEqual({ ...prior, types: ['overspeed', 'fatigue'] });
    expect(without(lastPut() as Notifying, 'types')).toEqual(without(prior, 'types'));
    prior = lastPut() as Notifying;

    await pressRow('Trucks');
    expect(lastPut()).toEqual({ ...prior, groups: ['fixture-ug-vans', 'fixture-ug-trucks'] });
    expect(without(lastPut() as Notifying, 'groups')).toEqual(without(prior, 'groups'));
    prior = lastPut() as Notifying;

    await type('From', '23:00');
    await type('To', '06:00');
    await flip('Let critical alarms through', false);
    expect(shown(widget)).toContain(
      'Quiet hours run from 23:00 to 06:00, over midnight, in Europe/Berlin.',
    );
    await pressButton('Save quiet hours');
    expect(lastPut()).toEqual({
      ...prior,
      quiet: { from: '23:00', to: '06:00', zone: 'Europe/Berlin', letCritical: false },
    });
    expect(without(lastPut() as Notifying, 'quiet')).toEqual(without(prior, 'quiet'));
    prior = lastPut() as Notifying;

    await type('Zone', 'Asia/Tokyo');
    expect(shown(widget)).toContain(
      'Quiet hours run from 23:00 to 06:00, over midnight, in Asia/Tokyo.',
    );
    await pressButton('Save quiet hours');
    expect(lastPut()).toEqual({
      ...prior,
      quiet: { from: '23:00', to: '06:00', zone: 'Asia/Tokyo', letCritical: false },
    });
    expect(without(lastPut() as Notifying, 'quiet')).toEqual(without(prior, 'quiet'));
    prior = lastPut() as Notifying;

    await pressButton('Add a mute');
    await answerAsk('What should be muted?', 'An event type');
    await answerAsk('Which event type?', 'Fatigue');
    await answerAsk('Mute until when?', 'For 1 hour');
    expect(lastPut()?.mutes).toHaveLength(2);
    expect(lastPut()?.mutes[1]).toMatchObject({ unitId: null, type: 'fatigue' });
    expect(typeof lastPut()?.mutes[1]?.until).toBe('string');
    expect(without(lastPut() as Notifying, 'mutes')).toEqual(without(prior, 'mutes'));
    prior = lastPut() as Notifying;

    await pressRow('Fatigue');
    expect(lastPut()).toEqual({ ...prior, mutes: STORED.mutes });
    expect(without(lastPut() as Notifying, 'mutes')).toEqual(without(prior, 'mutes'));
    widget.unmount();
  });

  it('clears chosen types and groups back to everything', async () => {
    const widget = await mount();
    expect(row('Overspeed').selected).toBe(true);
    expect(row('Every type').selected).toBe(false);
    expect(row('Vans').selected).toBe(true);
    expect(row('Whole fleet').selected).toBe(false);
    await pressRow('Every type');
    expect(lastPut()).toEqual({ ...STORED, types: [] });
    expect(row('Every type').selected).toBe(true);
    const prior = lastPut() as Notifying;
    await pressRow('Whole fleet');
    expect(lastPut()).toEqual({ ...prior, groups: [] });
    expect(row('Whole fleet').selected).toBe(true);
    widget.unmount();
  });

  it('switches quiet hours off and on with a night in the phone zone', async () => {
    const widget = await mount();
    await flip('Quiet hours', false);
    expect(lastPut()).toEqual({ ...STORED, quiet: null });
    await flip('Quiet hours', true);
    const quiet = lastPut()?.quiet;
    expect(quiet).toMatchObject({ from: '22:00', to: '07:00', letCritical: true });
    expect(isZone(quiet?.zone ?? '')).toBe(true);
    widget.unmount();
  });

  it('reloads the person first and lays edits over changes made elsewhere', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-26T12:00:00Z'));
    try {
      const widget = await mount();
      const fresh: Notifying = {
        desktop: false,
        atLeast: 5,
        types: ['fatigue'],
        groups: ['fixture-ug-trucks'],
        quiet: { from: '21:00', to: '05:00', zone: 'UTC', letCritical: false },
        mutes: [
          { unitId: 'fixture-2', type: 'door', until: null },
          { unitId: 'fixture-1', type: null, until: '2027-01-01T00:00:00.000Z' },
        ],
      };
      probe.server = { ...PERSON, notifying: fresh };
      await pressRow('Door on Evidence vehicle 2');
      await pressRow('8 · Critical');
      const calls = probe.call.mock.calls.map((call) => `${call[1]} ${call[2]}`);
      expect(calls.filter((one) => one === 'get /v1/auth/me')).toHaveLength(2);
      expect(calls.lastIndexOf('get /v1/auth/me')).toBeLessThan(
        calls.lastIndexOf('put /v1/auth/notifying'),
      );
      expect(lastPut()).toEqual({
        desktop: false,
        atLeast: 8,
        types: ['fatigue'],
        groups: ['fixture-ug-trucks'],
        quiet: fresh.quiet,
        mutes: [{ unitId: 'fixture-1', type: null, until: '2027-01-01T00:00:00.000Z' }],
      });
      expect(probe.amend).toHaveBeenCalledWith({ notifying: lastPut() });
      widget.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the form and shows the reason when a save fails, then sends the kept edits again', async () => {
    const widget = await mount();
    probe.putError = 'The install could not be reached.';
    await flip('Browser notifications', false);
    expect(probe.switches.get('Browser notifications')?.value).toBe(false);
    expect(shown(widget)).toContain('The install could not be reached.');
    expect(probe.refused).toHaveBeenCalled();
    expect(probe.amend).not.toHaveBeenCalled();

    probe.putError = null;
    await pressRow('8 · Critical');
    expect(lastPut()).toEqual({ ...STORED, desktop: false, atLeast: 8 });
    expect(probe.done).toHaveBeenCalled();
    widget.unmount();
  });

  it('keeps the held edits when the fresh read fails and retries without another change', async () => {
    const widget = await mount();
    probe.getError = 'Offline: no install';
    await flip('Browser notifications', false);
    expect(probe.puts).toHaveLength(0);
    expect(probe.switches.get('Browser notifications')?.value).toBe(false);
    expect(shown(widget)).toContain('Offline: no install');
    expect(probe.refused).toHaveBeenCalled();
    expect(probe.amend).not.toHaveBeenCalled();
    probe.getError = null;
    await pressButton('Try saving again');
    expect(lastPut()).toEqual({ ...STORED, desktop: false });
    expect(probe.amend).toHaveBeenCalledWith({ notifying: lastPut() });
    expect(probe.done).toHaveBeenCalled();
    expect(shown(widget)).not.toContain('Offline: no install');
    widget.unmount();
  });

  it('keeps a renewed mute when adding another from a screen that opened with its old expired copy', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-26T12:00:00Z'));
    try {
      const expired: Notifying = {
        ...STORED,
        mutes: [{ unitId: 'fixture-2', type: 'door', until: '2026-01-01T00:00:00.000Z' }],
      };
      const renewed: Notifying = {
        ...STORED,
        mutes: [{ unitId: 'fixture-2', type: 'door', until: '2027-02-01T00:00:00.000Z' }],
      };
      probe.me = { ...PERSON, notifying: expired };
      probe.server = { ...PERSON, notifying: renewed };
      const widget = await mount();
      expect(shown(widget)).toContain('Nothing is muted');
      await pressButton('Add a mute');
      await answerAsk('What should be muted?', 'Everything');
      await answerAsk('Mute until when?', 'For 1 hour');
      expect(lastPut()?.mutes).toEqual([
        { unitId: 'fixture-2', type: 'door', until: '2027-02-01T00:00:00.000Z' },
        { unitId: null, type: null, until: '2026-12-26T13:00:00.000Z' },
      ]);
      widget.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps quiet hours standing when their save is refused and retries them', async () => {
    const widget = await mount();
    probe.putError = 'The install could not be reached.';
    await type('From', '23:00');
    await type('To', '06:00');
    await pressButton('Save quiet hours');
    expect(lastPut()).toEqual({
      ...STORED,
      quiet: { from: '23:00', to: '06:00', zone: 'Europe/Berlin', letCritical: true },
    });
    expect(shown(widget)).toContain('The install could not be reached.');
    expect(field('From').value).toBe('23:00');
    expect(field('To').value).toBe('06:00');
    expect(probe.done).not.toHaveBeenCalled();
    probe.putError = null;
    await pressButton('Try saving again');
    expect(probe.puts).toHaveLength(2);
    expect(lastPut()).toEqual({
      ...STORED,
      quiet: { from: '23:00', to: '06:00', zone: 'Europe/Berlin', letCritical: true },
    });
    expect(probe.done).toHaveBeenCalled();
    expect(shown(widget)).not.toContain('The install could not be reached.');
    widget.unmount();
  });

  it('starts mutes for a unit, a type on a unit and everything, with or without an end', async () => {
    probe.me = { ...PERSON, notifying: null };
    probe.server = { ...PERSON, notifying: null };
    const widget = await mount();

    await pressButton('Add a mute');
    await answerAsk('What should be muted?', 'One unit');
    await answerAsk('Which unit?', 'Evidence vehicle 2');
    await answerAsk('Mute until when?', 'Until removed');
    expect(lastPut()?.mutes).toEqual([{ unitId: 'fixture-2', type: null, until: null }]);

    await pressButton('Add a mute');
    await answerAsk('What should be muted?', 'One type on one unit');
    await answerAsk('Which event type?', 'Door');
    await answerAsk('Which unit?', 'Evidence vehicle 1');
    await answerAsk('Mute until when?', 'For 24 hours');
    expect(lastPut()?.mutes).toHaveLength(2);
    expect(lastPut()?.mutes[1]).toMatchObject({ unitId: 'fixture-1', type: 'door' });
    expect(typeof lastPut()?.mutes[1]?.until).toBe('string');

    await pressButton('Add a mute');
    await answerAsk('What should be muted?', 'Everything');
    await answerAsk('Mute until when?', 'For 8 hours');
    expect(lastPut()?.mutes).toHaveLength(3);
    expect(lastPut()?.mutes[2]).toMatchObject({ unitId: null, type: null });
    expect(typeof lastPut()?.mutes[2]?.until).toBe('string');
    widget.unmount();
  });

  it('explains equal times and refuses an invalid zone without writing the quiet hours', async () => {
    const widget = await mount();
    const writes = probe.puts.length;
    await type('From', '22:00');
    await type('To', '22:00');
    expect(shown(widget)).toContain('Equal times mean no quiet hours.');
    await type('Zone', 'Not/AZone');
    expect(shown(widget)).toContain('Times must be HH:MM');
    expect(button('Save quiet hours').disabled).toBe(true);
    expect(probe.puts).toHaveLength(writes);
    widget.unmount();
  });
});
