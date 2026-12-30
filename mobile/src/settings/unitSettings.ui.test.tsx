// Real unit settings composition with lightweight native controls; no runtime or network is
// simulated here. The screen's reads run through the real hooks against a scripted fetch.
import type { ComponentProps, ReactNode } from 'react';
import { useEffect } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureUnit } from '@/api/navigation.fixture';
import type { DeviceLogPage, Unit, VehicleRow } from '@/api/schema';
import Settings from '../../app/(app)/(fleet)/unit/[id]/settings';

const MOMENT = '2026-12-25T05:00:00.000Z';
const MODELS = [
  {
    id: 'teltonika-fmb920',
    brand: 'Teltonika',
    model: 'FMB920',
    kind: 'model',
    protocol: 'teltonika',
    profile: null,
    note: 'Basic tracker: Ignition, Mileage, Power, Battery and Signal sensors.',
  },
  {
    id: 'teltonika-fmc640',
    brand: 'Teltonika',
    model: 'FMC640',
    kind: 'model',
    protocol: 'teltonika',
    profile: 'fmc6xx',
    note: 'GNSS status is read from IO 71: name it under the fmc6xx profile on the gateway, by IMEI.',
  },
  {
    id: 'streamax-n9m',
    brand: 'Streamax',
    model: 'N9M',
    kind: 'model',
    protocol: 'n9m',
    profile: null,
    note: 'A protocol of its own: no commands are sent to it, and its template has no Mileage.',
  },
  {
    id: 'streamax-adplus',
    brand: 'Streamax',
    model: 'AD Plus',
    kind: 'family',
    protocol: 'n9m',
    profile: null,
    note: 'The AD family shares the N9M protocol.',
  },
] as const;

const probe = vi.hoisted(() => ({
  rows: [] as Array<ComponentProps<typeof import('@/ui')['ListRow']>>,
  fields: [] as Array<ComponentProps<typeof import('@/ui')['RowField']>>,
  searches: [] as Array<ComponentProps<typeof import('@/ui')['Search']>>,
  buttons: [] as Array<ComponentProps<typeof import('@/ui')['Button']>>,
  refusals: [] as ReactNode[],
  headerRight: undefined as (() => ReactNode) | undefined,
  canWrite: true,
  permissionFailure: false,
  appStates: new Set<(state: string) => void>(),
  focusEffects: new Map<() => undefined | (() => void), (() => void) | undefined>(),
  lost: vi.fn(),
  error: null as string | null,
  send: vi.fn(),
  ask: vi.fn(),
  done: vi.fn(),
  refused: vi.fn(),
  prevent: [] as boolean[],
  preventCallback: undefined as ((options: { repeat: () => void }) => void) | undefined,
  repeat: vi.fn(),
  unit: null as Unit | null,
  unitFor: null as ((url: URL, init?: RequestInit) => Response | Promise<Response> | null) | null,
  log: { entries: [], total: 0, page: 1, pageSize: 20 } as DeviceLogPage,
  logFailure: false,
  deferLog: null as Promise<Response> | null,
  logFor: null as ((url: URL, init?: RequestInit) => Response | Promise<Response> | null) | null,
  saveBusy: false,
  dismissTo: vi.fn(),
  alert: vi.fn(),
}));
type Children = { children?: ReactNode };

vi.mock('@/api/hooks', async (original) => {
  const actual = await original<typeof import('@/api/hooks')>();
  return {
    ...actual,
    useSend: () => ({ send: probe.send, busy: probe.saveBusy, error: probe.error }),
  };
});
vi.mock('@/api/session', () => ({
  useSession: () => ({ base: 'https://fleet.test', lost: probe.lost }),
}));
vi.mock('expo-router', () => ({
  useFocusEffect: (effect: () => undefined | (() => void)) => {
    useEffect(() => {
      const cleanup = effect();
      probe.focusEffects.set(effect, cleanup ?? undefined);
      return () => {
        cleanup?.();
        probe.focusEffects.delete(effect);
      };
    }, [effect]);
  },
  Stack: {
    Screen: ({ options }: { options: { headerRight?: () => ReactNode } }) => {
      probe.headerRight = options.headerRight;
      return null;
    },
  },
  router: { dismissTo: probe.dismissTo },
  useLocalSearchParams: () => ({ id: 'fixture-1' }),
  usePreventRemove: (blocked: boolean, callback?: (options: { repeat: () => void }) => void) => {
    probe.prevent.push(blocked);
    probe.preventCallback = callback;
  },
}));
vi.mock('@/lib/feel', () => ({
  feel: { done: probe.done, refused: probe.refused, select: vi.fn(), tap: vi.fn() },
}));
vi.mock('@/lib/format', () => ({
  dateTime: (iso: string) => `dt ${iso}`,
  bytes: (value: number) => `${value} bytes`,
  since: (iso: string) => `since ${iso}`,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ c: { success: 'green' } }) }));
vi.mock('react-native', () => ({
  AppState: {
    currentState: 'active',
    addEventListener: (_event: string, change: (state: string) => void) => {
      probe.appStates.add(change);
      return { remove: () => probe.appStates.delete(change) };
    },
  },
  Switch: () => null,
  Platform: { OS: 'ios' },
  Alert: { alert: probe.alert },
}));
vi.mock('@/ui', () => ({
  ask: probe.ask,
  Page: ({ children }: Children) => <main>{children}</main>,
  Group: ({ title, note, children }: Children & { title?: string; note?: string }) => (
    <section>
      {title}
      {children}
      {note}
    </section>
  ),
  Inset: ({ children }: Children) => <div>{children}</div>,
  ListRow: (props: ComponentProps<typeof import('@/ui')['ListRow']>) => {
    probe.rows.push(props);
    return (
      <div>
        <span>{props.title}</span>
        <span>{props.value}</span>
        <span>{props.subtitle}</span>
      </div>
    );
  },
  RowField: (props: ComponentProps<typeof import('@/ui')['RowField']>) => {
    probe.fields.push(props);
    return (
      <div>
        <input
          aria-label={props.accessibilityLabel ?? props.label}
          value={props.value}
          placeholder={props.placeholder}
          readOnly
        />
        {props.trailing}
      </div>
    );
  },
  Search: (props: ComponentProps<typeof import('@/ui')['Search']>) => {
    probe.searches.push(props);
    return <input aria-label={props.placeholder} value={props.value} readOnly />;
  },
  Button: (props: ComponentProps<typeof import('@/ui')['Button']>) => {
    probe.buttons.push(props);
    return <button type="button">{props.label}</button>;
  },
  Refusal: ({ children }: Children) => {
    probe.refusals.push(children);
    return <aside>{children}</aside>;
  },
  Txt: ({ children }: Children) => <span>{children}</span>,
  Busy: ({ label }: { label: string }) => <span>{label}</span>,
  Missing: ({ children }: Children) => <div>{children}</div>,
}));

const makeUnit = (): Unit => ({
  ...fixtureUnit(1),
  channels: [
    { name: 'Road', on: true },
    { name: 'Cargo', on: true },
  ],
  cameraChannels: 2,
  trip: {
    settings: {
      detection: 'speed',
      movingKmh: 5,
      stillSeconds: 60,
      minMovingSeconds: 60,
      shortestSeconds: 300,
      leastKm: 0.1,
      idleShortestSeconds: 300,
      gapMinutes: 30,
    },
    own: ['movingKmh'],
    ignitionSensor: true,
  },
});
let unit = makeUnit();
const rowOf = (value: Unit): VehicleRow => ({ ...value });
const fetched = vi.fn<typeof fetch>();

const field = (label: string) => probe.fields.findLast((item) => item.label === label);
const row = (title: string) => probe.rows.findLast((item) => item.title === title);
const button = (label: string) => probe.buttons.findLast((item) => item.label === label);

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function mount() {
  let widget!: ReactTestRenderer;
  await act(async () => {
    widget = create(<Settings />);
  });
  await settle();
  await settle();
  return widget;
}

async function background() {
  await act(async () => {
    for (const change of probe.appStates) change('background');
  });
  await settle();
}

async function foreground() {
  await act(async () => {
    for (const change of probe.appStates) change('active');
  });
  await settle();
  await settle();
}

