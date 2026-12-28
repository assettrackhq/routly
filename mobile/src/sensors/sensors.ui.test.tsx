// The route file and real API hooks run against a scripted install. Only native controls are light.
import type { ComponentProps, ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SensorDef, SensorSeries, SensorTemplate } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { dateTime, timeSeconds } from '@/lib/readerTime';
import SensorsScreen from '../../app/(app)/(fleet)/unit/[id]/sensors';

const probe = vi.hoisted(() => ({
  unitId: 'unit-1',
  platformOS: 'ios' as 'ios' | 'android',
  readerTimezone: null as string | null,
  accessDenied: false,
  accessFailure: false,
  rows: [] as Array<ComponentProps<typeof import('@/ui')['ListRow']>>,
  fields: [] as Array<ComponentProps<typeof import('@/ui')['RowField']>>,
  buttons: [] as Array<ComponentProps<typeof import('@/ui')['Button']>>,
  chips: [] as Array<ComponentProps<typeof import('@/ui')['Chips']>>,
  refusals: [] as ReactNode[],
  requests: [] as { method: string; path: string; query: Record<string, string>; body?: unknown }[],
  canWrite: true,
  failures: new Map<string, { after: number; status: number }>(),
  sensors: [] as SensorDef[],
  series: null as SensorSeries | null,
  seriesFor: null as ((url: URL, init?: RequestInit) => Response | Promise<Response>) | null,
  configFor: null as ((init?: RequestInit) => Response | Promise<Response>) | null,
  saveFor: null as ((url: URL, init?: RequestInit) => Response | Promise<Response>) | null,
  saveFailure: null as Response | Error | null,
  saveAnswer: null as SensorDef | null,
  refused: vi.fn(),
  done: vi.fn(),
  lost: vi.fn(),
}));

type Children = { children?: ReactNode };
vi.mock('@/api/access', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/access')>();
  return {
    accessDecision: actual.accessDecision,
    useAccess: () => {
      const [, refresh] = useState(0);
      return {
        answer: null,
        loading: false,
        can: (_action: string) => !probe.accessDenied && probe.canWrite && !probe.accessFailure,
        error: probe.accessFailure ? 'Offline' : null,
        cause: probe.accessFailure ? new Error('Offline') : null,
        reload: () => {
          probe.accessFailure = false;
          refresh((at) => at + 1);
        },
      };
    },
  };
});
vi.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: probe.unitId }),
  useFocusEffect: (effect: () => undefined | (() => void)) => {
    useEffect(() => effect(), [effect]);
  },
  Stack: { Screen: () => null },
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({
    base: 'https://fleet.test',
    lost: probe.lost,
    measurement: undefined,
    readerTimezone: probe.readerTimezone,
  }),
}));
vi.mock('@/lib/feel', () => ({
  feel: { done: probe.done, refused: probe.refused, select: vi.fn(), tap: vi.fn() },
}));
vi.mock('@/theme', () => ({
  RADIUS: { sm: 8 },
  SPACE: { xs: 4 },
  toneColor: () => 'blue',
  useTheme: () => ({ c: {} }),
}));
vi.mock('react-native', () => ({
  Platform: {
    select: (choices: { ios: unknown; default: unknown }) =>
      probe.platformOS === 'ios' ? choices.ios : choices.default,
  },
  AppState: {
    currentState: 'active',
    addEventListener: () => ({ remove: vi.fn() }),
  },
  View: (props: Children & Record<string, unknown>) => <div {...props} />,
}));
vi.mock('@/ui', () => ({
  Page: ({ children }: Children) => <main>{children}</main>,
  Group: ({ title, note, children }: Children & { title?: string; note?: string }) => (
    <section>
      {title}
      {note}
      {children}
    </section>
  ),
  Inset: ({ children }: Children) => <div>{children}</div>,
  ListRow: (props: ComponentProps<typeof import('@/ui')['ListRow']>) => {
    probe.rows.push(props);
    return (
      <div>
        {props.title}
        {props.value}
        {props.subtitle}
      </div>
    );
  },
  RowField: (props: ComponentProps<typeof import('@/ui')['RowField']>) => {
    probe.fields.push(props);
    return <input aria-label={props.label} value={props.value} readOnly />;
  },
  Button: (props: ComponentProps<typeof import('@/ui')['Button']>) => {
    probe.buttons.push(props);
    return <button type="button">{props.label}</button>;
  },
  Chips: (props: ComponentProps<typeof import('@/ui')['Chips']>) => {
    probe.chips.push(props);
    return <div>{props.label}</div>;
  },
  Refusal: ({ children }: Children) => {
    probe.refusals.push(children);
    return <aside>{children}</aside>;
  },
  Txt: ({ children }: Children) => <span>{children}</span>,
  Busy: ({ label }: { label: string }) => <span>{label}</span>,
  Empty: ({ children }: Children) => <div>{children}</div>,
  Row: ({ children }: Children) => <div>{children}</div>,
}));

