import { describe, expect, it } from 'vitest';
import type { Zone, ZoneShape } from '@/api/schema';
import { ZONES } from '@/api/zone.fixture';
import { addMapPoint, chooseKind, moveMapPoint, newZoneDraft, zoneBody, zoneDraft } from './draft';

const draggable = { ...newZoneDraft(), name: 'Delivery', kind: 'line' as const };
const port = ZONES.find((zone) => zone.id === 'fixture-port') as Zone;

describe('zone authoring draft', () => {
  it('validation, multipart parsing and boundary tests', () => {
    expect(zoneBody({ ...newZoneDraft(), name: 'Depot' }).body).toEqual({
      name: 'Depot',
      colour: '#007aff',
      description: null,
      unitGroups: [],
      zoneGroups: [],
      shape: { kind: 'circle', lat: 57.7, lon: 12, radiusM: 100 },
    });
    expect(zoneBody({ ...draggable, coordinates: '57.7,12' }).error).toContain('at least two');
    expect(zoneBody({ ...draggable, coordinates: '91,12\n57,12' }).error).toContain('Latitude');
    expect(zoneBody({ ...draggable, coordinates: '150,190\n57,12' }).error).toContain('Longitude');
    expect(zoneBody({ ...draggable, widthM: '0' }).error).toContain('at least 1');
    expect(zoneBody({ ...newZoneDraft(), name: 'X', radiusM: '-1' }).error).toContain('at least 1');
    expect(zoneBody({ ...newZoneDraft(), name: ' ', colour: '#red!' }).error).toMatch(
      /zone name.*#rrggbb/,
    );
    expect(
      zoneBody({ ...newZoneDraft(), kind: 'polygon', coordinates: '1,2\n1,3', name: 'X' }).error,
    ).toContain('three');
    expect(zoneBody({ ...newZoneDraft(), name: "O'Brien", coordinates: '57,12' }).body?.name).toBe(
      "O'Brien",
    );
  });

  it('coordinates and map drawing have exactly the same body for every shape', () => {
    const origin = {
      ...newZoneDraft(),
      name: 'Drawn',
      description: 'Yard',
      colour: '#34c759',
      unitGroups: ['vans'],
      zoneGroups: ['deliveries'],
    };
    const circle = addMapPoint(origin, [12.5, 57.8]);
    expect(zoneBody(circle).body).toEqual(
      zoneBody({ ...origin, coordinates: '57.8,12.5', radiusM: '100' }).body,
    );
    const line = chooseKind(origin, 'line');
    const two = addMapPoint(addMapPoint(line, [12, 57.7]), [12.1, 57.8]);
    expect(zoneBody(two).body).toEqual(
      zoneBody({ ...line, coordinates: '57.7,12\n57.8,12.1' }).body,
    );
    const polygon = chooseKind(origin, 'polygon');
    const points: [number, number][] = [
      [12, 57.7],
      [12.1, 57.7],
      [12.1, 57.8],
      [12, 57.8],
    ];
    const drawn = points.reduce((draft, point) => addMapPoint(draft, point), polygon);
    expect(zoneBody(drawn).body).toEqual(
      zoneBody({ ...polygon, coordinates: points.map(([lon, lat]) => `${lat},${lon}`).join('\n') })
        .body,
    );
    const moved = moveMapPoint(two, { part: 0, hole: null, index: 1 }, [12.2, 57.9]);
    const withBlankRow = moveMapPoint(
      { ...two, coordinates: '57.7,12\n\n57.8,12.1' },
      { part: 0, hole: null, index: 1 },
      [12.2, 57.9],
    );
    expect(zoneBody(withBlankRow).body).toEqual(zoneBody(moved).body);
  });

  it('renames a multipart polygon with holes without changing any other body field', () => {
    const draft = zoneDraft(port);
    const body = zoneBody({ ...draft, name: 'Renamed port' }).body;
    expect(body).toEqual({
      name: 'Renamed port',
      shape: port.shape,
      colour: port.colour,
      description: port.description,
      unitGroups: port.unitGroups,
      zoneGroups: port.zoneGroups,
    });
    if (!body) throw new Error('Expected a valid polygon body');
    expect((body.shape as ZoneShape & { kind: 'polygon' }).parts).toHaveLength(2);
    expect(draft.coordinates).toContain('part');
    expect(draft.coordinates).toContain('hole');
  });

  it('tap-to-move edits only the addressed polygon part or hole', () => {
    const moved = moveMapPoint(zoneDraft(port), { part: 0, hole: 0, index: 1 }, [13, 58]);
    const before = zoneBody(zoneDraft(port)).body;
    const after = zoneBody(moved).body;
    expect(after?.shape).not.toEqual(before?.shape);
    if (before?.shape.kind !== 'polygon' || after?.shape.kind !== 'polygon')
      throw new Error('polygon');
    expect(after.shape.parts[1]).toEqual(before.shape.parts[1]);
    expect(after.shape.parts[0]?.holes[0]?.[1]).toEqual({ lat: 58, lon: 13 });
  });

  it('keeps raw text when a shape is invalid so a refusal cannot erase it', () => {
    const draft = { ...zoneDraft(port), name: '', description: 'x' };
    expect(zoneBody(draft).body).toBeNull();
    expect(draft.coordinates).toBe(zoneDraft(port).coordinates);
  });
});