async function leaveScreen() {
  await act(async () => {
    for (const [effect, cleanup] of [...probe.focusEffects]) {
      cleanup?.();
      probe.focusEffects.set(effect, undefined);
    }
  });
  await settle();
}

async function returnToScreen() {
  await act(async () => {
    for (const [effect, cleanup] of [...probe.focusEffects]) {
      if (cleanup === undefined) probe.focusEffects.set(effect, effect() ?? undefined);
    }
  });
  await settle();
  await settle();
}

function renderHeaderSave() {
  if (probe.headerRight) renderToStaticMarkup(probe.headerRight());
}

async function clickSave() {
  renderHeaderSave();
  await act(async () => {
    await button('Save')?.onPress?.();
  });
  await settle();
}

async function protocolCameraTransition({
  protocol,
  label,
  target,
  targetLabel,
  cameraChannels,
  channels,
}: Pick<Unit, 'protocol' | 'cameraChannels' | 'channels'> & {
  label: string;
  target: Unit['expectedProtocol'];
  targetLabel: string;
}) {
  unit = trimUnit({ expectedProtocol: protocol, protocol, cameraChannels, channels });
  probe.unit = unit;
  probe.send.mockImplementation(async () => {
    probe.unit = trimUnit({
      ...unit,
      expectedProtocol: target,
      cameraChannels: target === 'jt808' ? 2 : null,
      channels:
        target === 'jt808'
          ? [
              { name: 'Server road', on: true },
              { name: 'Server cabin', on: false },
            ]
          : [],
    });
    return rowOf(probe.unit);
  });
  const widget = await mount();
  expect(row(label)?.value).toBe('Current');
  await act(async () => {
    row(targetLabel)?.onPress?.();
  });
  await clickSave();
  expect(probe.send).toHaveBeenCalledExactlyOnceWith({
    params: { id: unit.id },
    body: { protocol: target },
  });
  expect(row('Actual protocol')?.value).toBe(label);
  const markup = JSON.stringify(widget.toJSON());
  await act(async () => widget.unmount());
  return markup;
}

const trimUnit = (overrides: Partial<Unit>): Unit => ({ ...makeUnit(), ...overrides });

beforeEach(() => {
  unit = makeUnit();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  probe.rows.length = 0;
  probe.fields.length = 0;
  probe.searches.length = 0;
  probe.buttons.length = 0;
  probe.refusals.length = 0;
  probe.headerRight = undefined;
  probe.canWrite = true;
  probe.permissionFailure = false;
  probe.appStates.clear();
  probe.focusEffects.clear();
  probe.prevent.length = 0;
  probe.preventCallback = undefined;
  probe.unit = unit;
  probe.unitFor = null;
  probe.log = { entries: [], total: 0, page: 1, pageSize: 20 };
  probe.logFailure = false;
  probe.deferLog = null;
  probe.logFor = null;
  probe.saveBusy = false;
  probe.dismissTo.mockClear();
  probe.alert.mockClear();
  vi.stubGlobal('fetch', fetched);
  fetched.mockImplementation(async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (path === '/v1/users/allowed') {
      const allowed = probe.canWrite ? ['settings.write'] : [];
      return probe.permissionFailure
        ? Response.json({ error: 'Offline' }, { status: 403 })
        : Response.json({ role: 'viewer', actions: allowed, allowed });
    }
    if (path === `/v1/vehicles/${unit.id}`) {
      const scripted = probe.unitFor?.(new URL(String(url)), init);
      if (scripted) return scripted;
      return Response.json(probe.unit);
    }
    if (path === '/v1/unit-models') {
      return Response.json({ models: MODELS });
    }
    if (path === '/v1/vehicles') {
      return Response.json({ vehicles: [] });
    }
    if (path === `/v1/vehicles/${unit.id}/log`) {
      const scripted = probe.logFor?.(new URL(String(url)), init);
      if (scripted) return scripted;
      if (probe.deferLog) return probe.deferLog;
      return probe.logFailure
        ? Response.json({ error: 'device log refused' }, { status: 403 })
        : Response.json(probe.log);
    }
    throw new Error(`Unexpected test request: ${String(url)}`);
  });
  probe.error = null;
  vi.clearAllMocks();
});

