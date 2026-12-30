// The models a picker offers for one protocol: the fleet's own spellings, the catalogue's
// devices and families, and whatever a person typed. Each catalogue entry names its own
// protocol; a brand never decides it, and a name neither source carries stays as it was typed.
import type { UnitModel, Units } from '@/api/schema';

export const modelKey = (name: string) => name.trim().toLowerCase();

export const modelName = (entry: UnitModel) => `${entry.brand} ${entry.model}`;

export interface ModelOption {
  name: string;
  count: number;
  entry: UnitModel | null;
  family: boolean;
}

type FleetUnit = Pick<Units['vehicles'][number], 'model' | 'protocol' | 'expectedProtocol'>;

/** The catalogue entry a fleet spelling names, by brand and model or by a model unique in it. */
function entryFinder(catalogue: readonly UnitModel[]): (name: string) => UnitModel | null {
  const full = new Map<string, UnitModel>();
  const bare = new Map<string, UnitModel | null>();
  for (const entry of catalogue) {
    full.set(modelKey(modelName(entry)), entry);
    const key = modelKey(entry.model);
    bare.set(key, bare.has(key) ? null : entry);
  }
  return (name) => full.get(modelKey(name)) ?? bare.get(modelKey(name)) ?? null;
}

export function modelOptions({
  protocol,
  units,
  catalogue,
  chosen = [],
}: {
  protocol: string | null;
  units: readonly FleetUnit[];
  catalogue: readonly UnitModel[];
  chosen?: readonly string[];
}): ModelOption[] {
  const entryOf = entryFinder(catalogue);
  const found = new Map<string, ModelOption>();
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
    const entry = entryOf(clean);
    if (entry) named.add(entry.id);
    found.set(key, { name: clean, count, entry, family: entry?.kind === 'family' });
  };
  for (const name of chosen) keep(name, 0);
  for (const unit of units) {
    if ((unit.protocol ?? unit.expectedProtocol) !== protocol) continue;
    keep(unit.model, 1);
  }
  if (protocol !== null) {
    for (const entry of catalogue) {
      if (entry.protocol !== protocol || named.has(entry.id)) continue;
      keep(modelName(entry), 0);
    }
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}
