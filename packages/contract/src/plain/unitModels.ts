// A compact catalogue of the device models an installer meets most, so a unit or a command template
// can name one before a fleet carries any. A brand is a maker, not a protocol and not what its
// devices take: every entry says itself which protocol it joins as and what the gateway needs for
// it. Only the models live here — vendor parameter tables and captures stay out of this repository.

import type { UnitProtocol } from '../unitProtocols.js';

export const MODEL_BRANDS = ['Teltonika', 'Streamax'] as const;
export type ModelBrand = (typeof MODEL_BRANDS)[number];

/// A `model` is one device. A `family` stands for a range the catalogue does not list one by one;
/// choosing it names the range, not one device's IOs or sensors.
export const MODEL_KINDS = ['model', 'family'] as const;
export type ModelKind = (typeof MODEL_KINDS)[number];

export interface UnitModelEntry {
  /// Stable across releases; a unit or a template saves the name, not this id.
  id: string;
  brand: ModelBrand;
  /// The model as an installer writes it, without the brand.
  model: string;
  kind: ModelKind;
  /// The protocol units of it join as. Written on the entry, never inferred from the brand.
  protocol: UnitProtocol;
  /// What the gateway has to be told about the device, or null for nothing beyond its protocol.
  profile: string | null;
  /// One sentence on what sets it apart or where support stops, or null for none.
  note: string | null;
}

export const UNIT_MODELS: readonly UnitModelEntry[] = [
  {
    id: 'teltonika-fmb920',
    brand: 'Teltonika',
    model: 'FMB920',
    kind: 'model',
    protocol: 'teltonika',
    profile: null,
    note: 'Seeded FMB920 template: Ignition, Mileage, Power, Battery and Signal sensors.',
  },
  {
    id: 'teltonika-fmb130',
    brand: 'Teltonika',
    model: 'FMB130',
    kind: 'model',
    protocol: 'teltonika',
    profile: null,
    note: 'Seeded FMB130 template: as FMB920, with Input 1 and Temperature sensors.',
  },
  {
    id: 'teltonika-fmc130',
    brand: 'Teltonika',
    model: 'FMC130',
    kind: 'model',
    protocol: 'teltonika',
    profile: null,
    note: 'Seeded FMC130 template: as FMB920, with Input 1 and Temperature sensors.',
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
    id: 'teltonika-fmc650',
    brand: 'Teltonika',
    model: 'FMC650',
    kind: 'model',
    protocol: 'teltonika',
    profile: 'fmc6xx',
    note: 'GNSS status is read from IO 71: name it under the fmc6xx profile on the gateway, by IMEI.',
  },
  {
    id: 'teltonika-family',
    brand: 'Teltonika',
    model: 'Other FMB/FMC tracker',
    kind: 'family',
    protocol: 'teltonika',
    profile: null,
    note: 'Any other Teltonika tracker: the protocol takes it, but its IOs and sensors follow the model.',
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
    id: 'streamax-ad-plus',
    brand: 'Streamax',
    model: 'AD Plus',
    kind: 'family',
    protocol: 'n9m',
    profile: null,
    note: 'A family name some Streamax recorders carry; same protocol as the N9M.',
  },
  {
    id: 'streamax-bus',
    brand: 'Streamax',
    model: 'Bus camera',
    kind: 'family',
    protocol: 'jt808',
    profile: 'streamax-bus',
    note: 'Bus firmware on JT/T 808: only the streamax-bus profile reads its additions, named by terminal ID.',
  },
];

/** Two spellings of one device model: spaces around it and letter case do not tell them apart. */
export const modelKey = (model: string) => model.trim().toLowerCase();

/** Whether a unit of this model is one a template covers. Exact under `modelKey`, never a prefix:
 *  FMC130 does not cover FMC1300. */
export const coversModel = (profiles: readonly string[], model: string) =>
  profiles.some((one) => modelKey(one) === modelKey(model));

/** How an installer writes a catalogue model: the brand and the model. */
export const unitModelName = (entry: UnitModelEntry) => `${entry.brand} ${entry.model}`;

const NAMED = new Map<string, UnitModelEntry>();
const COUNTED = new Map<string, UnitModelEntry | null>();
for (const entry of UNIT_MODELS) {
  NAMED.set(modelKey(unitModelName(entry)), entry);
  const bare = modelKey(entry.model);
  COUNTED.set(bare, COUNTED.has(bare) ? null : entry);
}
for (const [bare, entry] of COUNTED) {
  if (entry && !NAMED.has(bare)) NAMED.set(bare, entry);
}

/** The catalogue entries under the same key as a name, or none: a fleet's own spelling is not
 *  replaced by the catalogue's. A bare model name names the entry only when the catalogue has
 *  exactly one device under it. */
export const catalogueEntryOf = (name: string): UnitModelEntry | null =>
  NAMED.get(modelKey(name)) ?? null;

/** The catalogue's models for one protocol, narrowed by a query over brand and model. */
export function catalogueModels(protocol?: UnitProtocol | null, query = ''): UnitModelEntry[] {
  const needle = modelKey(query);
  return UNIT_MODELS.filter(
    (entry) =>
      (!protocol || entry.protocol === protocol) &&
      (!needle || modelKey(unitModelName(entry)).includes(needle)),
  );
}

/// A unit's model as a picker reads it: its own protocol fields, or a record already narrowed.
export interface FleetModel {
  model: string;
  protocol?: string | null;
  expectedProtocol?: string | null;
}

/** One row of a model picker: what is saved, how many units of the protocol carry it, and the
 *  catalogue entry when the catalogue names it under the same key. */
export interface ModelChoice {
  name: string;
  count: number;
  entry: UnitModelEntry | null;
}

/** Everything a model picker offers for one protocol: what its units carry, what was chosen
 *  already, and the catalogue entries for it. A fleet's spelling beats the catalogue's, and a
 *  choice no unit carries and the catalogue lacks stays exactly as it was typed. A catalogue
 *  entry one choice already names is not listed a second time. */
export function modelChoices({
  protocol,
  fleet,
  chosen = [],
  kinds = MODEL_KINDS,
}: {
  protocol: string | null;
  fleet: readonly FleetModel[];
  chosen?: readonly string[];
  /// Which catalogue entries to offer: only devices where an exact model name is saved.
  kinds?: readonly ModelKind[];
}): ModelChoice[] {
  const found = new Map<string, ModelChoice>();
  const named = new Set<string>();
  const keep = (name: string, count: number) => {
    const clean = name.trim();
    const key = modelKey(clean);
    if (!key) return;
    const held = found.get(key);
    if (held) {
      held.count += count;
      return;
    }
    const entry = catalogueEntryOf(clean);
    if (entry) named.add(entry.id);
    found.set(key, { name: clean, count, entry });
  };
  for (const name of chosen) keep(name, 0);
  for (const unit of fleet) {
    if ((unit.protocol ?? unit.expectedProtocol) !== protocol) continue;
    // A fleet spelling that names a family is not a device model for an exact-match picker.
    const entry = catalogueEntryOf(unit.model);
    if (entry && !kinds.includes(entry.kind)) continue;
    keep(unit.model, 1);
  }
  for (const entry of UNIT_MODELS) {
    if (entry.protocol !== protocol || !kinds.includes(entry.kind)) continue;
    if (named.has(entry.id)) continue;
    keep(unitModelName(entry), 0);
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}