describe('exact settings patch', () => {
  it('disables Save when clean and sends only changed fields and trip keys', async () => {
    probe.send.mockResolvedValue(rowOf(unit));
    probe.ask.mockImplementation((title: string, picks: Array<{ label: string }>, then) => {
      if (title === 'Icon') then(picks.findIndex((pick) => pick.label === 'Truck'));
      if (title === 'Colour') then(picks.findIndex((pick) => pick.label === 'Red'));
    });
    const widget = await mount();
    renderHeaderSave();
    expect(button('Save')?.disabled).toBe(true);
    expect(probe.send).not.toHaveBeenCalled();

    await act(async () => {
      field('Name')?.onChangeText?.('New name');
      field('Plate')?.onChangeText?.('NEW-1');
      field('VIN')?.onChangeText?.('NEWVIN');
      row('Icon')?.onPress?.();
      row('Colour')?.onPress?.();
      row('Teltonika')?.onPress?.();
    });
    await act(async () => {
      row('Model')?.onPress?.();
    });
    await settle();
    await act(async () => {
      probe.searches.at(-1)?.onChangeText?.('Cargo');
    });
    await act(async () => {
      row('Use “Cargo”')?.onPress?.();
    });
    await act(async () => {
      field('Moving speed (km/h)')?.onChangeText?.('7');
      field('Gap minutes')?.onChangeText?.('');
    });
    renderHeaderSave();
    expect(button('Save')?.disabled).toBe(false);
    await clickSave();

    expect(probe.send).toHaveBeenCalledExactlyOnceWith({
      params: { id: unit.id },
      body: {
        name: 'New name',
        plate: 'NEW-1',
        vin: 'NEWVIN',
        model: 'Cargo',
        icon: 'truck',
        color: 'red',
        protocol: 'teltonika',
        trip: { movingKmh: 7, gapMinutes: null },
      },
    });
    expect(probe.done).toHaveBeenCalledOnce();
    await act(async () => widget.unmount());
  });

  it('makes a no-camera unit a two-channel camera after the accepted protocol save', async () => {
    const markup = await protocolCameraTransition({
      protocol: 'n9m',
      label: 'Streamax N9M',
      target: 'jt808',
      targetLabel: 'JT/T 808',
      cameraChannels: null,
      channels: [],
    });
    expect(row('Camera count')?.value).toBe('2');
    expect(
      probe.fields
        .filter(({ accessibilityLabel }) => accessibilityLabel?.startsWith('Name of channel'))
        .slice(-2)
        .map(({ value }) => value),
    ).toEqual(['Server road', 'Server cabin']);
    expect(markup).toContain('Server road');
  });

  it('removes camera controls after an accepted protocol save makes the unit a tracker', async () => {
    const markup = await protocolCameraTransition({
      protocol: 'jt808',
      label: 'JT/T 808',
      target: 'n9m',
      targetLabel: 'Streamax N9M',
      cameraChannels: 2,
      channels: [
        { name: 'Road', on: true },
        { name: 'Cargo', on: true },
      ],
    });
    expect(row('Camera count')?.value).toBe('No camera');
    expect(markup).not.toContain('Name of channel');
  });

  it('sends nothing when there is no change', async () => {
    const widget = await mount();
    await clickSave();
    expect(probe.send).not.toHaveBeenCalled();
    expect(probe.prevent.at(-1)).toBe(false);
    await act(async () => widget.unmount());
  });

  it('disables Save and sends nothing for a blank or whitespace name', async () => {
    const widget = await mount();
    await act(async () => {
      field('Name')?.onChangeText?.('   ');
    });
    renderHeaderSave();
    expect(button('Save')?.disabled).toBe(true);
    await clickSave();
    expect(probe.send).not.toHaveBeenCalled();
    expect(probe.refusals).toContain("Enter the unit's name.");
    expect(probe.prevent.at(-1)).toBe(true);
    await act(async () => widget.unmount());
  });

  it('locks every edit control and sends nothing while a save is in flight', async () => {
    probe.saveBusy = true;
    const widget = await mount();
    expect(field('Name')?.disabled).toBe(true);
    expect(field('Plate')?.disabled).toBe(true);
    expect(field('Gap minutes')?.disabled).toBe(true);
    expect(row('Icon')?.onPress).toBeUndefined();
    expect(row('Colour')?.onPress).toBeUndefined();
    expect(row('Teltonika')?.onPress).toBeUndefined();
    expect(row('Detection')?.onPress).toBeUndefined();
    await act(async () => {
      field('Name')?.onChangeText?.('Late change');
      field('Plate')?.onChangeText?.('LATE');
      field('Gap minutes')?.onChangeText?.('45');
    });
    expect(field('Name')?.value).toBe(unit.name);
    expect(field('Plate')?.value).toBe(unit.plate ?? '');
    expect(field('Gap minutes')?.value).toBe('30');
    renderHeaderSave();
    expect(button('Save')?.disabled).toBe(true);
    expect(probe.send).not.toHaveBeenCalled();
    await act(async () => widget.unmount());
  });

  it('recovers a cleared trip field to the server value after the accepted save', async () => {
    unit = trimUnit({
      trip: {
        settings: { ...makeUnit().trip.settings, movingKmh: 9 },
        own: ['movingKmh'],
        ignitionSensor: true,
      },
    });
    probe.unit = unit;
    probe.send.mockImplementation(async () => {
      probe.unit = trimUnit({
        trip: {
          settings: { ...makeUnit().trip.settings, movingKmh: 5 },
          own: [],
          ignitionSensor: true,
        },
      });
      return rowOf(probe.unit);
    });
    const widget = await mount();
    expect(field('Moving speed (km/h)')?.value).toBe('9');
    await act(async () => {
      field('Moving speed (km/h)')?.onChangeText?.('');
    });
    await clickSave();
    expect(probe.send).toHaveBeenCalledExactlyOnceWith({
      params: { id: unit.id },
      body: { trip: { movingKmh: null } },
    });
    expect(field('Moving speed (km/h)')?.value).toBe('5');
    expect(JSON.stringify(widget.toJSON())).toContain('Install default');
    expect(probe.done).toHaveBeenCalledOnce();
    await act(async () => widget.unmount());
  });

  it('shows the install default immediately after an accepted clear and keeps a dirty field across the reload', async () => {
    unit = trimUnit({
      trip: {
        settings: { ...makeUnit().trip.settings, movingKmh: 9 },
        own: ['movingKmh'],
        ignitionSensor: true,
      },
    });
    probe.unit = unit;
    let deferReload = false;
    let release!: (answer: Response) => void;
    probe.unitFor = () => {
      if (!deferReload) return Response.json(probe.unit);
      return new Promise<Response>((resolve) => {
        release = resolve;
      });
    };
    probe.send.mockImplementation(async ({ body }: { body: { name?: string } }) => {
      deferReload = true;
      const held = probe.unit;
      if (!held) throw new Error('missing unit fixture');
      const accepted = { ...held, name: body.name ?? held.name };
      const answer = { ...accepted };
      delete (answer as { trip?: unknown }).trip;
      probe.unit = trimUnit({
        name: accepted.name,
        trip: {
          settings: { ...makeUnit().trip.settings, movingKmh: 5 },
          own: [],
          ignitionSensor: true,
        },
      });
      return answer;
    });
    const widget = await mount();
    expect(field('Moving speed (km/h)')?.value).toBe('9');
    await act(async () => {
      field('Name')?.onChangeText?.('Accepted name');
      field('Moving speed (km/h)')?.onChangeText?.('');
    });
    expect(field('Moving speed (km/h)')?.placeholder).toBeUndefined();
    await clickSave();
    expect(probe.send).toHaveBeenCalledExactlyOnceWith({
      params: { id: unit.id },
      body: { name: 'Accepted name', trip: { movingKmh: null } },
    });
    expect(field('Moving speed (km/h)')?.value).toBe('');
    expect(field('Moving speed (km/h)')?.placeholder).toBe('Install default');
    expect(field('Name')?.value).toBe('Accepted name');
    renderHeaderSave();
    expect(button('Save')?.disabled).toBe(true);
    await act(async () => {
      field('Plate')?.onChangeText?.('Dirty plate');
    });
    renderHeaderSave();
    expect(button('Save')?.disabled).toBe(false);
    await act(async () => {
      release(Response.json(probe.unit));
    });
    await settle();
    await settle();
    expect(field('Moving speed (km/h)')?.value).toBe('5');
    expect(field('Moving speed (km/h)')?.placeholder).toBeUndefined();
    expect(field('Name')?.value).toBe('Accepted name');
    expect(field('Plate')?.value).toBe('Dirty plate');
    expect(probe.prevent.at(-1)).toBe(true);
    expect(JSON.stringify(widget.toJSON())).toContain('Install default');
    await act(async () => widget.unmount());
  });

  it('sends the same own speed again after an accepted clear and keeps its Unit setting', async () => {
    unit = trimUnit({
      trip: {
        settings: { ...makeUnit().trip.settings, movingKmh: 9 },
        own: ['movingKmh'],
        ignitionSensor: true,
      },
    });
    probe.unit = unit;
    let reloads = 0;
    let release!: (answer: Response) => void;
    probe.unitFor = () => {
      reloads += 1;
      if (reloads === 2) {
        return new Promise<Response>((resolve) => {
          release = resolve;
        });
      }
      return Response.json(probe.unit);
    };
    let saves = 0;
    probe.send.mockImplementation(async ({ body }: { body: { plate?: string } }) => {
      saves += 1;
      const held = probe.unit;
      if (!held) throw new Error('missing unit fixture');
      if (saves === 1) {
        probe.unit = trimUnit({
          trip: {
            settings: { ...makeUnit().trip.settings, movingKmh: 5 },
            own: [],
            ignitionSensor: true,
          },
        });
      } else if (saves === 2) {
        probe.unit = trimUnit({
          trip: {
            settings: { ...makeUnit().trip.settings, movingKmh: 9 },
            own: ['movingKmh'],
            ignitionSensor: true,
          },
        });
      } else if (body.plate !== undefined) {
        probe.unit = { ...held, plate: body.plate };
      }
      return rowOf(probe.unit ?? held);
    });
    const widget = await mount();
    await act(async () => {
      field('Moving speed (km/h)')?.onChangeText?.('');
    });
    await clickSave();
    expect(probe.send).toHaveBeenCalledExactlyOnceWith({
      params: { id: unit.id },
      body: { trip: { movingKmh: null } },
    });
    expect(field('Moving speed (km/h)')?.value).toBe('');
    renderHeaderSave();
    expect(button('Save')?.disabled).toBe(true);

    await act(async () => {
      field('Moving speed (km/h)')?.onChangeText?.('9');
    });
    renderHeaderSave();
    expect(button('Save')?.disabled).toBe(false);
    await clickSave();
    expect(probe.send).toHaveBeenCalledTimes(2);
    expect(probe.send).toHaveBeenNthCalledWith(2, {
      params: { id: unit.id },
      body: { trip: { movingKmh: 9 } },
    });
    expect(field('Moving speed (km/h)')?.value).toBe('9');
    expect(JSON.stringify(widget.toJSON())).toContain('Unit setting');
    renderHeaderSave();
    expect(button('Save')?.disabled).toBe(true);

    await act(async () => {
      field('Plate')?.onChangeText?.('NEW-9');
    });
    await clickSave();
    expect(probe.send).toHaveBeenCalledTimes(3);
    expect(probe.send).toHaveBeenNthCalledWith(3, {
      params: { id: unit.id },
      body: { plate: 'NEW-9' },
    });
    await act(async () => {
      release(Response.json(probe.unit));
    });
    await settle();
    await act(async () => widget.unmount());
  });

  it('keeps the fresh install gap when a full Unit read lands during the second patch answer', async () => {
    unit = trimUnit({
      trip: {
        settings: { ...makeUnit().trip.settings, movingKmh: 9, gapMinutes: 45 },
        own: ['movingKmh', 'gapMinutes'],
        ignitionSensor: true,
      },
    });
    probe.unit = unit;
    let reads = 0;
    let releaseFresh!: (answer: Response) => void;
    probe.unitFor = () => {
      reads += 1;
      if (reads === 2) {
        return new Promise<Response>((resolve) => {
          releaseFresh = resolve;
        });
      }
      if (reads === 3) {
        return Response.json({ error: 'unit read refused' }, { status: 403 });
      }
      return Response.json(probe.unit);
    };
    let saves = 0;
    let releaseSecond!: (answer: VehicleRow) => void;
    probe.send.mockImplementation(async () => {
      saves += 1;
      const held = probe.unit;
      if (!held) throw new Error('missing unit fixture');
      if (saves === 1) {
        probe.unit = trimUnit({
          trip: {
            settings: { ...makeUnit().trip.settings, movingKmh: 5, gapMinutes: 30 },
            own: [],
            ignitionSensor: true,
          },
        });
        return rowOf(probe.unit);
      }
      return new Promise<VehicleRow>((resolve) => {
        releaseSecond = resolve;
      });
    });
    const widget = await mount();
    expect(field('Moving speed (km/h)')?.value).toBe('9');
    expect(field('Gap minutes')?.value).toBe('45');
    await act(async () => {
      field('Moving speed (km/h)')?.onChangeText?.('');
      field('Gap minutes')?.onChangeText?.('');
    });
    await clickSave();
    expect(probe.send).toHaveBeenNthCalledWith(1, {
      params: { id: unit.id },
      body: { trip: { movingKmh: null, gapMinutes: null } },
    });
    expect(field('Moving speed (km/h)')?.value).toBe('');
    expect(field('Gap minutes')?.value).toBe('');

    await act(async () => {
      field('Moving speed (km/h)')?.onChangeText?.('9');
    });
    await clickSave();
    expect(probe.send).toHaveBeenNthCalledWith(2, {
      params: { id: unit.id },
      body: { trip: { movingKmh: 9 } },
    });
    expect(field('Gap minutes')?.value).toBe('');

    await act(async () => {
      releaseFresh(Response.json(probe.unit));
    });
    await settle();
    await settle();
    expect(field('Moving speed (km/h)')?.value).toBe('9');
    expect(field('Gap minutes')?.value).toBe('30');

    const accepted = trimUnit({
      name: 'STALE PATCH NAME',
      cameraChannels: 0,
      trip: {
        settings: { ...makeUnit().trip.settings, movingKmh: 9, gapMinutes: 30 },
        own: ['movingKmh'],
        ignitionSensor: true,
      },
    });
    probe.unit = accepted;
    await act(async () => {
      releaseSecond(rowOf(accepted));
    });
    await settle();
    await settle();
    expect(field('Name')?.value).toBe('Evidence vehicle 1');
    expect(field('Moving speed (km/h)')?.value).toBe('9');
    expect(field('Gap minutes')?.value).toBe('30');
    expect(field('Gap minutes')?.placeholder).toBeUndefined();
    await act(async () => widget.unmount());
  });

  it('clears a newer own numeric override after an accepted clear and explicit re-entry', async () => {
    unit = trimUnit({
      trip: {
        settings: { ...makeUnit().trip.settings, movingKmh: 9 },
        own: ['movingKmh'],
        ignitionSensor: true,
      },
    });
    probe.unit = unit;
    const override = trimUnit({
      trip: {
        settings: { ...makeUnit().trip.settings, movingKmh: 11 },
        own: ['movingKmh'],
        ignitionSensor: true,
      },
    });
    const cleared = trimUnit({
      trip: {
        settings: { ...makeUnit().trip.settings, movingKmh: 5 },
        own: [],
        ignitionSensor: true,
      },
    });
    let reads = 0;
    let releaseFresh!: (answer: Response) => void;
    probe.unitFor = () => {
      reads += 1;
      if (reads === 2) {
        return new Promise<Response>((resolve) => {
          releaseFresh = resolve;
        });
      }
      return Response.json(reads === 1 ? unit : cleared);
    };
    let saves = 0;
    probe.send.mockImplementation(async () => {
      saves += 1;
      return rowOf(saves === 1 ? unit : cleared);
    });
    const widget = await mount();
    await act(async () => {
      field('Moving speed (km/h)')?.onChangeText?.('');
    });
    await clickSave();
    expect(probe.send).toHaveBeenNthCalledWith(1, {
      params: { id: unit.id },
      body: { trip: { movingKmh: null } },
    });
    expect(field('Moving speed (km/h)')?.value).toBe('');
    await act(async () => {
      field('Moving speed (km/h)')?.onChangeText?.('9');
    });
    expect(field('Moving speed (km/h)')?.value).toBe('9');
    await act(async () => {
      releaseFresh(Response.json(override));
    });
    await settle();
    await settle();
    expect(field('Moving speed (km/h)')?.value).toBe('9');
    expect(JSON.stringify(widget.toJSON())).toContain('Unit setting');
    await act(async () => {
      field('Moving speed (km/h)')?.onChangeText?.('');
    });
    renderHeaderSave();
    expect(button('Save')?.disabled).toBe(false);
    await clickSave();
    expect(probe.send).toHaveBeenCalledTimes(2);
    expect(probe.send).toHaveBeenNthCalledWith(2, {
      params: { id: unit.id },
      body: { trip: { movingKmh: null } },
    });
    await act(async () => widget.unmount());
  });

  it('clears a newer own detection override after an accepted clear and explicit re-entry', async () => {
    unit = trimUnit({
      trip: {
        settings: { ...makeUnit().trip.settings, detection: 'ignition' },
        own: ['detection'],
        ignitionSensor: true,
      },
    });
    probe.unit = unit;
    const override = trimUnit({
      trip: {
        settings: { ...makeUnit().trip.settings, detection: 'ignition' },
        own: ['detection'],
        ignitionSensor: true,
      },
    });
    const cleared = trimUnit({
      trip: {
        settings: { ...makeUnit().trip.settings, detection: 'speed' },
        own: [],
        ignitionSensor: true,
      },
    });
    let pick = 'Install default';
    probe.ask.mockImplementation((title: string, picks: Array<{ label: string }>, then) => {
      if (title === 'Trip detection') {
        then(picks.findIndex((option) => option.label === pick));
      }
    });
    let reads = 0;
    let releaseFresh!: (answer: Response) => void;
    probe.unitFor = () => {
      reads += 1;
      if (reads === 2) {
        return new Promise<Response>((resolve) => {
          releaseFresh = resolve;
        });
      }
      return Response.json(reads === 1 ? unit : cleared);
    };
    let saves = 0;
    probe.send.mockImplementation(async () => {
      saves += 1;
      return rowOf(saves === 1 ? unit : cleared);
    });
    const widget = await mount();
    expect(row('Detection')?.value).toBe('Ignition and speed');
    await act(async () => {
      row('Detection')?.onPress?.();
    });
    await clickSave();
    expect(probe.send).toHaveBeenNthCalledWith(1, {
      params: { id: unit.id },
      body: { trip: { detection: null } },
    });
    pick = 'Speed only';
    await act(async () => {
      row('Detection')?.onPress?.();
    });
    expect(row('Detection')?.value).toBe('Speed only');
    await act(async () => {
      releaseFresh(Response.json(override));
    });
    await settle();
    await settle();
    expect(row('Detection')?.value).toBe('Speed only');
    pick = 'Install default';
    await act(async () => {
      row('Detection')?.onPress?.();
    });
    expect(row('Detection')?.value).toBe('Install default');
    renderHeaderSave();
    expect(button('Save')?.disabled).toBe(false);
    await clickSave();
    expect(probe.send).toHaveBeenCalledTimes(2);
    expect(probe.send).toHaveBeenNthCalledWith(2, {
      params: { id: unit.id },
      body: { trip: { detection: null } },
    });
    await act(async () => widget.unmount());
  });

  it('keeps the re-entered own value when the full fresh Unit read lands before Save', async () => {
    unit = trimUnit({
      trip: {
        settings: { ...makeUnit().trip.settings, movingKmh: 9 },
        own: ['movingKmh'],
        ignitionSensor: true,
      },
    });
    probe.unit = unit;
    let deferReload = false;
    let release!: (answer: Response) => void;
    probe.unitFor = () => {
      if (!deferReload) return Response.json(probe.unit);
      return new Promise<Response>((resolve) => {
        release = resolve;
      });
    };
    let saves = 0;
    probe.send.mockImplementation(async () => {
      saves += 1;
      const held = probe.unit;
      if (!held) throw new Error('missing unit fixture');
      if (saves === 1) {
        deferReload = true;
        probe.unit = trimUnit({
          trip: {
            settings: { ...makeUnit().trip.settings, movingKmh: 5 },
            own: [],
            ignitionSensor: true,
          },
        });
      } else {
        probe.unit = trimUnit({
          trip: {
            settings: { ...makeUnit().trip.settings, movingKmh: 9 },
            own: ['movingKmh'],
            ignitionSensor: true,
          },
        });
      }
      return rowOf(probe.unit ?? held);
    });
    const widget = await mount();
    await act(async () => {
      field('Moving speed (km/h)')?.onChangeText?.('');
    });
    await clickSave();
    expect(probe.send).toHaveBeenCalledExactlyOnceWith({
      params: { id: unit.id },
      body: { trip: { movingKmh: null } },
    });
    expect(field('Moving speed (km/h)')?.value).toBe('');
    renderHeaderSave();
    expect(button('Save')?.disabled).toBe(true);

    await act(async () => {
      field('Moving speed (km/h)')?.onChangeText?.('9');
    });
    deferReload = false;
    await act(async () => {
      release(Response.json(probe.unit));
    });
    await settle();
    await settle();
    expect(field('Moving speed (km/h)')?.value).toBe('9');
    renderHeaderSave();
    expect(button('Save')?.disabled).toBe(false);
    await clickSave();
    expect(probe.send).toHaveBeenCalledTimes(2);
    expect(probe.send).toHaveBeenNthCalledWith(2, {
      params: { id: unit.id },
      body: { trip: { movingKmh: 9 } },
    });
    expect(field('Moving speed (km/h)')?.value).toBe('9');
    expect(JSON.stringify(widget.toJSON())).toContain('Unit setting');
    renderHeaderSave();
    expect(button('Save')?.disabled).toBe(true);
    await act(async () => widget.unmount());
  });

  it('sends a re-entered own speed equal to the fresh install default after the fresh read', async () => {
    unit = trimUnit({
      trip: {
        settings: { ...makeUnit().trip.settings, movingKmh: 9 },
        own: ['movingKmh'],
        ignitionSensor: true,
      },
    });
    probe.unit = unit;
    let deferReload = false;
    let release!: (answer: Response) => void;
    probe.unitFor = () => {
      if (!deferReload) return Response.json(probe.unit);
      return new Promise<Response>((resolve) => {
        release = resolve;
      });
    };
    let saves = 0;
    probe.send.mockImplementation(async () => {
      saves += 1;
      const held = probe.unit;
      if (!held) throw new Error('missing unit fixture');
      if (saves === 1) {
        deferReload = true;
        probe.unit = trimUnit({
          trip: {
            settings: { ...makeUnit().trip.settings, movingKmh: 9, gapMinutes: 30 },
            own: [],
            ignitionSensor: true,
          },
        });
      } else {
        probe.unit = trimUnit({
          trip: {
            settings: { ...makeUnit().trip.settings, movingKmh: 9, gapMinutes: 30 },
            own: ['movingKmh'],
            ignitionSensor: true,
          },
        });
      }
      return rowOf(probe.unit ?? held);
    });
    const widget = await mount();
    expect(field('Moving speed (km/h)')?.value).toBe('9');
    await act(async () => {
      field('Moving speed (km/h)')?.onChangeText?.('');
      field('Gap minutes')?.onChangeText?.('');
    });
    await clickSave();
    expect(probe.send).toHaveBeenCalledExactlyOnceWith({
      params: { id: unit.id },
      body: { trip: { movingKmh: null, gapMinutes: null } },
    });
    expect(field('Moving speed (km/h)')?.value).toBe('');
    expect(field('Gap minutes')?.value).toBe('');
    renderHeaderSave();
    expect(button('Save')?.disabled).toBe(true);

    await act(async () => {
      field('Moving speed (km/h)')?.onChangeText?.('9');
    });
    deferReload = false;
    await act(async () => {
      release(Response.json(probe.unit));
    });
    await settle();
    await settle();
    expect(field('Moving speed (km/h)')?.value).toBe('9');
    expect(field('Gap minutes')?.value).toBe('30');
    expect(field('Gap minutes')?.placeholder).toBeUndefined();
    renderHeaderSave();
    expect(button('Save')?.disabled).toBe(false);
    await clickSave();
    expect(probe.send).toHaveBeenCalledTimes(2);
    expect(probe.send).toHaveBeenNthCalledWith(2, {
      params: { id: unit.id },
      body: { trip: { movingKmh: 9 } },
    });
    expect(field('Moving speed (km/h)')?.value).toBe('9');
    expect(JSON.stringify(widget.toJSON())).toContain('Unit setting');
    renderHeaderSave();
    expect(button('Save')?.disabled).toBe(true);
    await act(async () => widget.unmount());
  });

  it('sends a re-entered own detection equal to the fresh install default after the fresh read', async () => {
    unit = trimUnit({
      trip: {
        settings: { ...makeUnit().trip.settings, detection: 'ignition' },
        own: ['detection'],
        ignitionSensor: true,
      },
    });
    probe.unit = unit;
    let pick = 'Install default';
    probe.ask.mockImplementation((title: string, picks: Array<{ label: string }>, then) => {
      if (title === 'Trip detection') {
        then(picks.findIndex((option) => option.label === pick));
      }
    });
    let deferReload = false;
    let release!: (answer: Response) => void;
    probe.unitFor = () => {
      if (!deferReload) return Response.json(probe.unit);
      return new Promise<Response>((resolve) => {
        release = resolve;
      });
    };
    let saves = 0;
    probe.send.mockImplementation(async () => {
      saves += 1;
      const held = probe.unit;
      if (!held) throw new Error('missing unit fixture');
      if (saves === 1) {
        deferReload = true;
        probe.unit = trimUnit({
          trip: {
            settings: { ...makeUnit().trip.settings, detection: 'speed' },
            own: [],
            ignitionSensor: true,
          },
        });
      } else {
        probe.unit = trimUnit({
          trip: {
            settings: { ...makeUnit().trip.settings, detection: 'speed' },
            own: ['detection'],
            ignitionSensor: true,
          },
        });
      }
      return rowOf(probe.unit ?? held);
    });
    const widget = await mount();
    expect(row('Detection')?.value).toBe('Ignition and speed');
    await act(async () => {
      row('Detection')?.onPress?.();
    });
    expect(row('Detection')?.value).toBe('Install default');
    await clickSave();
    expect(probe.send).toHaveBeenCalledExactlyOnceWith({
      params: { id: unit.id },
      body: { trip: { detection: null } },
    });
    expect(row('Detection')?.value).toBe('Install default');
    renderHeaderSave();
    expect(button('Save')?.disabled).toBe(true);

    pick = 'Speed only';
    await act(async () => {
      row('Detection')?.onPress?.();
    });
    expect(row('Detection')?.value).toBe('Speed only');
    renderHeaderSave();
    expect(button('Save')?.disabled).toBe(false);
    deferReload = false;
    await act(async () => {
      release(Response.json(probe.unit));
    });
    await settle();
    await settle();
    expect(row('Detection')?.value).toBe('Speed only');
    renderHeaderSave();
    expect(button('Save')?.disabled).toBe(false);
    await clickSave();
    expect(probe.send).toHaveBeenCalledTimes(2);
    expect(probe.send).toHaveBeenNthCalledWith(2, {
      params: { id: unit.id },
      body: { trip: { detection: 'speed' } },
    });
    expect(row('Detection')?.value).toBe('Speed only');
    expect(JSON.stringify(widget.toJSON())).toContain('Unit setting');
    renderHeaderSave();
    expect(button('Save')?.disabled).toBe(true);
    await act(async () => widget.unmount());
  });
});

