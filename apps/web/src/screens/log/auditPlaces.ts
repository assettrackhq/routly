// Where the command of an audit row went and the template it came from, by name and by link.
import { m } from '@/paraglide/messages.js';
import { commandOf } from './auditCommands';
import type { AuditRow } from './auditRuns';

/** Names the page can look an id up in: what it already loads for its filters. */
export type Names = {
  units: Map<string, string>;
  groups: Map<string, string>;
  people: Map<string, string>;
};

const SHORT = 6;

/** A thing nothing here has a name for: its kind and the start of its id. */
export const unnamed = (kind: string, id: string) =>
  id.length > SHORT + 2
    ? m.settings_text_target_short({ kind, id: id.slice(0, SHORT) })
    : m.settings_text_target({ kind, id });

/** The unit or the group a command went to; null for a template's own change. */
export function placeLabel(entry: AuditRow, names: Names): string | null {
  const place = commandOf(entry)?.place;
  if (!place?.id) return null;
  if (place.kind === 'unit')
    return names.units.get(place.id) ?? place.name ?? unnamed(m.common_term_unit(), place.id);
  if (place.kind === 'group')
    return names.groups.get(place.id) ?? unnamed(m.settings_term_group(), place.id);
  return unnamed(m.driverGroups_tab_groups(), place.id);
}

/** Where that is in the console: a unit's commands, or the group. Null once it is gone. */
export function placeHref(entry: AuditRow, names: Names): string | null {
  const place = commandOf(entry)?.place;
  if (!place?.id) return null;
  const id = encodeURIComponent(place.id);
  if (place.kind === 'unit') return names.units.has(place.id) ? `/units/${id}?tab=commands` : null;
  if (place.kind === 'group')
    return names.groups.has(place.id) ? `/objects/units?group=${id}` : null;
  return `/objects/drivers/groups?group=${id}`;
}

/** The template's editor, while there is one. */
export function templateHref(entry: AuditRow): string | null {
  const id = commandOf(entry)?.template?.id;
  return id ? `/settings/templates/commands/${encodeURIComponent(id)}` : null;
}
