// An audit row about a command or its template, read as what a person asks of it: where it went,
// from which template, and how it stands now.
import {
  COMMAND_NAMES,
  type CommandAudit,
  type CommandName,
  type CommandState,
  commandAudit,
} from '@routly/contract';
import type { Tone } from '@/components/ui/tone';
import { m } from '@/paraglide/messages.js';
import { COMMAND_LABEL, kindOf, STATE_META } from '@/screens/unit/commands/meta';
import type { Names } from './auditPlaces';
import type { AuditRow } from './auditRuns';
import { deliveryLabel, driverDeliveries } from './driverDelivery';

/** Every command, whoever or whatever it was for: the filter's prefixes, as the server takes them. */
export const COMMANDS = 'unit.command,commands.template,drivers.message,driver-groups.message';

const FAMILIES = COMMANDS.split(',');
/** Whether every prefix asked for is about commands, so the page can show them their own columns. */
export const commandsOnly = (action: string | null): boolean =>
  !!action && action.split(',').every((one) => FAMILIES.some((family) => one.startsWith(family)));

export type Outcome = CommandAudit['targets'][number];
type Place = { kind: 'unit' | 'group' | 'driver-group'; id: string; name: string | null };
export type CommandEntry = {
  label: string;
  /** Null for a template's own change, which goes nowhere. */
  place: Place | null;
  template: { id: string | null; name: string } | null;
  /** What was sent, in words; never a driver's text. */
  kind: string | null;
  models: string[];
  /** One for a unit; for a group, each of its units. */
  outcomes: Outcome[];
};

type Detail = Record<string, unknown>;
const object = (value: unknown): Detail =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Detail) : {};
const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);
const objectOf = (json: string | null): Detail => {
  try {
    return object(JSON.parse(json ?? '{}'));
  } catch {
    return {};
  }
};

const WRITES: Record<string, () => string> = {
  created: m.settings_text_audit_template_created,
  updated: m.settings_text_audit_template_changed,
  deleted: m.settings_text_audit_template_deleted,
};

function driverEntry(row: AuditRow, detail: Detail): CommandEntry {
  const group = row.action === 'driver-groups.message';
  const units = (Array.isArray(detail.selected) ? detail.selected : []).map(object);
  const unitOf = new Map(units.map((one) => [one.driverId, text(one.vehicleId)]));
  const only = units.length === 1 ? text(units[0]?.vehicleId) : null;
  return {
    label: group
      ? m.settings_text_audit_driver_groups_message()
      : m.settings_text_audit_drivers_message(),
    place: group
      ? { kind: 'driver-group', id: row.target ?? '', name: null }
      : only
        ? { kind: 'unit', id: only, name: null }
        : null,
    template: null,
    kind: null,
    models: [],
    outcomes: driverDeliveries(row.detail).map((one) => {
      const state = one.delivery?.state ?? null;
      const failed = state === null && (!!one.error || one.outcome === 'send_failed');
      const refused = state === null && !failed && one.outcome !== 'accepted';
      return {
        unitId: unitOf.get(one.driverId) ?? '',
        unitName: null,
        state: state ?? (failed ? ('failed' as const) : null),
        error: one.error,
        refusal: refused ? deliveryLabel(null, null, one.outcome) : null,
      };
    }),
  };
}

const read = new WeakMap<AuditRow, CommandEntry | null>();

/** The row's command, or null for a row about anything else; a page asks for it cell by cell. */
export function commandOf(row: AuditRow): CommandEntry | null {
  const known = read.get(row);
  if (known !== undefined) return known;
  const entry = entryOf(row);
  read.set(row, entry);
  return entry;
}