describe('device ID confirmation and refusals', () => {
  it('asks before changing the device ID and keeps drafts when cancelled', async () => {
    probe.send.mockResolvedValue(rowOf(unit));
    const widget = await mount();
    await act(async () => {
      field('Device ID')?.onChangeText?.('new-ident');
    });
    await clickSave();
    expect(probe.send).not.toHaveBeenCalled();
    const confirmation = probe.ask.mock.calls.find(([title]) => title === 'Change the device ID?');
    expect(confirmation).toBeDefined();
    expect(confirmation?.[3]).toMatch(/History stays with this unit/);
    const decide = confirmation?.[2] as (at: number | null) => void;
    await act(async () => decide(null));
    expect(probe.send).not.toHaveBeenCalled();
    expect(field('Device ID')?.value).toBe('new-ident');

    await clickSave();
    const next = probe.ask.mock.calls.findLast(([title]) => title === 'Change the device ID?');
    const accept = next?.[2] as (at: number | null) => void;
    await act(async () => accept(0));
    await settle();
    expect(probe.send).toHaveBeenCalledExactlyOnceWith({
      params: { id: unit.id },
      body: { ident: 'new-ident' },
    });
    await act(async () => widget.unmount());
  });

  it.each([
    ['duplicate', 'That device ID is already used.'],
    ['format', 'The device ID must be 8 to 16 characters.'],
    ['units_locked', 'The install has locked its units, so they cannot be changed.'],
    ['offline', 'Cannot reach https://fleet.test. The install did not answer.'],
  ])(
    'shows the %s server reason and preserves every draft and the dirty guard',
    async (_, error) => {
      probe.error = error;
      probe.send.mockResolvedValue(null);
      const widget = await mount();
      await act(async () => {
        field('Name')?.onChangeText?.('Draft name');
        field('Plate')?.onChangeText?.('DRAFT-1');
        field('Gap minutes')?.onChangeText?.('45');
      });
      await clickSave();
      expect(probe.send).toHaveBeenCalledExactlyOnceWith({
        params: { id: unit.id },
        body: { name: 'Draft name', plate: 'DRAFT-1', trip: { gapMinutes: 45 } },
      });
      expect(probe.refused).toHaveBeenCalledOnce();
      expect(JSON.stringify(widget.toJSON())).toContain(error);
      expect(field('Name')?.value).toBe('Draft name');
      expect(field('Plate')?.value).toBe('DRAFT-1');
      expect(field('Gap minutes')?.value).toBe('45');
      expect(probe.prevent.at(-1)).toBe(true);
      await act(async () => widget.unmount());
    },
  );
});