const sensor = (overrides: Partial<SensorDef> = {}): SensorDef => ({
  id: 'fuel-1',
  type: 'fuelLevel',
  name: 'Tank',
  formula: 'adc * 2',
  unit: 'L',
  calibration: [
    { x: 0, y: 1 },
    { x: 10, y: 21 },
  ],
  min: 0,
  max: 100,
  validator: null,
  icon: 'fuel',
  digital: null,
  intervals: [{ from: 0, to: 10, word: 'Low', tone: 'red' }],
  shown: true,
  unavailable: 12,
  channel: 2,
  template: null,
  ...overrides,
});

const template = {
  id: 'template-1',
  name: 'Cold chain',
  units: 1,
  entries: [
    {
      id: 'entry-1',
      type: 'fuelLevel',
      name: 'Template tank',
      unit: 'L',
      calibration: [],
      min: null,
      max: null,
      validator: null,
      icon: 'fuel',
      digital: null,
      intervals: [],
      shown: true,
      unavailable: null,
      formulas: ['adc'],
      channel: null,
    },
  ],
} satisfies SensorTemplate;

const history: SensorSeries = {
  sensors: [
    { key: 'fuel-1', label: 'Tank', unit: 'L', type: 'fuelLevel', icon: 'fuel', digital: false },
    { key: 'ignition', label: 'Ignition', unit: '', type: 'ignition', icon: 'key', digital: true },
  ],
  points: [
    {
      at: '2026-01-01T00:00:00.000Z',
      position: null,
      values: { 'fuel-1': 10, ignition: 0 },
      params: {},
      alarms: [],
    },
    {
      at: '2026-01-01T00:01:00.000Z',
      position: null,
      values: { ignition: 1 },
      params: {},
      alarms: [],
    },
    {
      at: '2026-01-01T00:02:00.000Z',
      position: null,
      values: { 'fuel-1': 20, ignition: 0 },
      params: {},
      alarms: [],
    },
  ],
} satisfies SensorSeries;

const row = (title: string) => probe.rows.findLast((item) => item.title === title);
const field = (label: string) => probe.fields.findLast((item) => item.label === label);
const button = (label: string) => probe.buttons.findLast((item) => item.label === label);
const chips = (label: string) => probe.chips.findLast((item) => item.label === label);
const fetched = vi.fn<typeof fetch>();

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function mount() {
  let widget!: ReactTestRenderer;
  await act(async () => {
    widget = create(<SensorsScreen />);
  });
  await settle();
  await settle();
  return widget;
}

async function press(label: string) {
  await act(async () => {
    await button(label)?.onPress?.();
  });
  await settle();
}

