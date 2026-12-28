// Fleet map and list interaction regressions: shared filtering/selection, cluster sheets with
// accessible entries, follow taps, Fit interruption, no-position rows, and stale refresh retention.
import { createElement, type ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureUnit } from '@/api/navigation.fixture';
import type { Unit } from '@/api/schema';
import Fleet from '../../app/(app)/(fleet)/index';

type MapProps = {
  units?: Unit[];
  selectedId?: string | null;
  followId?: string | null;
  onSelect?: (id: string) => void;
  onCluster?: (ids: string[]) => void;
  onFit?: () => void;
};
type RowProps = { unit: Unit; chosen?: boolean; onPress?: () => void };

const probe = vi.hoisted(() => ({
  allowed: [] as string[],
  maps: [] as MapProps[],
  rows: [] as RowProps[],
  sections: [] as Array<{ title: string; data: Unit[] }>,
  chips: [] as Array<{
    label?: string;
    choices: Array<{ value: string; label: string }>;
    chosen: string | null;
    onChoose: (value: string | null) => void;
  }>,
  screenOptions: [] as Array<Record<string, unknown>>,
  push: vi.fn(),
  fleet: {
    data: null as unknown,
    error: null as string | null,
    cause: null as unknown,
    loading: false,
    pending: false,
    reload: () => {},
  },
  zones: {
    data: { zones: [] },
    error: null as string | null,
    cause: null as unknown,
    loading: false,
    pending: false,
    reload: () => {},
  },
}));
type Children = { children?: ReactNode };
type Reading = {
  data: unknown;
  error: string | null;
  cause: unknown;
  loading: boolean;
  pending: boolean;
  reload: () => void;
};
const reading = (overrides: Partial<Reading> = {}): Reading => ({
  data: null,
  error: null,
  cause: null,
  loading: false,
  pending: false,
  reload: vi.fn(),
  ...overrides,
});