describe('unit deletion', () => {
  it('offers Delete with settings.write, names the unit and keeps edits when cancelled', async () => {
    const widget = await mount();
    await act(async () => {
      field('Name')?.onChangeText?.('Draft name');
    });
    const control = button('Delete unit');
    expect(control).toBeDefined();
    expect(control?.kind).toBe('danger');
    await act(async () => {
      control?.onPress?.();
    });
    const confirmation = probe.ask.mock.calls.at(-1) as [
      string,
      Array<{ label: string; destructive?: boolean }>,
      (at: number | null) => void,
      string,
    ];
    expect(confirmation[0]).toBe(`Delete ${unit.name}?`);
    expect(confirmation[1]).toEqual([{ label: 'Delete unit', destructive: true }]);
    expect(confirmation[3]).toContain('events, clips and positions stay on the install');
    expect(confirmation[3]).toContain('restored until its retention ends');
    await act(async () => confirmation[2](null));
    await settle();
    expect(probe.send).not.toHaveBeenCalled();
    expect(probe.dismissTo).not.toHaveBeenCalled();
    expect(probe.alert).not.toHaveBeenCalled();
    expect(field('Name')?.value).toBe('Draft name');
    expect(probe.prevent.at(-1)).toBe(true);
    await act(async () => widget.unmount());
  });

  it('sends DELETE /v1/vehicles/{id}, discards edits, alerts and returns to Fleet', async () => {
    probe.send.mockResolvedValue({ ok: true });
    const widget = await mount();
    await act(async () => {
      field('Name')?.onChangeText?.('Draft name');
    });
    expect(probe.prevent.at(-1)).toBe(true);
    await act(async () => {
      button('Delete unit')?.onPress?.();
    });
    const decide = probe.ask.mock.calls.at(-1)?.[2] as (at: number | null) => void;
    await act(async () => decide(0));
    await settle();
    expect(probe.send).toHaveBeenCalledExactlyOnceWith({ params: { id: unit.id } });
    expect(probe.done).toHaveBeenCalledOnce();
    expect(probe.repeat).not.toHaveBeenCalled();
    expect(probe.dismissTo).toHaveBeenCalledExactlyOnceWith({ pathname: '/' });
    expect(probe.alert).toHaveBeenCalledExactlyOnceWith(
      'Unit deleted',
      `${unit.name} was deleted. Its events, clips and positions stay on the install, and it can be restored until its retention ends.`,
    );
    await act(async () => widget.unmount());
  });

  it.each([
    ['refused', 'The install locked its units, so they cannot be deleted.'],
    ['offline', 'Cannot reach https://fleet.test. The install did not answer.'],
  ])('keeps the unit, screen and edits when the delete is %s', async (_, error) => {
    probe.error = error;
    probe.send.mockResolvedValue(null);
    const widget = await mount();
    await act(async () => {
      field('Name')?.onChangeText?.('Draft name');
    });
    await act(async () => {
      button('Delete unit')?.onPress?.();
    });
    const decide = probe.ask.mock.calls.at(-1)?.[2] as (at: number | null) => void;
    await act(async () => decide(0));
    await settle();
    expect(probe.send).toHaveBeenCalledExactlyOnceWith({ params: { id: unit.id } });
    expect(probe.refused).toHaveBeenCalledOnce();
    expect(probe.dismissTo).not.toHaveBeenCalled();
    expect(probe.alert).not.toHaveBeenCalled();
    expect(JSON.stringify(widget.toJSON())).toContain(error);
    expect(field('Name')?.value).toBe('Draft name');
    expect(probe.prevent.at(-1)).toBe(true);
    await act(async () => widget.unmount());
  });
});