async function type(label: string, value: string) {
  await act(async () => {
    field(label)?.onChangeText(value);
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  probe.unitId = 'unit-1';
  probe.platformOS = 'ios';
  probe.readerTimezone = null;
  probe.accessDenied = false;
  probe.accessFailure = false;
  probe.rows.length = 0;
  probe.fields.length = 0;
  probe.buttons.length = 0;
  probe.chips.length = 0;
  probe.refusals.length = 0;
  probe.requests.length = 0;
  probe.canWrite = true;
  probe.failures.clear();
  probe.sensors = [sensor()];
  probe.series = history;
  probe.seriesFor = null;
  probe.configFor = null;
  probe.saveFor = null;
  probe.saveFailure = null;
  probe.saveAnswer = null;
  probe.done.mockClear();
  probe.refused.mockClear();
  probe.lost.mockClear();
  vi.stubGlobal('fetch', fetched);
  fetched.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    probe.requests.push({
      method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      body,
    });
    const failure = method === 'GET' ? probe.failures.get(url.pathname) : undefined;
    if (failure) {
      failure.after -= 1;
      if (failure.after <= 0 || failure.after === Number.POSITIVE_INFINITY) {
        return Response.json(
          { error: `Protected read refused: ${failure.status}` },
          {
            status: failure.status,
          },
        );
      }
    }
    if (url.pathname === '/v1/users/allowed') {
      const allowed = probe.canWrite ? ['sensors.write'] : [];
      return Response.json({
        role: probe.canWrite ? 'operator' : 'viewer',
        actions: allowed,
        allowed,
      });
    }
    if (url.pathname === `/v1/vehicles/${probe.unitId}`)
      return Response.json({
        id: probe.unitId,
        name: probe.unitId === 'unit-1' ? 'Truck' : 'Trailer',
      });
    if (url.pathname === `/v1/vehicles/${probe.unitId}/sensors/config`) {
      return (
        probe.configFor?.(init) ??
        Response.json({ sensors: probe.sensors, template: null, parameters: [] })
      );
    }
    if (url.pathname === '/v1/sensor-templates') return Response.json({ templates: [template] });
    if (url.pathname === `/v1/vehicles/${probe.unitId}/sensors/series`) {
      return probe.seriesFor?.(url, init) ?? Response.json(probe.series);
    }
    if (method === 'PATCH' && probe.saveFor) return probe.saveFor(url, init);
    if (
      method === 'PATCH' &&
      url.pathname === `/v1/vehicles/${probe.unitId}/sensors/config/fuel-1`
    ) {
      if (probe.saveFailure instanceof Error) throw probe.saveFailure;
      if (probe.saveFailure) return probe.saveFailure;
      const original = probe.sensors.find((one) => one.id === 'fuel-1') as SensorDef;
      probe.saveAnswer = { ...original, calibration: structuredClone(body.calibration) };
      probe.sensors = probe.sensors.map((one) =>
        one.id === 'fuel-1' ? (probe.saveAnswer as SensorDef) : one,
      );
      return Response.json(probe.saveAnswer);
    }
    return Response.json({ error: `Unexpected ${method} ${url.pathname}` }, { status: 500 });
  });
});

