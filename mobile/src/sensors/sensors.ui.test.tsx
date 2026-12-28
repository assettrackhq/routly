// The route file and real API hooks run against a scripted install. Only native controls are light.
import type { ComponentProps, ReactNode } from 'react';
import { useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SensorDef, SensorSeries, SensorTemplate } from '@/api/schema';
import SensorsScreen from '../../app/(app)/(fleet)/unit/[id]/sensors';

const probe = vi.hoisted(() => ({
  rows: [] as Array<ComponentProps<typeof import('@/ui')['ListRow']>>,
  fields: [] as Array<ComponentProps<typeof import('@/ui')['RowField']>>,
  buttons: [] as Array<ComponentProps<typeof import('@/ui')['Button']>>,
  chips: [] as Array<ComponentProps<typeof import('@/ui')['Chips']>>,
  refusals: [] as ReactNode[],
  requests: [] as { method: string; path: string; query: Record<string, string>; body?: unknown }[],
  canWrite: true,
  sensors: [] as SensorDef[],
  series: null as SensorSeries | null,
  seriesFor: null as ((url: URL, init?: RequestInit) => Response | Promise<Response>) | null,
  saveFailure: null as Response | Error | null,
  saveAnswer: null as SensorDef | null,
  refused: vi.fn(),
  done: vi.fn(),
  lost: vi.fn(),
}));

type Children = { children?: ReactNode };
vi.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: 'unit-1' }),
  useFocusEffect: (effect: () => undefined | (() => void)) => {
    useEffect(() => effect(), [effect]);
  },
  Stack: { Screen: () => null },
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({ base: 'https://fleet.test', lost: probe.lost, measurement: undefined }),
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
  probe.rows.length = 0;
  probe.fields.length = 0;
  probe.buttons.length = 0;
  probe.chips.length = 0;
  probe.refusals.length = 0;
  probe.requests.length = 0;
  probe.canWrite = true;
  probe.sensors = [sensor()];
  probe.series = history;
  probe.seriesFor = null;
  probe.saveFailure = null;
  probe.saveAnswer = null;
  probe.done.mockClear();
  probe.refused.mockClear();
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
    if (url.pathname === '/v1/users/allowed') {
      const allowed = probe.canWrite ? ['sensors.write'] : [];
      return Response.json({
        role: probe.canWrite ? 'operator' : 'viewer',
        actions: allowed,
        allowed,
      });
    }
    if (url.pathname === '/v1/vehicles/unit-1')
      return Response.json({ id: 'unit-1', name: 'Truck' });
    if (url.pathname === '/v1/vehicles/unit-1/sensors/config') {
      return Response.json({ sensors: probe.sensors, template: null, parameters: [] });
    }
    if (url.pathname === '/v1/sensor-templates') return Response.json({ templates: [template] });
    if (url.pathname === '/v1/vehicles/unit-1/sensors/series') {
      return probe.seriesFor?.(url, init) ?? Response.json(probe.series);
    }
    if (method === 'PATCH' && url.pathname === '/v1/vehicles/unit-1/sensors/config/fuel-1') {
      if (probe.saveFailure instanceof Error) throw probe.saveFailure;
      if (probe.saveFailure) return probe.saveFailure;
      const original = probe.sensors.find((one) => one.id === 'fuel-1') as SensorDef;
      probe.saveAnswer = { ...original, calibration: structuredClone(body.calibration) };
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

  it('sends exactly calibration points and retains every other returned sensor field', async () => {
    const widget = await mount();
    await press('Edit calibration of Tank');
    expect(row('Current calibration')?.value).toBe('(0, 1), (10, 21)');
    await type('Point 1 x', '2.5');
    expect(field('Point 1 x')?.keyboard).toBe('decimal-pad');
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
