// The map and coordinate editor share this one draft: no geometry is constructed in either view.
import type { Zone, ZoneBody, ZoneShape } from '@/api/schema';
import type { Coordinate } from '@/map/port';

const NEW_SIZE_M = 100;
const NEW_ORIGIN = { lat: 57.7, lon: 12 };
const NEW_COLOUR = '#007aff';

export type PointAddress = { part: number; hole: number | null; index: number };
type Point = { lat: number; lon: number };
type TextPart = { points: Point[]; holes: Point[][] };
export type ZoneDraft = {
  kind: ZoneShape['kind'];
  coordinates: string;
  radiusM: string;
  widthM: string;
  name: string;
  colour: string;
  description: string;
  unitGroups: string[];
  zoneGroups: string[];
};

function pointText(point: Point): string {
  return `${point.lat}, ${point.lon}`;
}

function partText(part: TextPart, index: number): string {
  return [
    ...(index > 0 ? ['part'] : []),
    ...part.points.map(pointText),
    ...part.holes.flatMap((hole) => ['hole', ...hole.map(pointText)]),
  ].join('\n');
}

export function coordinatesText(shape: ZoneShape): string {
  if (shape.kind === 'circle') return pointText(shape);
  if (shape.kind === 'line') return shape.points.map(pointText).join('\n');
  return shape.parts.map(partText).join('\n');
}

function draftShape(shape: ZoneShape) {
  return {
    kind: shape.kind,
    coordinates: coordinatesText(shape),
    radiusM: shape.kind === 'circle' ? String(shape.radiusM) : String(NEW_SIZE_M),
    widthM: shape.kind === 'line' ? String(shape.widthM) : String(NEW_SIZE_M),
  };
}

export function newZoneDraft(): ZoneDraft {
  return {
    ...draftShape({ kind: 'circle', ...NEW_ORIGIN, radiusM: NEW_SIZE_M }),
    name: '',
    colour: NEW_COLOUR,
    description: '',
    unitGroups: [],
    zoneGroups: [],
  };
}

export function zoneDraft(zone: Zone): ZoneDraft {
  return {
    ...draftShape(zone.shape),
    name: zone.name,
    colour: zone.colour,
    description: zone.description ?? '',
    unitGroups: zone.unitGroups,
    zoneGroups: zone.zoneGroups,
  };
}

function readPoint(text: string, errors: string[]): Point {
  const cells = text.split(',').map((cell) => cell.trim());
  const lat = Number(cells[0]);
  const lon = Number(cells[1]);
  if (
    cells.length !== 2 ||
    cells.some((cell) => !cell) ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lon)
  ) {
    errors.push('Each coordinate row must be latitude, longitude.');
    return { lat: 0, lon: 0 };
  }
  if (lat < -90 || lat > 90) errors.push('Latitude must be between -90 and 90.');
  if (lon < -180 || lon > 180) errors.push('Longitude must be between -180 and 180.');
  return { lat, lon };
}

/** "part" starts a new outer ring and "hole" a hole in the current part. Rings are closed on save. */
export function parseCoordinates(text: string, kind: ZoneShape['kind']) {
  const errors: string[] = [];
  const rows = text
    .split('\n')
    .map((row) => row.trim())
    .filter(Boolean);
  if (kind !== 'polygon' || text.trim().length === 0) {
    return { points: rows.map((row) => readPoint(row, errors)), parts: [] as TextPart[], errors };
  }
  const parts: TextPart[] = [{ points: [], holes: [] }];
  const start = parts[0] as TextPart;
  let ring = start.points;
  for (const row of rows) {
    if (row.toLowerCase() === 'part') {
      parts.push({ points: [], holes: [] });
      ring = parts.at(-1)?.points ?? [];
    } else if (row.toLowerCase() === 'hole') {
      const hole: Point[] = [];
      parts.at(-1)?.holes.push(hole);
      ring = hole;
    } else {
      ring.push(readPoint(row, errors));
    }
  }
  return { points: [] as Point[], parts, errors };
}

function size(raw: string): number {
  const value = Number(raw);
  return Number.isFinite(value) && value >= 1 ? value : Number.NaN;
}