describe('sensor history and definitions', () => {
  it('reads the selected window and every sensor, with a selector, gap, statistics and table', async () => {
    const widget = await mount();
    const seriesRead = probe.requests.find(({ path }) => path.endsWith('/sensors/series'));
    expect(seriesRead?.method).toBe('GET');
    expect(seriesRead?.query.from).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(seriesRead?.query.to).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(seriesRead?.query.every).toBeUndefined();
    expect(chips('Chart sensor')?.choices.map(({ label }) => label)).toEqual(['Tank', 'Ignition']);
    expect(row('Lowest')?.value).toBe('10 L');
    expect(row('Highest')?.value).toBe('20 L');
    expect(row('Average')?.value).toBe('15 L');
    expect(row('Missing values')?.value).toBe('1');
    expect(probe.rows.filter(({ value }) => value === 'Missing')).toHaveLength(1);
    expect(JSON.stringify(widget.toJSON())).toContain("install's chart series");
    expect(row('Type')?.value).toBe('Fuel level');
    expect(row('Formula')?.value).toBe('adc * 2');
    expect(row('Limits')?.value).toBe('0 to 100');
    expect(row('Unit')?.value).toBe('L');
    await act(async () => {
      chips('Chart sensor')?.onChoose('ignition');
    });
    expect(JSON.stringify(widget.toJSON())).toContain('Ignition');
    await act(async () => widget.unmount());
  });

  it('keeps exact returned values and distinguishes days and seconds in the reader timezone', async () => {
    probe.readerTimezone = 'Pacific/Auckland';
    probe.series = {
      ...history,
      sensors: [{ ...history.sensors[0]!, unit: 'gal' }],
      points: [
        { ...history.points[0]!, at: '2026-01-01T10:00:30.000Z', values: { 'fuel-1': 0.001 } },
        { ...history.points[1]!, at: '2026-01-01T11:00:15.000Z', values: { 'fuel-1': 12.345 } },
      ],
    };
    const widget = await mount();
    expect(
      row(`${dateTime('2026-01-01T10:00:30.000Z', probe.readerTimezone)} · 23:00:30`)?.value,
    ).toBe('0.001 gal');
    expect(
      row(`${dateTime('2026-01-01T11:00:15.000Z', probe.readerTimezone)} · 00:00:15`)?.value,
    ).toBe('12.345 gal');
    const read = probe.requests.find(({ path }) => path.endsWith('/sensors/series'));
    expect(JSON.stringify(widget.toJSON())).toContain(
      dateTime(read?.query.from ?? '', probe.readerTimezone),
    );
    expect(JSON.stringify(widget.toJSON())).toContain(
      timeSeconds(read?.query.to ?? '', probe.readerTimezone),
    );
    await act(async () => widget.unmount());
  });

  it('derives the initial label and window from the only distinct configured period', async () => {
    for (const key of ['sensorShortDays', 'sensorDays', 'sensorLongDays'] as const)
      vi.spyOn(LIMITS, key, 'get').mockReturnValue(1);
    const now = Date.parse('2026-01-08T00:00:00.000Z');
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const widget = await mount();
    expect(chips('History period')?.choices).toEqual([{ label: '24 hours', value: '1' }]);
    const read = probe.requests.find(({ path }) => path.endsWith('/sensors/series'));
    expect(read?.query.to).toBe(new Date(now).toISOString());
    expect(read?.query.from).toBe(new Date(now - 86_400_000).toISOString());
    await act(async () => widget.unmount());
    vi.restoreAllMocks();
  });

  it('names template provenance and gives a unit with no sensors its own state', async () => {
    probe.sensors = [sensor({ template: { id: template.id, name: template.name } })];
    let widget = await mount();
    expect(JSON.stringify(widget.toJSON())).toContain('Template Cold chain');
    await act(async () => widget.unmount());
    probe.sensors = [];
    probe.series = { ...history, sensors: [], points: [] };
    probe.rows.length = 0;
    widget = await mount();
    expect(JSON.stringify(widget.toJSON())).toContain('This unit has no sensors');
    expect(JSON.stringify(widget.toJSON())).toContain('no sensor history');
    await act(async () => widget.unmount());
  });

  it('aborts an obsolete history read and never shows its late answer', async () => {
    const stale = Promise.withResolvers<Response>();
    let read = 0;
    probe.seriesFor = (_url, init) => {
      read += 1;
      if (read > 1)
        return Response.json({
          ...history,
          sensors: [{ ...history.sensors[0]!, key: 'fresh', label: 'Fresh' }],
          points: [],
        });
      init?.signal?.addEventListener('abort', () =>
        stale.resolve(
          Response.json({
            ...history,
            sensors: [{ ...history.sensors[0]!, key: 'stale', label: 'Stale' }],
            points: [],
          }),
        ),
      );
      return stale.promise;
    };
    const widget = await mount();
    await act(async () => {
      chips('History period')?.onChoose('1');
    });
    await settle();
    await settle();
    expect(chips('Chart sensor')?.choices.map(({ label }) => label)).toEqual(['Fresh']);
    await act(async () => widget.unmount());
  });
});

const protectedReads = [
  { resource: 'unit', path: '/v1/vehicles/unit-1', secret: 'Truck' },
  { resource: 'config', path: '/v1/vehicles/unit-1/sensors/config', secret: 'adc * 2' },
  { resource: 'templates', path: '/v1/sensor-templates', secret: 'Template Cold chain' },
  { resource: 'series', path: '/v1/vehicles/unit-1/sensors/series', secret: '10 L' },
];

