// Drafts and exact diffs for the unit settings screen. A PATCH carries only fields the person
// changed; a cleared trip value travels as null so the install default applies again.
import type { TripPatch, TripSettings, Unit, UnitPatch, UnitTrip, VehicleRow } from '@/api/schema';
import { PROTOCOL_NAMES, UNIT_PROTOCOLS, type UnitProtocol } from '@/units/drafts';

export interface GeneralDraft {
  name: string;
  plate: string;
  vin: string;
  icon: Unit['icon'];
  color: Unit['color'];
  model: string;
  ident: string;
  protocol: UnitProtocol | null;
}

export type TripNumberKey = Exclude<keyof TripSettings, 'detection'>;
export type TripDetectionDraft = TripSettings['detection'] | null;

export interface TripDraft {
  detection: TripDetectionDraft;
  values: Record<TripNumberKey, string>;
}

export const TRIP_NUMBER_FIELDS: { key: TripNumberKey; label: string }[] = [
  { key: 'movingKmh', label: 'Moving speed (km/h)' },
  { key: 'stillSeconds', label: 'Still seconds' },
  { key: 'minMovingSeconds', label: 'Min moving seconds' },
  { key: 'shortestSeconds', label: 'Shortest trip seconds' },
  { key: 'leastKm', label: 'Least distance (km)' },
  { key: 'idleShortestSeconds', label: 'Idle shortest seconds' },
  { key: 'gapMinutes', label: 'Gap minutes' },
];

export const UNIT_SETTING = 'Unit setting';
export const INSTALL_DEFAULT = 'Install default';

const protocolDraftOf = (unit: Pick<Unit, 'expectedProtocol'>): UnitProtocol | null =>
  UNIT_PROTOCOLS.includes(unit.expectedProtocol as UnitProtocol)
    ? (unit.expectedProtocol as UnitProtocol)
    : null;

export const protocolName = (value: string): string =>
  value in PROTOCOL_NAMES
    ? PROTOCOL_NAMES[value as UnitProtocol]
    : `${value.charAt(0).toUpperCase()}${value.slice(1)}`;

export const protocolText = (value: string | null, missing: string): string =>
  value === null ? missing : protocolName(value);

export const unitIconLabel = (value: Unit['icon']): string =>
  `${value.replace(/-/g, ' ').charAt(0).toUpperCase()}${value.replace(/-/g, ' ').slice(1)}`;

export const unitColorLabel = (value: Unit['color']): string =>
  `${value.charAt(0).toUpperCase()}${value.slice(1)}`;

export const detectionLabel = (value: TripDetectionDraft): string =>
  value === null ? INSTALL_DEFAULT : value === 'ignition' ? 'Ignition and speed' : 'Speed only';

export const tripProvenance = (unit: Unit, key: keyof TripSettings): string =>
  unit.trip.own.includes(key) ? UNIT_SETTING : INSTALL_DEFAULT;

export const generalDraft = (unit: Unit): GeneralDraft => ({
  name: unit.name,
  plate: unit.plate ?? '',
  vin: unit.vin ?? '',
  icon: unit.icon,
  color: unit.color,
  model: unit.model ?? '',
  ident: unit.ident,
  protocol: protocolDraftOf(unit),
});

export const tripDraft = (unit: Unit): TripDraft => {
  const values = {} as Record<TripNumberKey, string>;
  for (const { key } of TRIP_NUMBER_FIELDS) values[key] = String(unit.trip.settings[key]);
  return { detection: unit.trip.settings.detection, values };
};

/** Only top-level keys the draft actually changed; unchanged fields never travel. */
export function generalPatch(base: Unit, draft: GeneralDraft): UnitPatch {
  const patch: UnitPatch = {};
  const name = draft.name.trim();
  const plate = draft.plate.trim();
  const vin = draft.vin.trim();
  const model = draft.model.trim();
  const ident = draft.ident.trim();
  if (name !== '' && name !== base.name) patch.name = name;
  if (plate !== (base.plate ?? '')) patch.plate = plate;
  if (vin !== (base.vin ?? '')) patch.vin = vin;
  if (model !== (base.model ?? '')) patch.model = model;
  if (ident !== base.ident) patch.ident = ident;
  if (draft.icon !== base.icon) patch.icon = draft.icon;
  if (draft.color !== base.color) patch.color = draft.color;
  const protocol = protocolDraftOf(base);
  if (draft.protocol !== protocol && draft.protocol !== null) patch.protocol = draft.protocol;
  return patch;
}