function entryOf(row: AuditRow): CommandEntry | null {
  if (!commandsOnly(row.action)) return null;
  const detail = objectOf(row.detail);
  if (row.action.startsWith('driver')) return driverEntry(row, detail);
  const sent = commandAudit.safeParse(detail.sent).data;
  const write = row.action === 'commands.template.write';
  const run = row.action === 'commands.template.run';
  const target = object(detail.target);
  const groupId = text(target.groupId);
  const name = COMMAND_NAMES.find((one) => one === (detail.command ?? detail.name)) as
    | CommandName
    | undefined;
  const written = text(write ? detail.name : detail.templateName);
  const entry: CommandEntry = {
    label: write
      ? (WRITES[String(detail.template)] ?? m.settings_text_audit_template_changed)()
      : groupId
        ? m.settings_text_audit_command_group()
        : row.action === 'unit.command.cancel'
          ? m.settings_text_audit_unit_command_cancel()
          : row.action === 'unit.command.dropped'
            ? m.settings_text_audit_unit_command_dropped()
            : m.settings_text_audit_unit_command(),
    place: write
      ? null
      : groupId
        ? { kind: 'group', id: groupId, name: null }
        : {
            kind: 'unit',
            id: (run ? text(target.unitId) : row.target) ?? '',
            name: sent?.targets[0]?.unitName ?? null,
          },
    template: sent?.template ?? (written ? { id: null, name: written } : null),
    // A removal names the command without what it carried.
    kind: name
      ? detail.properties
        ? kindOf({ name, properties: object(detail.properties) })
        : COMMAND_LABEL[name]()
      : null,
    models: Array.isArray(detail.profiles)
      ? detail.profiles.map(String)
      : [text(detail.profile) ?? []].flat(),
    // The action already says why it was dropped.
    outcomes: (sent?.targets ?? []).map((one) =>
      row.action === 'unit.command.dropped' ? { ...one, error: null } : one,
    ),
  };
  if (!row.outcome) return entry;
  const { unitId, unitName, refusal, matched, matchedLive } = row.outcome;
  return {
    ...entry,
    ...(matched
      ? {
          kind: kindOf({ name: matched.command, properties: matched.properties ?? {} }),
          models: matched.profiles,
          template: written ? { id: matchedLive ? matched.id : null, name: written } : null,
        }
      : {}),
    label: refusal
      ? m.settings_text_audit_command_left_out()
      : m.settings_text_audit_unit_command(),
    place: { kind: 'unit', id: unitId, name: unitName },
    outcomes: [row.outcome],
  };
}

/** A group send opens onto its units. */
export const opensUnits = (row: AuditRow): boolean => {
  const command = row.outcome ? null : commandOf(row);
  return command?.place?.kind === 'group' && command.outcomes.length > 0;
};

/** The rows, with each group send named in `open` followed by one row for each of its units. */
export function openUnits(rows: AuditRow[], open: ReadonlySet<string>): AuditRow[] {
  return rows.flatMap((row) =>
    open.has(row.id) && opensUnits(row)
      ? [
          row,
          ...(commandOf(row)?.outcomes ?? []).map((outcome) => ({
            ...row,
            id: `${row.id}:${outcome.unitId}`,
            inRun: true,
            outcome,
          })),
        ]
      : [row],
  );
}

/** Failures first, then what is still to come, then what is done. */
const ORDER: CommandState[] = ['failed', 'sent', 'queued', 'answered', 'cancelled', 'expired'];

/** How many units stand at each status now, those left out last; a command that is gone has none. */
export function tally(outcomes: Outcome[]): { label: string; tone: Tone; count: number }[] {
  const refused = outcomes.filter((one) => one.refusal).length;
  return [
    ...ORDER.map((state) => ({
      ...STATE_META[state],
      count: outcomes.filter((one) => !one.refusal && one.state === state).length,
    })),
    { label: m.settings_command_term_refused(), tone: 'warning' as const, count: refused },
  ].filter((one) => one.count > 0);
}

/** Why the one command went no further. */
export const reasonOf = (outcomes: Outcome[]): string | null =>
  outcomes.length === 1 ? (outcomes[0]?.refusal ?? outcomes[0]?.error ?? null) : null;

const DRIVER = new Set(['drivers.message', 'driver-groups.message']);

/** Each unit or driver delivery of a send, for the export: name and what became of it. */
export function outcomeDetails(entry: AuditRow, names: Names): [string, string][] {
  if (DRIVER.has(entry.action)) {
    return driverDeliveries(entry.detail).map((one) => {
      const status = deliveryLabel(one.delivery?.state ?? null, one.error, one.outcome);
      return [one.driverId, [status, one.error].filter(Boolean).join(', ')];
    });
  }
  const command = commandOf(entry);
  const outcomes = command?.outcomes ?? [];
  if (outcomes.length === 0 || (outcomes.length === 1 && command?.place?.kind !== 'group'))
    return [];
  return outcomes.map((one) => {
    const name = one.unitName ?? names.units.get(one.unitId) ?? one.unitId;
    const status = one.refusal
      ? m.settings_command_term_refused()
      : one.state
        ? STATE_META[one.state].label
        : null;
    const why = one.refusal ?? one.error;
    return [name, [status, why].filter(Boolean).join(', ')];
  });
}

/** The row in words, as label and value pairs: the page's details and the export's. */
export function commandDetail(entry: CommandEntry): [string, string][] {
  const status = tally(entry.outcomes)
    .map((one) => (entry.outcomes.length > 1 ? `${one.label} ${one.count}` : one.label))
    .join(', ');
  const pairs: [string, string | null][] = [
    [m.settings_term_audit_template(), entry.template?.name ?? null],
    [m.settings_command_table_command(), entry.kind],
    [m.settings_command_field_models(), entry.models.join(', ')],
    [m.settings_table_audit_status(), status],
    [m.settings_term_audit_reason(), reasonOf(entry.outcomes)],
  ];
  return pairs.filter((pair): pair is [string, string] => !!pair[1]);
}
