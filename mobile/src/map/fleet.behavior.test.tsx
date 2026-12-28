// Fleet map marker drawing, cluster handling, and follow-camera behavior without native code.
import type { CameraRef, MapRef } from '@maplibre/maplibre-react-native';
import { forwardRef, type ReactNode, useImperativeHandle } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureUnit } from '@/api/navigation.fixture';
import type { Unit } from '@/api/schema';
import { LIMITS } from '@/config/limits';

type Drawn = {
  features: Array<{
    properties: Record<string, unknown>;
    geometry: { coordinates: number[] };
  }>;
};
type Ease = { center: [number, number]; zoom?: number; duration?: number };

const probe = vi.hoisted(() => ({
  data: undefined as Drawn | undefined,
  seats: [] as number[][],
  press: undefined as
    | ((press: { point: [number, number]; lngLat: [number, number] }) => Promise<void> | void)
    | undefined,
  ready: undefined as (() => void) | undefined,
  eases: [] as Ease[],
  query: vi.fn(),
  expansion: vi.fn(),
  leaves: vi.fn(),
  selected: [] as string[],
  clusters: [] as string[][],
}));

vi.mock('@maplibre/maplibre-react-native', () => ({
  GeoJSONSource: forwardRef(
    (props: { data?: Drawn; children?: ReactNode }, ref: React.Ref<unknown>) => {
      probe.data = props.data;
      useImperativeHandle(
        ref,
        () => ({
          getClusterExpansionZoom: probe.expansion,
          getClusterLeaves: probe.leaves,
        }),
        [],
      );
      return <div>{props.children}</div>;
    },
  ),
  Layer: () => null,
}));
vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  StyleSheet: { hairlineWidth: 0.5 },
}));
vi.mock('@/theme', () => ({
  FIXED: { ink: '#111111' },
  toneColor: () => '#007aff',
  useTheme: () => ({
    c: {
      card: '#ffffff',
      foreground: '#111111',
      success: '#34c759',
      info: '#007aff',
    },
  }),
}));
vi.mock('./style', () => ({ hostedMapOffline: () => false }));
vi.mock('./zones', () => ({ ZoneLayer: () => null }));
vi.mock('./frame', () => ({
  Frame: ({
    children,
    seats,
    mapRef,
    cameraRef,
    onPress,
    onReady,
  }: {
    children?: ReactNode;
    seats?: number[][];
    mapRef?: { current: unknown };
    cameraRef?: { current: unknown };
    onPress?: (press: { point: [number, number]; lngLat: [number, number] }) => void;
    onReady?: () => void;
  }) => {
    probe.seats = seats ?? [];
    if (mapRef) mapRef.current = { queryRenderedFeatures: probe.query } satisfies Partial<MapRef>;
    if (cameraRef)
      cameraRef.current = {
        easeTo: (options: Ease) => probe.eases.push(options),
      } satisfies Partial<CameraRef>;
    probe.press = onPress;
    probe.ready = onReady;
    return <div>{children}</div>;
  },
}));

const leaf = (id: string): GeoJSON.Feature => ({
  type: 'Feature',
  properties: { id },
  geometry: { type: 'Point', coordinates: [12, 57.7] },
});

const located = (index: number, overrides: Partial<Unit> = {}): Unit => ({
  ...fixtureUnit(index),
  ...overrides,
});

async function render(props: Parameters<typeof FleetMap>[0]): Promise<ReactTestRenderer> {
  let widget!: ReactTestRenderer;
  await act(async () => {
    widget = create(<FleetMap {...props} />);
  });
  return widget;
}

async function press(point: [number, number], lngLat: [number, number]) {
  await act(async () => probe.press?.({ point, lngLat }));
}