describe('protected sensor reads', () => {
  it.each(protectedReads)(
    'withdraws only the $resource answer on 403 but keeps it on 400',
    async (fixture) => {
      if (fixture.resource === 'templates')
        probe.sensors = [sensor({ template: { id: template.id, name: 'Config-provided name' } })];
      const widget = await mount();
      const visible = () => JSON.stringify(widget.toJSON());
      expect(visible()).toContain(fixture.secret);
      probe.failures.set(fixture.path, { after: Number.POSITIVE_INFINITY, status: 403 });
      await press('Refresh sensors');
      await act(async () => {
        await vi.waitFor(() => {
          expect(visible()).toContain('Your role does not allow this record.');
          expect(visible()).not.toContain(fixture.secret);
          if (fixture.resource === 'unit')
            expect(visible()).not.toContain('Edit calibration of Tank');
        });
      });
      if (fixture.resource === 'templates') expect(visible()).toContain('Config-provided name');
      probe.failures.delete(fixture.path);
      await press('Refresh sensors');
      await act(async () => {
        await vi.waitFor(() => {
          expect(visible()).toContain(fixture.secret);
          if (fixture.resource === 'unit') expect(visible()).toContain('Edit calibration of Tank');
        });
      });
      probe.accessFailure = false;
      probe.failures.delete(fixture.path);
      probe.failures.set(fixture.path, { after: 0, status: 400 });
      const warningCount = probe.refusals.length;
      await press('Refresh sensors');
      await vi.waitFor(() => {
        const visibleRows = fixture.secret;
        if (fixture.resource === 'templates' || fixture.resource === 'unit')
          expect(visible()).toContain(visibleRows);
        else expect(probe.rows.some((props) => props.value === visibleRows)).toBe(true);
        expect(probe.refusals.length).toBeGreaterThan(warningCount);
      });
      await act(async () => widget.unmount());
    },
  );

  it('withdraws every protected answer on 401 and still cleans up the session', async () => {
    probe.sensors = [sensor({ template: { id: template.id, name: template.name } })];
    const widget = await mount();
    const visible = () => JSON.stringify(widget.toJSON());
    for (const fixture of protectedReads) {
      expect(visible()).toContain(fixture.secret);
      probe.failures.set(fixture.path, { after: Number.POSITIVE_INFINITY, status: 401 });
    }
    await press('Refresh sensors');
    await vi.waitFor(() => expect(probe.lost).toHaveBeenCalledTimes(4));
    for (const fixture of protectedReads) expect(visible()).not.toContain(fixture.secret);
    await act(async () => widget.unmount());
  });

  it('routes a protected 401 through the session and keeps no local role decision', async () => {
    probe.failures.set('/v1/vehicles/unit-1', { after: 0, status: 401 });
    const widget = await mount();
    expect(probe.lost).toHaveBeenCalledTimes(1);
    await act(async () => widget.unmount());
  });
});