export const generalDirty = (base: Unit, draft: GeneralDraft): boolean =>
  Object.keys(generalPatch(base, draft)).length > 0 ||
  (draft.name.trim() === '' && base.name !== '');

/**
 * A non-empty unparseable number is a local refusal; the server owns range checks. An accepted
 * clear suppresses its null only while the draft stays blank; an explicit value after that clear
 * still travels even when it matches the stale pre-clear baseline.
 */
export function tripPatch(
  base: Unit,
  draft: TripDraft,
  accepted: ReadonlySet<keyof TripSettings> = new Set(),
): { trip: TripPatch; error: string | null } {
  const patch: TripPatch = {};
  const detectionPendingClear = accepted.has('detection') && draft.detection === null;
  if (
    base.trip.ignitionSensor &&
    !detectionPendingClear &&
    (accepted.has('detection') || draft.detection !== base.trip.settings.detection)
  ) {
    patch.detection = draft.detection;
  }
  for (const { key, label } of TRIP_NUMBER_FIELDS) {
    const raw = draft.values[key].trim();
    if (raw === '') {
      if (!accepted.has(key)) patch[key] = null;
      continue;
    }
    const value = Number(raw);
    if (!Number.isFinite(value)) {
      return { trip: {}, error: `${label} must be a number.` };
    }
    if (accepted.has(key) || value !== base.trip.settings[key]) patch[key] = value;
  }
  return { trip: patch, error: null };
}

export function unitPatchBody(
  base: Unit,
  general: GeneralDraft,
  trip: TripDraft,
  accepted: ReadonlySet<keyof TripSettings> = new Set(),
): { body: UnitPatch; error: string | null } {
  if (!general.name.trim()) return { body: {}, error: "Enter the unit's name." };
  const generalChanged = generalPatch(base, general);
  const tripChanged = tripPatch(base, trip, accepted);
  if (tripChanged.error) return { body: {}, error: tripChanged.error };
  const body: UnitPatch = { ...generalChanged };
  if (Object.keys(tripChanged.trip).length > 0) body.trip = tripChanged.trip;
  return { body, error: null };
}

// A cleared field already accepted by the server waits with an empty draft until the fresh unit
// read names the install value; until then a blank clear is not an unsaved change, while an
// explicit value entered after the clear is dirty even when it matches the stale baseline.
export const tripDirty = (
  base: Unit,
  draft: TripDraft,
  accepted: ReadonlySet<keyof TripSettings> = new Set(),
): boolean => {
  const detectionPendingClear = accepted.has('detection') && draft.detection === null;
  if (
    base.trip.ignitionSensor &&
    !detectionPendingClear &&
    (accepted.has('detection') || draft.detection !== base.trip.settings.detection)
  ) {
    return true;
  }
  for (const { key } of TRIP_NUMBER_FIELDS) {
    const raw = draft.values[key].trim();
    if (raw === '') {
      if (!accepted.has(key)) return true;
      continue;
    }
    const value = Number(raw);
    if (!Number.isFinite(value) || accepted.has(key) || value !== base.trip.settings[key]) {
      return true;
    }
  }
  return false;
};

export const settingsDirty = (
  base: Unit,
  general: GeneralDraft,
  trip: TripDraft,
  accepted: ReadonlySet<keyof TripSettings> = new Set(),
): boolean => generalDirty(base, general) || tripDirty(base, trip, accepted);

/** Only accepted PATCH fields replace the freshest unit read; all other fields stay intact. */
export function applyUnitAnswer(unit: Unit, answer: VehicleRow, patch: UnitPatch): Unit {
  const next = { ...unit };
  for (const key of Object.keys(patch) as (keyof UnitPatch)[]) {
    if (key === 'trip' || patch[key] === undefined) continue;
    if (key === 'protocol') {
      // Request protocol is configuration; response protocol is the device's observed transport.
      Object.assign(next, {
        expectedProtocol: answer.expectedProtocol,
        ident: answer.ident,
        cameraChannels: answer.cameraChannels,
        channels: answer.channels,
      });
      continue;
    }
    Object.assign(next, { [key]: answer[key] });
  }
  next.trip = applyTripPatch(unit.trip, patch.trip ?? {});
  return next;
}