vi.mock('@/api/hooks', () => ({
  useLoad: (path: string) => (path === '/v1/zones' ? probe.zones : reading()),
  usePoll: (path: string) => (path === '/v1/vehicles' ? probe.fleet : reading()),
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({
    measurement: { distance: 'km', speed: 'kmh', volume: 'l', temperature: 'c' },
  }),
}));
vi.mock('@/api/access', () => ({
  useAccess: () => ({
    loading: false,
    error: null,
    answer: { role: 'viewer', allowed: probe.allowed, actions: probe.allowed },
    can: (action: string) => probe.allowed.includes(action),
  }),
  accessDecision: () => ({ state: 'denied', message: null }),
}));
vi.mock('expo-router', () => ({
  Stack: {
    Screen: ({ options }: { options?: Record<string, unknown> }) => {
      if (options) probe.screenOptions.push(options);
      return null;
    },
  },
  router: { push: probe.push },
}));
vi.mock('@/flows/go', () => ({
  go: (href: unknown) => () => probe.push(href),
}));
vi.mock('@/lib/pull', () => ({
  usePull: () => ({ pulling: false, pull: vi.fn() }),
}));
vi.mock('@/theme', () => ({
  GUTTER: 16,
  LIFT: {},
  RADIUS: { lg: 10 },
  SPACE: { xs: 4, sm: 8, md: 12, lg: 16, xxl: 32 },
  useTheme: () => ({ c: { card: '#fff' } }),
}));
vi.mock('@/map', () => ({
  FleetMap: (props: MapProps) => {
    probe.maps.push(props);
    const names = props.units?.map((unit) => unit.name).join(', ') ?? '';
    return <div>{['map', names].join(' ')}</div>;
  },
}));
vi.mock('@/media', () => ({
  UnitTile: ({ unit }: { unit: Unit }) => <div>{unit.name}</div>,
}));
vi.mock('react-native', () => ({
  View: ({ children }: Children) => <div>{children}</div>,
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
    accessibilityRole,
    accessibilityState,
  }: {
    children?: ReactNode | ((state: { pressed: boolean }) => ReactNode);
    onPress?: () => void;
    accessibilityLabel?: string;
    accessibilityRole?: string;
    accessibilityState?: unknown;
  }) =>
    createElement(
      'button',
      {
        type: 'button',
        accessibilityLabel,
        accessibilityRole,
        accessibilityState,
        onClick: onPress,
      },
      typeof children === 'function' ? children({ pressed: false }) : (children ?? null),
    ),
  Modal: ({ children, visible }: Children & { visible?: boolean }) =>
    visible ? <div role="dialog">{children}</div> : null,
  ScrollView: ({ children }: Children) => <div>{children}</div>,
  RefreshControl: () => null,
  SectionList: ({
    sections = [],
    renderItem,
    renderSectionHeader,
    ListHeaderComponent,
    ListEmptyComponent,
  }: {
    sections?: Array<{ key: string; title: string; data: Unit[] }>;
    renderItem?: (input: { item: Unit; index: number; section: unknown }) => ReactNode;
    renderSectionHeader?: (input: {
      section: { key: string; title: string; data: Unit[] };
    }) => ReactNode;
    ListHeaderComponent?: ReactNode;
    ListEmptyComponent?: ReactNode;
  }) => {
    probe.sections.splice(
      0,
      probe.sections.length,
      ...sections.map((section) => ({ title: section.title, data: section.data })),
    );
    return (
      <div>
        {ListHeaderComponent}
        {sections.length > 0
          ? sections.map((section) => (
              <div key={section.key}>
                {renderSectionHeader?.({ section })}
                {section.data.map((item, index) => (
                  <div key={item.id}>{renderItem?.({ item, index, section })}</div>
                ))}
              </div>
            ))
          : ListEmptyComponent}
      </div>
    );
  },
  FlatList: ({
    data = [],
    renderItem,
    ListHeaderComponent,
    ListEmptyComponent,
  }: {
    data?: Unit[];
    renderItem?: (input: { item: Unit; index: number }) => ReactNode;
    ListHeaderComponent?: ReactNode;
    ListEmptyComponent?: ReactNode;
  }) => (
    <div>
      {ListHeaderComponent}
      {data.length > 0
        ? data.map((item, index) => <div key={item.id}>{renderItem?.({ item, index })}</div>)
        : ListEmptyComponent}
    </div>
  ),
  useWindowDimensions: () => ({ height: 800, width: 390, fontScale: 1 }),
}));
vi.mock('@/ui', () => ({
  Busy: ({ label }: { label: string }) => <span>{label}</span>,
  Chips: (props: {
    label?: string;
    choices: Array<{ value: string; label: string }>;
    chosen: string | null;
    onChoose: (value: string | null) => void;
  }) => {
    probe.chips.push(props);
    return <div>{props.choices.map((choice) => choice.label).join(' ')}</div>;
  },
  Empty: ({ children }: Children) => <div>{children}</div>,
  Glass: ({ children }: Children) => <div>{children}</div>,
  Icon: () => null,
  MenuLink: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  orderedUnits: (units: Unit[]) => [...units],
  Refusal: ({ children }: Children) => <aside>{children}</aside>,
  RowDivider: () => null,
  Segments: ({ choices }: { choices: Array<{ label: string }> }) => (
    <div>{choices.map((choice) => choice.label).join(' ')}</div>
  ),
  Tap: ({ label, onPress, children }: Children & { label?: string; onPress?: () => void }) =>
    createElement(
      'button',
      { type: 'button', accessibilityLabel: label, onClick: onPress },
      children ?? null,
    ),
  TownsCredit: () => null,
  Txt: ({ children }: Children) => <span>{children}</span>,
  UnitRow: (props: RowProps) => {
    probe.rows.push(props);
    const label = props.unit.plate ? `${props.unit.name} · ${props.unit.plate}` : props.unit.name;
    return props.onPress ? (
      createElement(
        'button',
        {
          type: 'button',
          accessibilityRole: 'button',
          accessibilityLabel: label,
          'data-cluster-entry': 'true',
          onClick: props.onPress,
        },
        props.unit.name,
      )
    ) : (
      <span data-row={props.unit.id}>{props.unit.name}</span>
    );
  },
  unitMatches: (unit: Unit, needle: string) =>
    [unit.name, unit.plate, unit.model].some((field) =>
      (field ?? '').toLowerCase().includes(needle),
    ),
}));

