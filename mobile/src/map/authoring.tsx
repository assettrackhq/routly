// Extends the shared map Frame with point placement and correction; every edit remains in the shared draft.
import { GeoJSONSource, Layer, type MapRef } from '@maplibre/maplibre-react-native';
import { useMemo, useRef, useState } from 'react';
import type { ZoneShape } from '@/api/schema';
import { useWriteGuard } from '@/api/writeGuard';
import { type MarkerCollection, resolveMarkerPress } from '@/map/port';
import { FIXED, useTheme } from '@/theme';
import { Frame as Bounded } from '@/ui';
import {
  addMapPoint,
  addressFromKey,
  addressKey,
  mapPointAddresses,
  moveMapPoint,
  type PointAddress,
  parseCoordinates,
  type ZoneDraft,
} from '@/zones/draft';
import { Frame } from './frame';
import { ZoneLayer } from './zones';

const REACH = 16;

function coordinates(shape: ZoneShape | null) {
  if (!shape) return [];
  if (shape.kind === 'circle') return [shape];
  if (shape.kind === 'line') return shape.points;
  return shape.parts.flatMap((part) => [...part.points, ...part.holes.flat()]);
}

/** Serialized only when its value changes so ordinary form edits preserve the reader's camera. */
function DraftMap({
  draft,
  onChange,
  canWrite,
}: {
  draft: ZoneDraft;
  onChange: (draft: ZoneDraft) => void;
  canWrite: boolean;
}) {
  const { c } = useTheme();
  const { running, writable } = useWriteGuard(canWrite);
  const map = useRef<MapRef>(null);
  const [selected, setSelected] = useState<PointAddress | null>(null);
  const value = parseCoordinates(draft.coordinates, draft.kind);
  const parsed = value.errors.length === 0 ? value : null;
  const shape = useMemo<ZoneShape | null>(() => {
    if (!parsed) return null;
    if (draft.kind === 'circle') {
      const point = parsed.points[0];
      return point ? { kind: 'circle', ...point, radiusM: Number(draft.radiusM) || 1 } : null;
    }
    if (draft.kind === 'line') {
      return { kind: 'line', points: parsed.points, widthM: Number(draft.widthM) || 1 };
    }
    return { kind: 'polygon', parts: parsed.parts };
  }, [parsed, draft.kind, draft.radiusM, draft.widthM]);
  const zones = useMemo(
    () =>
      shape ? [{ id: 'draft', name: draft.name || 'Zone draft', colour: draft.colour, shape }] : [],
    [shape, draft.name, draft.colour],
  );
  const seats = useMemo(
    () => coordinates(shape).map((point) => [point.lon, point.lat] as [number, number]),
    [shape],
  );
  const markers = useMemo<MarkerCollection>(() => {
    const addresses = shape ? mapPointAddresses(shape) : [];
    return {
      type: 'FeatureCollection',
      features: coordinates(shape).map((point, index) => ({
        type: 'Feature',
        properties: {
          id: addressKey(addresses[index] ?? { part: 0, hole: null, index }),
          colour: c.accent,
          moving: 0,
          size:
            addressKey(addresses[index] ?? { part: 0, hole: null, index }) ===
            (selected ? addressKey(selected) : '')
              ? 9
              : 6,
        },
        geometry: { type: 'Point', coordinates: [point.lon, point.lat] },
      })),
    };
  }, [shape, selected, c.accent]);
  const pick = async ({ point, lngLat }: { point: [number, number]; lngLat: [number, number] }) => {
    const [x, y] = point;
    const found = await map.current?.queryRenderedFeatures(
      [
        [x - REACH, y - REACH],
        [x + REACH, y + REACH],
      ],
      { layers: ['zone-editor-points'] },
    );
    const hit = await resolveMarkerPress(lngLat, found ?? [], async () => undefined);
    if (hit.kind === 'marker') {
      if (writable.current && !running.current) setSelected(addressFromKey(hit.id));
      return;
    }
    if (writable.current && !running.current) {
      onChange(selected ? moveMapPoint(draft, selected, lngLat) : addMapPoint(draft, lngLat));
    }
    setSelected(null);
  };
  return (
    <Frame
      mapRef={map}
      seats={seats}
      refit
      fitLabel="Fit the drawn zone"
      onPress={(event) => void pick(event)}
      fallback={null}
    >
      <ZoneLayer zones={zones} />
      <GeoJSONSource id="zone-editor-points" data={markers}>
        <Layer
          id="zone-editor-points"
          type="circle"
          source="zone-editor-points"
          paint={{
            'circle-radius': ['get', 'size'],
            'circle-color': c.accent,
            'circle-stroke-color': FIXED.ink,
            'circle-stroke-width': 2,
          }}
        />
      </GeoJSONSource>
    </Frame>
  );
}

export function ZoneDraftMap(props: {
  draft: ZoneDraft;
  onChange: (draft: ZoneDraft) => void;
  canWrite?: boolean;
}) {
  return (
    <Bounded height={300}>
      <DraftMap {...props} canWrite={props.canWrite ?? true} />
    </Bounded>
  );
}