/**
 * Apply the accepted patch before the full unit read returns. A cleared key drops its own mark;
 * its numeric value stays unknown locally until the fresh unit read names the install default, so
 * `tripDraftAfterPatch` blanks it and `mergeTripDraft` fills it from that read.
 */
export function applyTripPatch(held: UnitTrip, patch: TripPatch): UnitTrip {
  const settings = { ...held.settings };
  const own = new Set<keyof TripSettings>(held.own);
  if ('detection' in patch) {
    if (patch.detection === null) own.delete('detection');
    else if (patch.detection !== undefined) {
      settings.detection = patch.detection;
      own.add('detection');
    }
  }
  for (const { key } of TRIP_NUMBER_FIELDS) {
    if (!(key in patch)) continue;
    const value = patch[key];
    if (value === null) own.delete(key);
    else if (value !== undefined) {
      settings[key] = value;
      own.add(key);
    }
  }
  const order: (keyof TripSettings)[] = ['detection', ...TRIP_NUMBER_FIELDS.map(({ key }) => key)];
  return { ...held, settings, own: order.filter((key) => own.has(key)) };
}

/**
 * A cleared key has no known install value until the next full unit read answers with one. An
 * explicit value accepted by the same patch is known, so it must not be blanked by older clears.
 */
export function tripDraftAfterPatch(
  unit: Unit,
  patch: TripPatch,
  accepted: ReadonlySet<keyof TripSettings> = new Set(),
): TripDraft {
  const draft = tripDraft(unit);
  if (patch.detection === null || (patch.detection === undefined && accepted.has('detection'))) {
    draft.detection = null;
  }
  for (const { key } of TRIP_NUMBER_FIELDS) {
    if (patch[key] === null || (patch[key] === undefined && accepted.has(key))) {
      draft.values[key] = '';
    }
  }
  return draft;
}

/** Keep a dirty general draft while taking the fresh server read for untouched fields. */
export function mergeGeneralDraft(previous: Unit, held: GeneralDraft, fresh: Unit): GeneralDraft {
  const old = generalDraft(previous);
  const next = generalDraft(fresh);
  const keep = <K extends keyof GeneralDraft>(key: K): GeneralDraft[K] =>
    held[key] !== old[key] ? held[key] : next[key];
  return {
    name: keep('name'),
    plate: keep('plate'),
    vin: keep('vin'),
    icon: keep('icon'),
    color: keep('color'),
    model: keep('model'),
    ident: keep('ident'),
    protocol: keep('protocol'),
  };
}

/**
 * Keep dirty trip fields and fill accepted clears and untouched fields from the fresh read. A
 * field with a pending accepted clear takes the fresh value when blank, but keeps an explicit
 * value typed after the clear so the stale baseline cannot discard it.
 */
export function mergeTripDraft(
  previous: Unit,
  held: TripDraft,
  fresh: Unit,
  awaiting: ReadonlySet<keyof TripSettings>,
): TripDraft {
  const old = tripDraft(previous);
  const next = tripDraft(fresh);
  const values = {} as Record<TripNumberKey, string>;
  for (const { key } of TRIP_NUMBER_FIELDS) {
    const keep = awaiting.has(key)
      ? held.values[key].trim() !== ''
      : held.values[key] !== old.values[key];
    values[key] = keep ? held.values[key] : next.values[key];
  }
  const keepDetection = awaiting.has('detection')
    ? held.detection !== null
    : held.detection !== old.detection;
  return {
    detection: keepDetection ? held.detection : next.detection,
    values,
  };
}

/**
 * A fresh read resolves still-blank accepted clears; an explicit value entered after a clear
 * keeps its pending ownership until its own PATCH is accepted, unless the fresh unit already
 * carries a newer own override for that field.
 */
export function pendingAfterRead(
  awaiting: ReadonlySet<keyof TripSettings>,
  draft: TripDraft,
  fresh?: Unit,
): Set<keyof TripSettings> {
  const keep = new Set<keyof TripSettings>();
  if (
    awaiting.has('detection') &&
    draft.detection !== null &&
    !fresh?.trip.own.includes('detection')
  ) {
    keep.add('detection');
  }
  for (const { key } of TRIP_NUMBER_FIELDS) {
    if (awaiting.has(key) && draft.values[key].trim() !== '' && !fresh?.trip.own.includes(key)) {
      keep.add(key);
    }
  }
  return keep;
}