describe('dirty leave guard', () => {
  it('blocks leaving while dirty, asks to discard, and lets the navigation through once', async () => {
    probe.send.mockResolvedValue(rowOf(unit));
    const widget = await mount();
    expect(probe.prevent.at(-1)).toBe(false);
    await act(async () => {
      field('Name')?.onChangeText?.('Dirty name');
    });
    expect(probe.prevent.at(-1)).toBe(true);
    await act(async () => {
      probe.preventCallback?.({ repeat: probe.repeat });
    });
    expect(probe.repeat).not.toHaveBeenCalled();
    const discard = probe.ask.mock.calls.findLast(
      ([title]) => title === 'Discard unsaved changes?',
    );
    expect(discard).toBeDefined();
    const decide = discard?.[2] as (at: number | null) => void;
    await act(async () => decide(0));
    await act(async () => widget.unmount());
    expect(probe.repeat).toHaveBeenCalledOnce();
  });
});

describe('read-only access and connection', () => {
  it('keeps every setting, connection and log row readable without any edit or Save control', async () => {
    probe.canWrite = false;
    probe.log = {
      entries: [
        {
          at: MOMENT,
          event: 'session.opened',
          reason: null,
          detail: null,
          command: null,
          rttMs: null,
        },
      ],
      total: 1,
      page: 1,
      pageSize: 20,
    };
    const widget = await mount();
    expect(probe.headerRight).toBeUndefined();
    expect(probe.buttons).toEqual([]);
    expect(probe.fields).toEqual([]);
    expect(row('Name')?.value).toBe(unit.name);
    expect(row('Protocol')?.value).toBe('JT/T 808');
    expect(row('Moving speed (km/h)')?.value).toBe('5');
    expect(row('Moving speed (km/h)')?.subtitle).toBe('Unit setting');
    expect(row('Gap minutes')?.subtitle).toBe('Install default');
    expect(row('Connection')?.onPress).toBeUndefined();
    expect(row('Name')?.onPress).toBeUndefined();
    expect(JSON.stringify(widget.toJSON())).toContain('Session opened');
    await act(async () => widget.unmount());
  });

  it('explains on a direct link why Delete is absent without settings.write', async () => {
    probe.canWrite = false;
    const widget = await mount();
    const text = JSON.stringify(widget.toJSON());
    expect(text).toContain('settings.write');
    expect(text).toContain('which your viewer role does not allow');
    expect(text).not.toContain('Delete unit');
    expect(probe.buttons).toEqual([]);
    await act(async () => widget.unmount());
  });

  it('shows unavailable rather than healthy for a camera that never connected', async () => {
    unit = trimUnit({
      connected: false,
      lastActiveAt: null,
      protocol: null,
      expectedProtocol: null,
      cameraChannels: null,
      cameraSd: 'unknown',
      cameraObstructed: false,
      cameraHealthAt: null,
    });
    probe.unit = unit;
    const widget = await mount();
    expect(row('Connection')?.value).toBe('Unavailable');
    expect(row('Connection')?.subtitle).toBe('The camera has never connected.');
    expect(row('Last active')?.value).toBe('Unavailable');
    expect(row('Actual protocol')?.value).toBe('Unavailable');
    expect(row('Expected protocol')?.value).toBe('Unavailable');
    expect(row('SD card')?.value).toBe('Unavailable');
    expect(row('Lens')?.value).toBe('Unavailable');
    expect(row('Data this month')?.value).toBe('1024 bytes');
    expect(row('Data total')?.value).toBe('2048 bytes');
    await act(async () => widget.unmount());
  });

  it('shows not connected once the camera has been active before', async () => {
    unit = trimUnit({ connected: false });
    probe.unit = unit;
    const widget = await mount();
    expect(row('Connection')?.value).toBe('Not connected');
    expect(row('Connection')?.subtitle).toBe('The camera is not connected.');
    await act(async () => widget.unmount());
  });

  it('shows connected and clear only when the server actually says so', async () => {
    const widget = await mount();
    expect(row('Connection')?.value).toBe('Connected');
    expect(row('Lens')?.value).toBe('Clear');
    expect(row('SD card')?.value).toBe('Unavailable');
    await act(async () => widget.unmount());
  });

  it('renders log timestamps, events, reason, detail, command and RTT when present', async () => {
    probe.log = {
      entries: [
        {
          at: MOMENT,
          event: 'session.opened',
          reason: null,
          detail: null,
          command: null,
          rttMs: null,
        },
        {
          at: '2026-12-25T05:01:00.000Z',
          event: 'command.failed',
          reason: 'refused',
          detail: 'camera busy',
          command: 'reboot',
          rttMs: 1234,
        },
      ],
      total: 2,
      page: 1,
      pageSize: 20,
    };
    const widget = await mount();
    const opened = row('Session opened');
    expect(opened?.subtitle).toBe(`dt ${MOMENT}`);
    const failed = row('Command failed');
    expect(failed?.subtitle).toContain('dt 2026-12-25T05:01:00.000Z');
    expect(failed?.subtitle).toContain('Reason: Refused');
    expect(failed?.subtitle).toContain('Detail: camera busy');
    expect(failed?.subtitle).toContain('Command: reboot');
    expect(failed?.subtitle).toContain('RTT: 1234 ms');
    await act(async () => widget.unmount());
  });

  it('shows an honest device log count and loads further pages explicitly', async () => {
    const first = {
      at: MOMENT,
      event: 'session.opened' as const,
      reason: null,
      detail: null,
      command: null,
      rttMs: null,
    };
    const second = {
      at: '2026-12-25T05:01:00.000Z',
      event: 'command.failed' as const,
      reason: 'refused' as const,
      detail: 'camera busy',
      command: 'reboot',
      rttMs: 1234,
    };
    const asked: number[] = [];
    probe.logFor = (url) => {
      const page = Number(url.searchParams.get('page'));
      const pageSize = Number(url.searchParams.get('pageSize'));
      asked.push(page);
      return Response.json({
        entries: page === 2 ? [second] : [first],
        total: 2,
        page,
        pageSize,
      });
    };
    const widget = await mount();
    expect(row('Device log entries')?.value).toBe('1 of 2');
    expect(JSON.stringify(widget.toJSON())).toContain('Session opened');
    expect(JSON.stringify(widget.toJSON())).toContain('Load more device log entries');
    await act(async () => {
      button('Load more device log entries')?.onPress?.();
    });
    await settle();
    await settle();
    expect(asked).toEqual([1, 2]);
    expect(row('Device log entries')?.value).toBe('2 of 2');
    expect(JSON.stringify(widget.toJSON())).toContain('Command failed');
    expect(JSON.stringify(widget.toJSON())).not.toContain('Load more device log entries');
    await act(async () => widget.unmount());
  });

  it('keeps loaded entries and reports a later page failure, then retries explicitly', async () => {
    const first = {
      at: MOMENT,
      event: 'session.opened' as const,
      reason: null,
      detail: null,
      command: null,
      rttMs: null,
    };
    const second = {
      at: '2026-12-25T05:01:00.000Z',
      event: 'command.failed' as const,
      reason: 'refused' as const,
      detail: 'camera busy',
      command: 'reboot',
      rttMs: 1234,
    };
    const asked: number[] = [];
    let failSecond = true;
    probe.logFor = (url) => {
      const page = Number(url.searchParams.get('page'));
      const pageSize = Number(url.searchParams.get('pageSize'));
      asked.push(page);
      if (page === 2 && failSecond) {
        return Response.json({ error: 'device log refused' }, { status: 403 });
      }
      return Response.json({
        entries: page === 2 ? [second] : [first],
        total: 2,
        page,
        pageSize,
      });
    };
    const widget = await mount();
    await act(async () => {
      button('Load more device log entries')?.onPress?.();
    });
    await settle();
    await settle();
    expect(row('Device log unavailable')?.subtitle).toContain('Device log refused');
    expect(row('Device log entries')?.value).toBe('1 of 2');
    expect(JSON.stringify(widget.toJSON())).toContain('Session opened');
    expect(JSON.stringify(widget.toJSON())).toContain('Load more device log entries');
    failSecond = false;
    await act(async () => {
      button('Load more device log entries')?.onPress?.();
    });
    await settle();
    await settle();
    expect(asked).toEqual([1, 2, 2]);
    expect(row('Device log entries')?.value).toBe('2 of 2');
    expect(JSON.stringify(widget.toJSON())).toContain('Command failed');
    await act(async () => widget.unmount());
  });

  it('offers an accessible retry when the first device log page is refused and rereads page one', async () => {
    let refused = true;
    const asked: number[] = [];
    probe.logFor = (url) => {
      const page = Number(url.searchParams.get('page'));
      asked.push(page);
      if (refused) {
        refused = false;
        return Response.json({ error: 'device log refused' }, { status: 403 });
      }
      return Response.json({
        entries: [
          {
            at: MOMENT,
            event: 'session.opened',
            reason: null,
            detail: null,
            command: null,
            rttMs: null,
          },
        ],
        total: 1,
        page: 1,
        pageSize: 20,
      });
    };
    const widget = await mount();
    let text = JSON.stringify(widget.toJSON());
    expect(text).toContain('Device log unavailable');
    expect(text).toContain('Try again');
    expect(probe.buttons.findLast((item) => item.label === 'Try again')?.busy).toBe(false);
    await act(async () => button('Try again')?.onPress?.());
    await settle();
    await settle();
    expect(asked).toEqual([1, 1]);
    text = JSON.stringify(widget.toJSON());
    expect(text).toContain('Session opened');
    expect(text).not.toContain('Device log unavailable');
    expect(text).not.toContain('Try again');
    await act(async () => widget.unmount());
  });

  it('keeps loaded entries on a failed foreground refresh and retries every loaded page', async () => {
    const entry = (detail: string) => ({
      at: MOMENT,
      event: 'session.opened' as const,
      reason: null,
      detail,
      command: null,
      rttMs: null,
    });
    const asked: number[] = [];
    let reads = 0;
    probe.logFor = (url) => {
      const page = Number(url.searchParams.get('page'));
      asked.push(page);
      reads += 1;
      if (reads === 4) {
        return Response.json({ error: 'device log refused' }, { status: 403 });
      }
      const round = reads <= 2 ? 'loaded' : 'fresh';
      return Response.json({
        entries: page === 2 ? [entry(`${round}-second`)] : [entry(`${round}-first`)],
        total: 2,
        page,
        pageSize: 20,
      });
    };
    const widget = await mount();
    await act(async () => button('Load more device log entries')?.onPress?.());
    await settle();
    await settle();
    expect(asked).toEqual([1, 2]);
    await background();
    await foreground();
    expect(asked).toEqual([1, 2, 1, 2]);
    let text = JSON.stringify(widget.toJSON());
    expect(text).toContain('loaded-first');
    expect(text).toContain('loaded-second');
    expect(text).not.toContain('fresh-first');
    expect(text).toContain('Device log unavailable');
    expect(text).toContain('Try again');
    expect(row('Device log entries')?.value).toBe('2 of 2');
    await act(async () => button('Try again')?.onPress?.());
    await settle();
    await settle();
    expect(asked).toEqual([1, 2, 1, 2, 1, 2]);
    text = JSON.stringify(widget.toJSON());
    expect(text).toContain('fresh-first');
    expect(text).toContain('fresh-second');
    expect(text).not.toContain('Device log unavailable');
    expect(text).not.toContain('Try again');
    await act(async () => widget.unmount());
  });

  it('refreshes the unit and every explicitly loaded log page on return to the screen', async () => {
    const entry = (detail: string) => ({
      at: MOMENT,
      event: 'session.opened' as const,
      reason: null,
      detail,
      command: null,
      rttMs: null,
    });
    const asked: number[] = [];
    let unitReads = 0;
    probe.unitFor = () => {
      unitReads += 1;
      return Response.json(probe.unit);
    };
    probe.logFor = (url) => {
      const page = Number(url.searchParams.get('page'));
      asked.push(page);
      return Response.json({
        entries: page === 2 ? [entry('page-two')] : [entry('page-one')],
        total: 2,
        page,
        pageSize: 20,
      });
    };
    const widget = await mount();
    expect(unitReads).toBe(1);
    expect(asked).toEqual([1]);
    await act(async () => button('Load more device log entries')?.onPress?.());
    await settle();
    await settle();
    expect(asked).toEqual([1, 2]);
    await leaveScreen();
    await returnToScreen();
    expect(unitReads).toBe(2);
    expect(asked).toEqual([1, 2, 1, 2]);
    const text = JSON.stringify(widget.toJSON());
    expect(text).toContain('page-one');
    expect(text).toContain('page-two');
    expect(row('Device log entries')?.value).toBe('2 of 2');
    await act(async () => widget.unmount());
  });

  it('aborts a hidden log refresh and ignores its late answer', async () => {
    const entry = (detail: string) => ({
      at: MOMENT,
      event: 'session.opened' as const,
      reason: null,
      detail,
      command: null,
      rttMs: null,
    });
    let reads = 0;
    let releaseLate!: (answer: Response) => void;
    let lateSignal: AbortSignal | undefined;
    probe.logFor = (url, init) => {
      const page = Number(url.searchParams.get('page'));
      reads += 1;
      if (reads === 2) {
        lateSignal = init?.signal ?? undefined;
        return new Promise<Response>((resolve) => {
          releaseLate = resolve;
        });
      }
      const detail = reads === 1 ? 'initial' : 'fresh';
      return Response.json({ entries: [entry(detail)], total: 1, page, pageSize: 20 });
    };
    const widget = await mount();
    expect(JSON.stringify(widget.toJSON())).toContain('initial');
    await background();
    await foreground();
    expect(reads).toBe(2);
    expect(lateSignal?.aborted).toBe(false);
    await background();
    expect(lateSignal?.aborted).toBe(true);
    await foreground();
    expect(reads).toBe(3);
    let text = JSON.stringify(widget.toJSON());
    expect(text).toContain('fresh');
    expect(text).not.toContain('initial');
    await act(async () => {
      releaseLate(Response.json({ entries: [entry('obsolete')], total: 1, page: 1, pageSize: 20 }));
    });
    await settle();
    text = JSON.stringify(widget.toJSON());
    expect(text).toContain('fresh');
    expect(text).not.toContain('obsolete');
    await act(async () => widget.unmount());
  });

  it('handles an empty and a failed device log without pretending it is healthy', async () => {
    let widget = await mount();
    expect(row('No device log entries')).toBeDefined();
    await act(async () => widget.unmount());

    probe.logFailure = true;
    probe.rows.length = 0;
    widget = await mount();
    expect(row('Device log unavailable')?.value).toBe('Unavailable');
    expect(row('Device log unavailable')?.subtitle).toContain('Device log refused');
    await act(async () => widget.unmount());
  });

  it('shows the device log loading while its read is in flight', async () => {
    let release!: (answer: Response) => void;
    probe.log = { entries: [], total: 0, page: 1, pageSize: 20 };
    probe.deferLog = new Promise<Response>((resolve) => {
      release = resolve;
    });
    let widget!: ReactTestRenderer;
    await act(async () => {
      widget = create(<Settings />);
    });
    await settle();
    expect(probe.rows.some((item) => item.title === 'Loading the device log…')).toBe(true);
    await act(async () => {
      release(Response.json(probe.log));
    });
    await settle();
    expect(row('No device log entries')).toBeDefined();
    await act(async () => widget.unmount());
  });
});

