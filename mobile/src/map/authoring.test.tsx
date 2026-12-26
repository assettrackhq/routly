import type { MapRef } from '@maplibre/maplibre-react-native';
import { useState } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ZONES } from '@/api/zone.fixture';
import type { MarkerCollection } from '@/map/port';
import { chooseKind, newZoneDraft, type ZoneDraft, zoneBody, zoneDraft } from '@/zones/draft';
import { ZoneDraftMap } from './authoring';

const probe = vi.hoisted(() => ({
  query: vi.fn(),
  press: undefined as
    | ((event: { point: [number, number]; lngLat: [number, number] }) => void)
    | undefined,
  sources: [] as MarkerCollection[],
  draft: undefined as ZoneDraft | undefined,
  changed: [] as ZoneDraft[],
}));
vi.mock('@maplibre/maplibre-react-native', () => ({
  GeoJSONSource: (props: { data: MarkerCollection }) => {
    probe.sources.push(props.data);
    return null;
  },
  Layer: () => null,
}));
vi.mock('@/theme', () => ({
  FIXED: { ink: '#000000' },
  useTheme: () => ({ c: { accent: '#007aff' } }),
}));
vi.mock('@/ui', () => ({
  Frame: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('./frame', () => ({
  Frame: (props: {
    children?: React.ReactNode;
    mapRef?: { current: MapRef | null };
    onPress?: typeof probe.press;
  }) => {
    if (props.mapRef)
      props.mapRef.current = { queryRenderedFeatures: probe.query } as unknown as MapRef;
    probe.press = props.onPress;
    return <div>{props.children}</div>;
  },
}));
vi.mock('./zones', () => ({ ZoneLayer: () => null }));
vi.mock('@/lib/feel', () => ({ feel: { done: vi.fn(), refused: vi.fn() } }));

function Editor({ initial, canWrite }: { initial: ZoneDraft; canWrite: boolean }) {
  const [draft, setDraft] = useState(initial);
  probe.draft = draft;
  return (
    <ZoneDraftMap
      draft={draft}
      canWrite={canWrite}
      onChange={(next) => {
        probe.changed.push(next);
        setDraft(next);
      }}
    />
  );
}
async function mount(initial: ZoneDraft, canWrite = true): Promise<ReactTestRenderer> {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let widget: ReactTestRenderer | undefined;
  await act(async () => {
    widget = create(<Editor initial={initial} canWrite={canWrite} />);
  });
  if (!widget) throw new Error('Map did not mount');
  return widget;
}
async function tap(point: [number, number]) {
  if (!probe.press) throw new Error('Map has no press handler');
  await act(async () =>
    probe.press?.({
      point: [80, 100],
      lngLat: point,
    }),
  );
}

beforeEach(() => {
  probe.sources.length = 0;
  probe.changed.length = 0;
  probe.draft = undefined;
  vi.clearAllMocks();
  probe.query.mockResolvedValue([]);
});

describe('native map zone authoring', () => {
  it('rejects native taps without current write access', async () => {
    const widget = await mount({ ...newZoneDraft(), name: 'Read-only' }, false);
    const original = probe.draft;
    probe.query.mockResolvedValue([{ properties: { id: '0:outer:0' } }]);
    await tap([12.4, 57.9]);
    expect(probe.draft).toBe(original);
    expect(probe.changed).toHaveLength(0);
    expect(probe.sources.at(-1)?.features[0]?.properties.size).toBe(6);
    await act(async () => widget.unmount());
  });
  it('taps a circle centre and moves the selected centre identically to coordinate text', async () => {
    const initial = { ...newZoneDraft(), name: 'One yard' };
    const widget = await mount(initial);
    await tap([12.4, 57.9]);
    expect(probe.draft?.coordinates).toBe('57.9, 12.4');
    expect(zoneBody(probe.draft as ZoneDraft).body).toEqual(
      zoneBody({ ...initial, coordinates: '57.9, 12.4' }).body,
    );
    probe.query.mockResolvedValue([{ properties: { id: '0:outer:0' } }]);
    await tap([12.4, 57.9]);
    expect(probe.changed).toHaveLength(1);
    probe.query.mockResolvedValue([]);
    await tap([12.5, 58]);
    const mapped = probe.draft as ZoneDraft;
    expect(mapped.coordinates).toBe('58, 12.5');
    expect(zoneBody(mapped).body).toEqual(zoneBody({ ...initial, coordinates: '58, 12.5' }).body);
    await act(async () => widget.unmount());
  });

  it('draws a four-corner polygon rather than opening an unintended second part', async () => {
    const initial = { ...chooseKind(newZoneDraft(), 'polygon'), name: 'Depot', coordinates: '' };
    const widget = await mount(initial);
    await tap([12, 57.7]);
    await tap([12.1, 57.7]);
    await tap([12.1, 57.8]);
    await tap([12, 57.8]);
    const draft = probe.draft as ZoneDraft;
    expect(draft.coordinates).not.toContain('part');
    expect(zoneBody(draft).body?.shape).toEqual({
      kind: 'polygon',
      parts: [
        {
          points: [
            { lat: 57.7, lon: 12 },
            { lat: 57.7, lon: 12.1 },
            { lat: 57.8, lon: 12.1 },
            { lat: 57.8, lon: 12 },
          ],
          holes: [],
        },
      ],
    });
    expect(probe.sources.at(-1)?.features).toHaveLength(4);
    await act(async () => widget.unmount());
  });

  it('resolves a selected hole vertex and moves only that address', async () => {
    const port = ZONES.find((zone) => zone.id === 'fixture-port');
    if (!port) throw new Error('Missing polygon fixture');
    const initial = { ...zoneDraft(port), name: 'Edited port' };
    const widget = await mount(initial);
    probe.query.mockResolvedValue([{ properties: { id: '0:0:1' } }]);
    await tap([12, 58]);
    expect(probe.changed).toHaveLength(0);
    expect(
      probe.sources.at(-1)?.features.find((entry) => entry.properties.id === '0:0:1')?.properties
        .size,
    ).toBe(9);
    probe.query.mockResolvedValue([]);
    await tap([13, 58]);
    const moved = probe.draft as ZoneDraft;
    const before = zoneBody(initial).body;
    const after = zoneBody(moved).body;
    if (before?.shape.kind !== 'polygon' || after?.shape.kind !== 'polygon') {
      throw new Error('Expected polygon geometry');
    }
    expect(after.shape.parts[0]?.holes[0]?.[1]).toEqual({ lat: 58, lon: 13 });
    expect(after.shape.parts[1]).toEqual(before.shape.parts[1]);
    expect(after.unitGroups).toEqual(port.unitGroups);
    expect(after.zoneGroups).toEqual(port.zoneGroups);
    await act(async () => widget.unmount());
  });

  it('keeps invalid coordinate text editable without inventing marker geometry', async () => {
    const widget = await mount({
      ...chooseKind(newZoneDraft(), 'polygon'),
      coordinates: 'bad row',
    });
    expect(probe.sources.at(-1)?.features).toEqual([]);
    await tap([12, 57.7]);
    expect(probe.draft?.coordinates).toContain('bad row');
    await act(async () => widget.unmount());
  });
});