export function zoneBody(draft: ZoneDraft): { body: ZoneBody | null; error: string | null } {
  const parsed = parseCoordinates(draft.coordinates, draft.kind);
  const errors = parsed.errors;
  let shape: ZoneShape;
  if (draft.kind === 'circle') {
    if (parsed.points.length !== 1) errors.push('A circle needs one centre coordinate.');
    const radiusM = size(draft.radiusM);
    if (!Number.isFinite(radiusM)) errors.push('Circle radius must be at least 1 metre.');
    shape = { kind: 'circle', ...(parsed.points[0] ?? NEW_ORIGIN), radiusM };
  } else if (draft.kind === 'line') {
    if (parsed.points.length < 2) errors.push('A line needs at least two points.');
    const widthM = size(draft.widthM);
    if (!Number.isFinite(widthM)) errors.push('Line width must be at least 1 metre.');
    shape = { kind: 'line', points: parsed.points, widthM };
  } else {
    if (parsed.parts.length === 0) errors.push('A polygon needs at least one area.');
    if (parsed.parts.some((part) => part.points.length < 3)) {
      errors.push('Every polygon outline needs at least three points.');
    }
    if (parsed.parts.some((part) => part.holes.some((hole) => hole.length < 3))) {
      errors.push('Every polygon hole needs at least three points.');
    }
    shape = { kind: 'polygon', parts: parsed.parts };
  }
  if (!draft.name.trim()) errors.push('Enter a zone name.');
  if (!/^#[0-9a-f]{6}$/i.test(draft.colour)) errors.push('Colour must be #rrggbb.');
  if (errors.length > 0) return { body: null, error: errors.join(' ') };
  return {
    body: {
      name: draft.name.trim(),
      shape,
      colour: draft.colour,
      description: draft.description.trim() || null,
      unitGroups: draft.unitGroups,
      zoneGroups: draft.zoneGroups,
    },
    error: null,
  };
}

/** The chosen shape family rebuilds only geometry; all zone details and memberships survive. */
export function chooseKind(draft: ZoneDraft, kind: ZoneShape['kind']): ZoneDraft {
  if (draft.kind === kind) return draft;
  const parsed = parseCoordinates(draft.coordinates, draft.kind);
  const point = draft.kind === 'polygon' ? parsed.parts[0]?.points[0] : parsed.points[0];
  const points =
    draft.kind === 'polygon'
      ? parsed.parts.flatMap((part) => [...part.points, ...part.holes.flat()])
      : draft.kind === 'circle' && kind !== 'circle'
        ? []
        : parsed.points;
  const shape =
    kind === 'circle'
      ? { kind, ...(point ?? NEW_ORIGIN), radiusM: size(draft.radiusM) || NEW_SIZE_M }
      : kind === 'line'
        ? { kind, points, widthM: size(draft.widthM) || NEW_SIZE_M }
        : { kind, parts: [{ points, holes: [] }] };
  return { ...draft, ...draftShape(shape) };
}

export function addMapPoint(draft: ZoneDraft, coordinate: Coordinate): ZoneDraft {
  const row = pointText({ lat: coordinate[1], lon: coordinate[0] });
  if (draft.kind === 'circle') return { ...draft, coordinates: row };
  const parsed = parseCoordinates(draft.coordinates, draft.kind);
  const last = parsed.parts.at(-1);
  // Three points make a valid triangle, not a request for a new part: people may want a square.
  // Once an outline has a hole, the next placed point begins the next outer area.
  const startPart =
    draft.kind === 'polygon' &&
    last !== undefined &&
    last.points.length >= 3 &&
    last.holes.length > 0;
  return {
    ...draft,
    coordinates: `${draft.coordinates.trim()}${startPart ? '\npart' : ''}\n${row}`.trim(),
  };
}

export function moveMapPoint(
  draft: ZoneDraft,
  address: PointAddress,
  coordinate: Coordinate,
): ZoneDraft {
  const row = pointText({ lat: coordinate[1], lon: coordinate[0] });
  if (draft.kind === 'circle') return { ...draft, coordinates: row };
  if (draft.kind === 'line') {
    const points = parseCoordinates(draft.coordinates, 'line').points;
    if (address.index < 0 || address.index >= points.length) return draft;
    points[address.index] = { lat: coordinate[1], lon: coordinate[0] };
    return { ...draft, coordinates: points.map(pointText).join('\n') };
  }
  const parts = parseCoordinates(draft.coordinates, 'polygon').parts;
  const ring =
    address.hole === null ? parts[address.part]?.points : parts[address.part]?.holes[address.hole];
  if (!ring || address.index < 0 || address.index >= ring.length) return draft;
  ring[address.index] = { lat: coordinate[1], lon: coordinate[0] };
  return { ...draft, coordinates: parts.map(partText).join('\n') };
}

export function mapPointAddresses(shape: ZoneShape): PointAddress[] {
  if (shape.kind === 'circle' || shape.kind === 'line') {
    const points = shape.kind === 'circle' ? [shape] : shape.points;
    return points.map((_, index) => ({ part: 0, hole: null, index }));
  }
  return shape.parts.flatMap((part, partIndex) => [
    ...part.points.map((_, index) => ({ part: partIndex, hole: null, index })),
    ...part.holes.flatMap((ring, hole) =>
      ring.map((_, index) => ({ part: partIndex, hole, index })),
    ),
  ]);
}

export function addressKey(address: PointAddress): string {
  return `${address.part}:${address.hole ?? 'outer'}:${address.index}`;
}

export function addressFromKey(value: unknown): PointAddress | null {
  if (typeof value !== 'string') return null;
  const [part, hole, index, ...rest] = value.split(':');
  if (rest.length > 0 || !/^\d+$/.test(part ?? '') || !/^\d+$/.test(index ?? '')) return null;
  if (hole !== 'outer' && !/^\d+$/.test(hole ?? '')) return null;
  return { part: Number(part), hole: hole === 'outer' ? null : Number(hole), index: Number(index) };
}

export function sameZoneDraft(left: ZoneDraft, right: ZoneDraft): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}