describe('unit model settings on a phone', () => {
  it('keeps an existing fleet model and offers only the catalogue of the unit’s protocol', async () => {
    unit = {
      ...makeUnit(),
      model: 'Cargo',
      protocol: 'teltonika',
      expectedProtocol: 'teltonika',
    };
    probe.unit = unit;
    probe.send.mockResolvedValue(rowOf({ ...unit, model: 'Teltonika FMC640' }));
    const widget = await mount();
    expect(row('Model')?.value).toBe('Cargo');
    await act(async () => {
      row('Model')?.onPress?.();
    });
    await settle();
    const markup = JSON.stringify(widget.toJSON());
    expect(markup).toContain('Search or type a model…');
    expect(markup).toContain('Catalogue');
    expect(row('Cargo')?.selected).toBe(true);
    expect(row('Teltonika FMB920')).toBeDefined();
    expect(row('Teltonika FMC640')?.subtitle).toContain('fmc6xx');
    expect(row('Streamax AD Plus')).toBeUndefined();
    expect(row('Streamax N9M')?.subtitle).toBeUndefined();
    await act(async () => {
      row('Teltonika FMC640')?.onPress?.();
    });
    expect(row('Model')?.value).toBe('Teltonika FMC640');
    renderHeaderSave();
    await act(async () => {
      button('Save')?.onPress?.();
    });
    await settle();
    expect(probe.send).toHaveBeenCalledExactlyOnceWith({
      params: { id: unit.id },
      body: { model: 'Teltonika FMC640' },
    });
    await act(async () => widget.unmount());
  });

  it('shows the empty-fleet catalogue and saves a typed unsupported variant as typed', async () => {
    unit = {
      ...makeUnit(),
      model: '',
      protocol: 'teltonika',
      expectedProtocol: 'teltonika',
    };
    probe.unit = unit;
    probe.send.mockResolvedValue(rowOf({ ...unit, model: 'FMC640 Pro Max' }));
    const widget = await mount();
    await act(async () => {
      row('Model')?.onPress?.();
    });
    await settle();
    expect(row('Teltonika FMB920')).toBeDefined();
    await act(async () => {
      probe.searches.at(-1)?.onChangeText?.('FMC640 Pro Max');
    });
    await act(async () => {
      row('Use “FMC640 Pro Max”')?.onPress?.();
    });
    renderHeaderSave();
    await act(async () => {
      button('Save')?.onPress?.();
    });
    await settle();
    expect(probe.send).toHaveBeenCalledExactlyOnceWith({
      params: { id: unit.id },
      body: { model: 'FMC640 Pro Max' },
    });
    await act(async () => widget.unmount());
  });
});
