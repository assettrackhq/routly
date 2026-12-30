// The same decision drives the real server and the in-browser demo. A name is a
// case-sensitive key; display ordering must never break a tie between templates.
import { type CompatibleUnit, compatibility } from './commandCompatibility.js';
import type { CommandTemplate, MatchedTemplate } from './commandTemplates.js';

type Saved = Pick<
  CommandTemplate,
  'id' | 'name' | 'command' | 'revision' | 'properties' | 'profiles' | 'protocol'
>;
type Member = CompatibleUnit & { id: string };

export function snapshotOf({
  id,
  revision,
  command,
  properties,
  protocol,
  profiles,
}: Saved): MatchedTemplate {
  return { id, revision, command, protocol, profiles, ...(properties && { properties }) };
}

export function resolveCommands<T extends Saved>(units: Member[], templates: T[], name: string) {
  const candidates = templates
    .filter((t) => t.name === name)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  let applicable = false;
  const matches = new Map<string, T>();
  const reasons = new Map<string, string>();
  const bindings = units.map((unit) => {
    const fits = candidates.filter(
      (t) => compatibility(unit, t.command, t.protocol, t.profiles) === null,
    );
    if (fits.length) applicable = true;
    if (fits.length === 1 && fits[0]) matches.set(unit.id, fits[0]);
    else
      reasons.set(
        unit.id,
        fits.length ? 'has multiple matching saved commands' : 'has no matching saved command',
      );
    return [unit.id, fits.map((t) => [t.id, t.revision])] as const;
  });
  // A read-back guard, never a source of payloads. Include ambiguous and missing units too.
  bindings.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const selection = JSON.stringify([name, bindings]);
  return { matches, reasons, selection, applicable };
}

export function namedMenu<T extends Saved>(units: Member[], templates: T[]) {
  const groups = new Map<string, [T, ...T[]]>();
  for (const t of templates) {
    const group = groups.get(t.name);
    if (group) group.push(t);
    else groups.set(t.name, [t]);
  }
  return Array.from(groups, ([name, rows]) => {
    const { matches, selection, applicable } = resolveCommands(units, rows, name);
    const chosen = [...matches.values()];
    // The URL still needs a template id. It never supplies another unit's payload.
    const anchor = chosen[0] ?? rows[0];
    const mixed = chosen.some(
      (t) =>
        t.command !== anchor.command ||
        (t.command === 'custom' && t.properties?.text !== anchor.properties?.text),
    );
    return {
      ...anchor,
      selection,
      mixed: mixed || !chosen.length,
      canTake: matches.size,
      applicable,
    };
  })
    .filter((row) => row.applicable)
    .map(({ applicable: _, ...row }) => row);
}