const when = '2026-12-25T05:59:00.000Z';
const moving = (): Unit => ({
  ...fixtureUnit(1),
  id: 'u1',
  name: 'Van 1',
  plate: 'CI-1',
  status: 'moving',
  connected: true,
  fix: true,
  lastSeenAt: when,
});
const offline = (): Unit => ({
  ...fixtureUnit(2),
  id: 'u2',
  name: 'Truck 2',
  plate: 'CI-2',
  model: 'Hauler',
  status: 'offline',
  connected: false,
  fix: true,
  lastSeenAt: when,
});
const noPosition = (): Unit => ({
  ...fixtureUnit(3),
  id: 'u3',
  name: 'Van 3',
  plate: 'CI-3',
  status: 'stopped',
  connected: false,
  fix: false,
  lastSeenAt: when,
  position: { ...fixtureUnit(3).position, latitude: 57.7, longitude: 12 },
});

const currentMap = () => probe.maps.at(-1);
const latestRow = (id: string) => probe.rows.findLast((row) => row.unit.id === id);
const button = (widget: ReactTestRenderer, label: string) =>
  widget.root.find((node) => node.type === 'button' && node.props.accessibilityLabel === label);

beforeEach(() => {
  probe.allowed = [];
  probe.maps.length = 0;
  probe.rows.length = 0;
  probe.sections.length = 0;
  probe.chips.length = 0;
  probe.screenOptions.length = 0;
  probe.fleet = reading({ data: { vehicles: [moving(), offline(), noPosition()] } });
  probe.push.mockReset();
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

describe('Fleet map and list share the displayed set and selection', () => {
  it('counts and lists a unit without a position in the same filtered map and list set', async () => {
    let widget!: ReactTestRenderer;
    await act(async () => {
      widget = create(<Fleet />);
    });
    expect(JSON.stringify(widget.toJSON())).toContain('Van 3');
    expect(probe.chips.at(-1)?.choices).toEqual([
      { value: 'moving', label: 'Moving 1' },
      { value: 'idle', label: 'Idle 0' },
      { value: 'stopped', label: 'Parked 1' },
      { value: 'offline', label: 'Offline 1' },
    ]);
    expect(probe.maps.at(-1)?.units?.map((unit) => unit.id)).toEqual(['u1', 'u2', 'u3']);
    expect(probe.rows.map((row) => row.unit.id)).toEqual(['u1', 'u3', 'u2']);
    expect(latestRow('u3')?.unit.fix).toBe(false);

    act(() => probe.chips.at(-1)?.onChoose('stopped'));
    expect(probe.maps.at(-1)?.units?.map((unit) => unit.id)).toEqual(['u3']);
    expect(probe.sections.flatMap((section) => section.data).map((unit) => unit.id)).toEqual([
      'u3',
    ]);
    await act(async () => widget.unmount());
  });

  it('selects the same unit from map or list without opening Live or Track', async () => {
    let widget!: ReactTestRenderer;
    await act(async () => {
      widget = create(<Fleet />);
    });
    await act(async () => currentMap()?.onSelect?.('u1'));
    expect(currentMap()?.selectedId).toBe('u1');
    expect(latestRow('u1')?.chosen).toBe(true);
    expect(latestRow('u2')?.chosen).toBe(false);
    expect(probe.push).not.toHaveBeenCalled();

    await act(async () => button(widget, 'Truck 2').props.onClick?.());
    expect(currentMap()?.selectedId).toBe('u2');
    expect(latestRow('u2')?.chosen).toBe(true);
    expect(latestRow('u1')?.chosen).toBe(false);
    expect(probe.push.mock.calls.map(([href]) => href)).not.toEqual(
      expect.arrayContaining([{ pathname: '/unit/[id]/live' }]),
    );
    expect(probe.push.mock.calls.some(([href]) => String(href?.pathname).includes('/live'))).toBe(
      false,
    );
    expect(probe.push.mock.calls.some(([href]) => String(href?.pathname).includes('/track'))).toBe(
      false,
    );
    await act(async () => widget.unmount());
  });
});

describe('cluster member sheet', () => {
  it('lists each clustered unit as an accessible entry and opens the chosen unit', async () => {
    let widget!: ReactTestRenderer;
    await act(async () => {
      widget = create(<Fleet />);
    });
    await act(async () => currentMap()?.onCluster?.(['u1', 'u2']));
    const entries = widget.root.findAll(
      (node) => node.type === 'button' && node.props['data-cluster-entry'] === 'true',
    );
    expect(entries.map((entry) => entry.props.accessibilityLabel)).toEqual([
      'Van 1 · CI-1',
      'Truck 2 · CI-2',
    ]);
    expect(entries.map((entry) => entry.props.accessibilityRole)).toEqual(['button', 'button']);
    expect(JSON.stringify(widget.toJSON())).toContain('Units together here');
    expect(JSON.stringify(widget.toJSON())).toContain('Close cluster');

    await act(async () => entries[0]?.props.onClick?.());
    expect(probe.push).toHaveBeenCalledExactlyOnceWith({
      pathname: '/unit/[id]',
      params: { id: 'u1' },
    });
    expect(currentMap()?.selectedId).toBe('u1');
    expect(JSON.stringify(widget.toJSON())).not.toContain('Units together here');
    await act(async () => widget.unmount());
  });

  it('closes the cluster when its last displayed member is filtered out and keeps it closed', async () => {
    let widget!: ReactTestRenderer;
    await act(async () => {
      widget = create(<Fleet />);
    });
    await act(async () => currentMap()?.onCluster?.(['u1', 'u2']));
    expect(JSON.stringify(widget.toJSON())).toContain('Units together here');

    await act(async () => probe.chips.at(-1)?.onChoose('stopped'));
    expect(JSON.stringify(widget.toJSON())).not.toContain('Units together here');

    await act(async () => probe.chips.at(-1)?.onChoose(null));
    expect(JSON.stringify(widget.toJSON())).not.toContain('Units together here');
    await act(async () => widget.unmount());
  });
});

describe('following and Fit', () => {
  it('starts and stops following only on a tap and moves the camera only while following', async () => {
    let widget!: ReactTestRenderer;
    await act(async () => {
      widget = create(<Fleet />);
    });
    expect(currentMap()?.followId).toBeNull();
    await act(async () => currentMap()?.onSelect?.('u1'));
    expect(currentMap()?.followId).toBeNull();

    await act(async () => button(widget, 'Follow Van 1').props.onClick?.());
    expect(currentMap()?.followId).toBe('u1');

    await act(async () => currentMap()?.onSelect?.('u2'));
    expect(currentMap()?.selectedId).toBe('u2');
    expect(currentMap()?.followId).toBeNull();

    await act(async () => currentMap()?.onSelect?.('u1'));
    expect(currentMap()?.followId).toBeNull();
    await act(async () => button(widget, 'Follow Van 1').props.onClick?.());
    expect(currentMap()?.followId).toBe('u1');
    await act(async () => button(widget, 'Stop following Van 1').props.onClick?.());
    expect(currentMap()?.followId).toBeNull();

    await act(async () => button(widget, 'Follow Van 1').props.onClick?.());
    await act(async () => currentMap()?.onFit?.());
    expect(currentMap()?.followId).toBeNull();
    expect(button(widget, 'Follow Van 1')).toBeDefined();
    await act(async () => widget.unmount());
  });

  it('stops following when the followed unit leaves the filter and does not resume when it returns', async () => {
    let widget!: ReactTestRenderer;
    await act(async () => {
      widget = create(<Fleet />);
    });
    await act(async () => currentMap()?.onSelect?.('u1'));
    await act(async () => button(widget, 'Follow Van 1').props.onClick?.());
    expect(currentMap()?.followId).toBe('u1');

    await act(async () => probe.chips.at(-1)?.onChoose('offline'));
    expect(currentMap()?.followId).toBeNull();

    await act(async () => probe.chips.at(-1)?.onChoose(null));
    expect(currentMap()?.followId).toBeNull();
    expect(button(widget, 'Follow Van 1')).toBeDefined();
    expect(
      widget.root.findAll(
        (node) =>
          node.type === 'button' && node.props.accessibilityLabel === 'Stop following Van 1',
      ),
    ).toHaveLength(0);
    await act(async () => widget.unmount());
  });
});

describe('failed refresh', () => {
  it('retains the last positions in map and list and marks the fleet old', async () => {
    probe.fleet = reading({
      data: { vehicles: [moving(), offline()] },
      error: 'The install could not be reached.',
    });
    let widget!: ReactTestRenderer;
    await act(async () => {
      widget = create(<Fleet />);
    });
    const markup = JSON.stringify(widget.toJSON());
    expect(markup).toContain('The install could not be reached.');
    expect(markup).toContain('Showing the last fleet.');
    expect(probe.maps.at(-1)?.units?.map((unit) => unit.id)).toEqual(['u1', 'u2']);
    expect(probe.rows.map((row) => row.unit.id)).toEqual(['u1', 'u2']);
    await act(async () => widget.unmount());
  });
});