beforeEach(() => {
  probe.data = undefined;
  probe.seats.length = 0;
  probe.press = undefined;
  probe.ready = undefined;
  probe.eases.length = 0;
  probe.selected.length = 0;
  probe.clusters.length = 0;
  probe.query.mockReset();
  probe.expansion.mockReset();
  probe.leaves.mockReset();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

import { FleetMap } from './fleet';

describe('fleet markers without positions', () => {
  it('draws only located and offline units, never a missing fix at zero coordinates', async () => {
    const unit = located(1, { id: 'u1', name: 'Van 1' });
    const offline = located(2, {
      id: 'u2',
      status: 'offline',
      lastSeenAt: '2026-12-25T04:00:00.000Z',
    });
    const noFix = located(3, { id: 'u3', fix: false });
    const never = located(4, {
      id: 'u4',
      lastSeenAt: null,
      position: { latitude: 0, longitude: 0, speed: 0, direction: 0, satellites: 0 },
    });
    const zero = located(5, {
      id: 'u5',
      position: { latitude: 0, longitude: 0, speed: 0, direction: 0, satellites: 12 },
    });
    const widget = await render({
      units: [unit, offline, noFix, never, zero],
      selectedId: 'u1',
    });
    const features = probe.data?.features ?? [];
    expect(features.map((feature) => feature.properties.id)).toEqual(['u1', 'u2']);
    expect(features.map((feature) => feature.geometry.coordinates)).not.toContainEqual([0, 0]);
    expect(features.find((feature) => feature.properties.id === 'u1')?.properties.size).toBe(10);
    expect(features.find((feature) => feature.properties.id === 'u2')?.properties.size).toBe(7);
    expect(probe.seats).toEqual([
      [unit.position.longitude, unit.position.latitude],
      [offline.position.longitude, offline.position.latitude],
    ]);
    await act(async () => widget.unmount());
  });
});

describe('fleet map presses', () => {
  it('selects a unit marker without opening another flow', async () => {
    const unit = located(1, { id: 'u1' });
    probe.query.mockResolvedValue([{ properties: { id: 'u1', colour: '#fff' } }]);
    const widget = await render({
      units: [unit],
      onSelect: (id) => probe.selected.push(id),
    });
    await press([20, 20], [unit.position.longitude, unit.position.latitude]);
    expect(probe.selected).toEqual(['u1']);
    expect(probe.clusters).toEqual([]);
    expect(probe.eases).toEqual([]);
    await act(async () => widget.unmount());
  });

  it('zooms to a cluster when its expansion stays inside the spread limit', async () => {
    const unit = located(1, { id: 'u1' });
    probe.query.mockResolvedValue([{ properties: { cluster_id: 9, point_count: 2 } }]);
    probe.expansion.mockResolvedValue(12);
    const widget = await render({
      units: [unit, located(2, { id: 'u2' })],
      onCluster: (ids) => probe.clusters.push(ids),
    });
    await press([20, 20], [12.01, 57.71]);
    expect(probe.eases).toEqual([{ center: [12.01, 57.71], zoom: 12, duration: 350 }]);
    expect(probe.clusters).toEqual([]);
    expect(probe.leaves).not.toHaveBeenCalled();
    await act(async () => widget.unmount());
  });

  it('lists every member when the cluster cannot be separated without losing a short page', async () => {
    const unit = located(1, { id: 'u1' });
    probe.query.mockResolvedValue([{ properties: { cluster_id: 9, point_count: 3 } }]);
    probe.expansion.mockResolvedValue(18);
    probe.leaves.mockImplementation(async (_clusterId: number, _limit: number, offset: number) =>
      offset === 0 ? [leaf('u1'), leaf('u2')] : offset === 2 ? [leaf('u3')] : [],
    );
    const widget = await render({
      units: [unit, located(2, { id: 'u2' }), located(3, { id: 'u3' })],
      onCluster: (ids) => probe.clusters.push(ids),
    });
    await press([20, 20], [12.01, 57.71]);
    expect(probe.leaves.mock.calls).toEqual([
      [9, 3, 0],
      [9, 1, 2],
    ]);
    expect(probe.clusters).toEqual([['u1', 'u2', 'u3']]);
    expect(probe.eases).toEqual([]);
    await act(async () => widget.unmount());
  });

  it('lists the members when the native source cannot report an expansion zoom', async () => {
    probe.query.mockResolvedValue([{ properties: { cluster_id: 9, point_count: 2 } }]);
    probe.expansion.mockResolvedValue(undefined);
    probe.leaves.mockResolvedValue([leaf('u1'), leaf('u2')]);
    const widget = await render({
      units: [located(1, { id: 'u1' }), located(2, { id: 'u2' })],
      onCluster: (ids) => probe.clusters.push(ids),
    });
    await press([20, 20], [12.01, 57.71]);
    expect(probe.clusters).toEqual([['u1', 'u2']]);
    expect(probe.eases).toEqual([]);
    await act(async () => widget.unmount());
  });

  it('discards a pending cluster read after the map unmounts', async () => {
    let finish: ((leaves: GeoJSON.Feature[]) => void) | undefined;
    probe.query.mockResolvedValue([{ properties: { cluster_id: 9, point_count: 2 } }]);
    probe.expansion.mockResolvedValue(18);
    probe.leaves.mockImplementation(
      () =>
        new Promise<GeoJSON.Feature[]>((resolve) => {
          finish = resolve;
        }),
    );
    const widget = await render({
      units: [located(1, { id: 'u1' }), located(2, { id: 'u2' })],
      onCluster: (ids) => probe.clusters.push(ids),
    });
    let pending!: Promise<void>;
    await act(async () => {
      pending = probe.press?.({ point: [20, 20], lngLat: [12.01, 57.71] }) ?? Promise.resolve();
      for (let i = 0; i < 10 && !finish; i += 1) await Promise.resolve();
    });
    expect(finish).toBeDefined();
    expect(probe.leaves).toHaveBeenCalledOnce();
    await act(async () => widget.unmount());
    await act(async () => {
      finish?.([leaf('u1'), leaf('u2')]);
      await pending;
    });
    expect(probe.clusters).toEqual([]);
  });
});

describe('fleet follow camera', () => {
  it('moves with a followed unit after a tap and stays still once follow stops', async () => {
    const first = located(1, { id: 'u1' });
    const second = located(2, { id: 'u2' });
    const widget = await render({ units: [first, second], followId: 'u1' });
    expect(probe.eases).toEqual([]);
    await act(async () => probe.ready?.());
    expect(probe.eases).toEqual([
      {
        center: [first.position.longitude, first.position.latitude],
        duration: LIMITS.fleetFollowMs,
      },
    ]);

    probe.eases.length = 0;
    const moved: Unit = {
      ...first,
      position: { ...first.position, latitude: 36.99 },
    };
    await act(async () => {
      widget.update(<FleetMap units={[moved, second]} followId="u1" />);
    });
    expect(probe.eases).toHaveLength(1);
    expect(probe.eases[0]?.center[1]).toBe(36.99);

    probe.eases.length = 0;
    await act(async () => {
      widget.update(<FleetMap units={[moved, second]} followId={null} />);
    });
    expect(probe.eases).toEqual([]);
    const refreshed: Unit = {
      ...moved,
      position: { ...moved.position, latitude: 37.01 },
    };
    await act(async () => {
      widget.update(<FleetMap units={[refreshed, second]} followId={null} />);
    });
    expect(probe.eases).toEqual([]);
    await act(async () => {
      widget.update(<FleetMap units={[refreshed, second]} followId="u1" />);
    });
    expect(probe.eases).toHaveLength(1);
    expect(probe.eases[0]?.center[1]).toBe(37.01);
    await act(async () => widget.unmount());
  });

  it('reapplies following when a replacement native map reports ready', async () => {
    const first = located(1, { id: 'u1' });
    const widget = await render({ units: [first], followId: 'u1' });
    await act(async () => probe.ready?.());
    expect(probe.eases).toEqual([
      {
        center: [first.position.longitude, first.position.latitude],
        duration: LIMITS.fleetFollowMs,
      },
    ]);

    probe.eases.length = 0;
    await act(async () => probe.ready?.());
    expect(probe.eases).toEqual([
      {
        center: [first.position.longitude, first.position.latitude],
        duration: LIMITS.fleetFollowMs,
      },
    ]);
    await act(async () => widget.unmount());
  });
});