describe('calibration access and narrow writes', () => {
  it.each([
    ['system', sensor({ type: 'system', name: 'System voltage' }), 'System sensors are fixed'],
    [
      'template',
      sensor({ name: 'Template tank', template: { id: template.id, name: template.name } }),
      'templates are changed',
    ],
    ['unauthorized', sensor(), 'needs sensors.write'],
  ])('gives the %s fixture no edit control', async (_name, fixture, reason) => {
    probe.sensors = [fixture];
    probe.canWrite = _name !== 'unauthorized';
    await mount();
    expect(button(`Edit calibration of ${fixture.name}`)).toBeUndefined();
    expect(row('Calibration editing')?.value).toBe('Read only');
    expect(JSON.stringify(row('Calibration editing')?.subtitle)).toContain(reason);
    expect(probe.requests.every(({ method }) => method === 'GET')).toBe(true);
  });

  it('keeps an offline draft, but drops it on permission or unit withdrawal without a late resurrection', async () => {
    const widget = await mount();
    await press('Edit calibration of Tank');
    await type('Point 1 x', '-15');
    expect(field('Point 1 x')?.keyboard).toBe('numbers-and-punctuation');
    probe.failures.set('/v1/vehicles/unit-1/sensors/config', { after: 0, status: 400 });
    await press('Refresh sensors');
    expect(field('Point 1 x')?.value).toBe('-15');
    probe.accessFailure = true;
    await act(async () => widget.update(<SensorsScreen />));
    expect(JSON.stringify(widget.toJSON())).toContain('Offline');
    expect(field('Point 1 x')?.value).toBe('-15');
    probe.accessFailure = false;
    probe.accessDenied = true;
    await act(async () => widget.update(<SensorsScreen />));
    expect(JSON.stringify(widget.toJSON())).not.toContain('-15');
    probe.accessDenied = false;
    probe.accessFailure = false;
    probe.unitId = 'unit-2';
    probe.sensors = [sensor({ id: 'fuel-2', name: 'Reserve' })];
    await act(async () => widget.update(<SensorsScreen />));
    await settle();
    await settle();
    expect(JSON.stringify(widget.toJSON())).not.toContain('-15');
    expect(JSON.stringify(widget.toJSON())).toContain('Reserve');
    probe.fields.length = 0;
    probe.unitId = 'unit-1';
    probe.sensors = [sensor()];
    await act(async () => widget.update(<SensorsScreen />));
    await settle();
    await settle();
    expect(field('Point 1 x')).toBeUndefined();
    await act(async () => widget.unmount());
  });

  it('resumes an offline draft after access recovery and sends its signed finite points', async () => {
    const widget = await mount();
    await press('Edit calibration of Tank');
    await type('Point 1 x', '-15');
    probe.failures.set('/v1/vehicles/unit-1/sensors/config', { after: 0, status: 400 });
    await press('Refresh sensors');
    probe.accessFailure = true;
    await act(async () => widget.update(<SensorsScreen />));
    expect(button('Retry permission')).toBeDefined();
    await press('Retry permission');
    expect(JSON.stringify(widget.toJSON())).not.toContain('Offline');
    expect(field('Point 1 x')?.value).toBe('-15');
    probe.failures.delete('/v1/vehicles/unit-1/sensors/config');
    await press('Refresh sensors');
    await press('Save calibration');
    expect(probe.requests.find(({ method }) => method === 'PATCH')?.body).toEqual({
      calibration: [
        { x: -15, y: 1 },
        { x: 10, y: 21 },
      ],
    });
  });

  it('keeps a saved calibration and the warning when its immediate config refresh fails', async () => {
    const widget = await mount();
    await press('Edit calibration of Tank');
    await type('Point 1 x', '2.5');
    const path = '/v1/vehicles/unit-1/sensors/config';
    probe.failures.set(path, { after: Number.POSITIVE_INFINITY, status: 400 });
    await press('Save calibration');
    await vi.waitFor(() =>
      expect(JSON.stringify(probe.refusals)).toContain('The install could not be reached'),
    );
    expect(row('Calibration')?.value).toBe('(2.5, 1), (10, 21)');
    probe.failures.delete(path);
    probe.sensors = [sensor({ calibration: [{ x: 3.5, y: 4.5 }] })];
    await press('Refresh sensors');
    expect(row('Calibration')?.value).toBe('(3.5, 4.5)');
    await act(async () => widget.unmount());
  });

  it('requests signed numeric entry for Android calibration fields', async () => {
    probe.platformOS = 'android';
    const widget = await mount();
    await press('Edit calibration of Tank');
    for (const input of probe.fields) expect(input.keyboard).toBe('numeric');
    await type('Point 1 x', '-2.5');
    expect(row('New calibration')?.value).toBe('(-2.5, 1), (10, 21)');
    await act(async () => widget.unmount());
  });

  it('never lets a late A save close the newer B editor', async () => {
    const answer = Promise.withResolvers<Response>();
    probe.saveFor = () => answer.promise;
    probe.sensors = [sensor(), sensor({ id: 'fuel-2', name: 'Reserve' })];
    const widget = await mount();
    await press('Edit calibration of Tank');
    await type('Point 1 x', '2.5');
    await press('Save calibration');
    await press('Edit calibration of Reserve');
    await type('Point 1 x', '-3');
    answer.resolve(
      Response.json(
        sensor({
          calibration: [
            { x: 2.5, y: 1 },
            { x: 10, y: 21 },
          ],
        }),
      ),
    );
    await settle();
    await settle();
    expect(field('Point 1 x')?.value).toBe('-3');
    expect(row('New calibration')?.value).toBe('(-3, 1), (10, 21)');
    await act(async () => widget.unmount());
  });

  it('retires a save after its authoritative read without accepting an older response', async () => {
    const older = Promise.withResolvers<Response>();
    const newer = Promise.withResolvers<Response>();
    let reads = 0;
    probe.configFor = () => {
      reads += 1;
      return reads === 1
        ? Response.json({ sensors: [sensor()], template: null, parameters: [] })
        : reads === 2
          ? older.promise
          : newer.promise;
    };
    const widget = await mount();
    await press('Edit calibration of Tank');
    await type('Point 1 x', '6');
    await press('Refresh sensors');
    await press('Save calibration');
    expect(row('Calibration')?.value).toBe('(6, 1), (10, 21)');
    older.resolve(
      Response.json({
        sensors: [sensor({ calibration: [{ x: 60, y: 60 }] })],
        template: null,
        parameters: [],
      }),
    );
    await settle();
    expect(row('Calibration')?.value).toBe('(6, 1), (10, 21)');
    newer.resolve(
      Response.json({
        sensors: [sensor({ calibration: [{ x: 70, y: 70 }] })],
        template: null,
        parameters: [],
      }),
    );
    await settle();
    await settle();
    expect(row('Calibration')?.value).toBe('(70, 70)');
    probe.configFor = null;
    probe.sensors = [
      sensor({
        calibration: [
          { x: 8, y: 9 },
          { x: 10, y: 11 },
        ],
      }),
    ];
    await press('Refresh sensors');
    expect(row('Calibration')?.value).toBe('(8, 9), (10, 11)');
    await act(async () => widget.unmount());
  });

  it('never accepts a late older save after the newer override is retired', async () => {
    const older = Promise.withResolvers<Response>();
    let writes = 0;
    probe.saveFor = () => {
      const body = probe.requests.filter(({ method }) => method === 'PATCH').at(-1)
        ?.body as SensorDef;
      const answer = sensor({ calibration: body.calibration });
      if (++writes === 1) return older.promise;
      probe.sensors = [answer];
      return Response.json(answer);
    };
    const widget = await mount();
    await press('Edit calibration of Tank');
    await type('Point 1 x', '6');
    await press('Save calibration');
    await press('Cancel');
    await press('Edit calibration of Tank');
    await type('Point 1 x', '7');
    await press('Save calibration');
    await press('Refresh sensors');
    expect(row('Calibration')?.value).toBe('(7, 1), (10, 21)');
    older.resolve(
      Response.json(
        sensor({
          calibration: [
            { x: 6, y: 1 },
            { x: 10, y: 21 },
          ],
        }),
      ),
    );
    await settle();
    await settle();
    expect(row('Calibration')?.value).toBe('(7, 1), (10, 21)');
    await act(async () => widget.unmount());
  });

  it('refreshes series after save and cannot resurrect locally saved calibration after a later 403', async () => {
    let histories = 0;
    probe.seriesFor = () => {
      histories += 1;
      return Response.json({
        ...history,
        sensors: [{ ...history.sensors[0]!, unit: 'gal' }],
        points: [{ ...history.points[0]!, values: { 'fuel-1': histories === 1 ? 20 : 22.25 } }],
      });
    };
    const widget = await mount();
    await press('Edit calibration of Tank');
    await type('Point 1 x', '2.5');
    await press('Save calibration');
    expect(histories).toBeGreaterThanOrEqual(2);
    await settle();
    await settle();
    expect(JSON.stringify(widget.toJSON())).toContain('22.25 gal');
    expect(row('Calibration')?.value).toBe('(2.5, 1), (10, 21)');
    probe.failures.set('/v1/vehicles/unit-1/sensors/config', {
      after: Number.POSITIVE_INFINITY,
      status: 403,
    });
    await press('Refresh sensors');
    await vi.waitFor(() =>
      expect(JSON.stringify(widget.toJSON())).toContain('Your role does not allow this record.'),
    );
    expect(JSON.stringify(widget.toJSON())).not.toContain('adc * 2');
    expect(JSON.stringify(widget.toJSON())).not.toContain('(2.5, 1), (10, 21)');
    probe.failures.delete('/v1/vehicles/unit-1/sensors/config');
    probe.sensors = [sensor()];
    await press('Refresh sensors');
    expect(row('Calibration')?.value).toBe('(0, 1), (10, 21)');
    await act(async () => widget.unmount());
  });

  it('sends exactly calibration points and retains every other returned sensor field', async () => {
    const widget = await mount();
    await press('Edit calibration of Tank');
    expect(row('Current calibration')?.value).toBe('(0, 1), (10, 21)');
    await type('Point 1 x', '2.5');
    expect(field('Point 1 x')?.keyboard).toBe('numbers-and-punctuation');
    expect(row('New calibration')?.value).toBe('(2.5, 1), (10, 21)');
    await press('Save calibration');
    const writes = probe.requests.filter(({ method }) => method !== 'GET');
    expect(writes).toEqual([
      expect.objectContaining({
        method: 'PATCH',
        path: '/v1/vehicles/unit-1/sensors/config/fuel-1',
      }),
    ]);
    expect(writes[0]?.body).toEqual({
      calibration: [
        { x: 2.5, y: 1 },
        { x: 10, y: 21 },
      ],
    });
    expect(Object.keys(writes[0]?.body as object)).toEqual(['calibration']);
    const { calibration: _before, ...retained } = sensor();
    const { calibration: _after, ...answerRetained } = probe.saveAnswer as SensorDef;
    expect(answerRetained).toEqual(retained);
    expect(row('Calibration')?.value).toBe('(2.5, 1), (10, 21)');
    await act(async () => widget.unmount());
  });

  it.each([
    ['400', Response.json({ error: 'Calibration crosses another point.' }, { status: 400 })],
    ['403', Response.json({ error: 'Sensors are locked for this unit.' }, { status: 403 })],
    ['offline', new TypeError('offline')],
  ])('shows a direct %s failure and preserves edited points', async (_name, failure) => {
    probe.saveFailure = failure;
    await mount();
    await press('Edit calibration of Tank');
    await type('Point 1 x', '7.25');
    await press('Save calibration');
    expect(field('Point 1 x')?.value).toBe('7.25');
    expect(row('New calibration')?.value).toBe('(7.25, 1), (10, 21)');
    if (failure instanceof Response) {
      const reason =
        failure.status === 400
          ? 'Calibration crosses another point.'
          : 'Sensors are locked for this unit.';
      expect(JSON.stringify(probe.refusals)).toContain(reason);
    } else expect(JSON.stringify(probe.refusals)).toContain('Cannot reach');
    expect(probe.refused).toHaveBeenCalled();
    expect(probe.done).not.toHaveBeenCalled();
    expect(probe.requests.filter(({ method }) => method !== 'GET')).toHaveLength(1);
  });

  it('refuses non-finite edits locally and makes no create, delete, reorder, detach, preview or template write', async () => {
    await mount();
    await press('Edit calibration of Tank');
    await type('Point 1 x', 'Infinity');
    expect(button('Save calibration')?.disabled).toBe(true);
    expect(JSON.stringify(probe.refusals)).toContain('must be a finite number');
    await press('Save calibration');
    expect(probe.requests.every(({ method }) => method === 'GET')).toBe(true);
    expect(probe.requests.some(({ path }) => /order|detach|preview/.test(path))).toBe(false);
    expect(
      probe.requests
        .filter(({ path }) => path === '/v1/sensor-templates')
        .every(({ method }) => method === 'GET'),
    ).toBe(true);
  });
});
