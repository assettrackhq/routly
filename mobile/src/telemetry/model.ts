// Raw telemetry as the list, the replay and the export file read it. Everything here is pure:
// one local day is a reader-zone window, position validity is the device's own parameters, and an
// export keeps each series point's time, position, values and parameters as sent.
import type { Message, SensorSeries, SeriesPoint } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { dayChoices, dayWindow } from '@/lib/format';

/** An inclusive from/to window, both moments as `toISOString` sends them. */
export interface Window {
  from: string;
  to: string;
}

/** The reader's local day, inclusive of both midnight edges. */
export const daySpan = (day: string, zone?: string): Window => dayWindow(day, zone);

/** The days-route query for the strip: the last `days` local days ending today. */
export const stripQuery = (
  today: string,
  zone?: string,
  days = LIMITS.telemetryDays,
): { from: string; to: string } => {
  const choices = dayChoices(Math.max(1, Math.floor(days)), zone, today);
  return { from: choices.at(-1)?.value ?? today, to: today };
};

/** Newest first by device time; equal instants keep the order the server returned. */
export function newestFirst(messages: readonly Message[]): Message[] {
  return messages
    .map((message, order) => ({ message, order, at: Date.parse(message.timestamp) }))
    .sort((one, other) => {
      const oneAt = Number.isFinite(one.at) ? one.at : Number.NEGATIVE_INFINITY;
      const otherAt = Number.isFinite(other.at) ? other.at : Number.NEGATIVE_INFINITY;
      if (oneAt !== otherAt) return otherAt - oneAt;
      return one.order - other.order;
    })
    .map(({ message }) => message);
}

/** The exact moment a message was taken by the device clock; server arrival is not the cursor. */
export function messageMoment(message: Pick<Message, 'timestamp'>): number | null {
  const at = Date.parse(message.timestamp);
  return Number.isFinite(at) ? at : null;
}

/** Two half-windows covering the inclusive window with no gap and no overlap. */
export function narrowerWindows(window: Window): [Window, Window] {
  const from = Date.parse(window.from);
  const to = Date.parse(window.to);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return [window, window];
  const middle = Math.floor((from + to) / 2);
  return [
    { from: new Date(from).toISOString(), to: new Date(middle).toISOString() },
    { from: new Date(middle + 1).toISOString(), to: new Date(to).toISOString() },
  ];
}

/** What a message's own parameters say about whether its position can be placed. */
export type PositionState = 'fixed' | 'invalid' | 'no-fix' | 'invalid-no-fix' | 'none';

/**
 * `position.valid=false` is a message kept on the list but never drawn; `position.fix=false` is
 * the device saying it had no satellite fix; null position is a positionless event. A message
 * with neither parameter and coordinates is placed as sent.
 */
export function positionState(message: Pick<Message, 'position' | 'params'>): PositionState {
  const invalid = message.params['position.valid'] === false;
  const noFix = message.params['position.fix'] === false;
  if (invalid && noFix) return 'invalid-no-fix';
  if (invalid) return 'invalid';
  if (noFix) return 'no-fix';
  if (message.position === null) return 'none';
  return 'fixed';
}

export const positionNote = (state: PositionState): string | null => {
  if (state === 'invalid') return 'Position not valid';
  if (state === 'no-fix') return 'Device reported no fix';
  if (state === 'invalid-no-fix') return 'Position not valid · Device reported no fix';
  if (state === 'none') return 'No position captured';
  return null;
};

/** The coordinate a map may draw, or null for every state that must not be placed. */
export function mapPosition(
  message: Pick<Message, 'position' | 'params'>,
): { latitude: number; longitude: number } | null {
  if (positionState(message) !== 'fixed' || !message.position) return null;
  return { latitude: message.position.latitude, longitude: message.position.longitude };
}

/** The position line as the message carried it, including why it is not placeable. */
export function positionText(message: Pick<Message, 'position' | 'params'>): string {
  const state = positionState(message);
  const note = positionNote(state);
  const bits = [
    note,
    message.position ? `${message.position.latitude}, ${message.position.longitude}` : null,
    message.position && state !== 'none'
      ? `${message.position.speed} km/h · ${message.position.altitude} m · ${message.position.direction}°`
      : null,
    message.position?.satellites === null || message.position === null
      ? null
      : `${message.position.satellites} satellites`,
  ].filter((part): part is string => Boolean(part));
  return bits.join(' · ');
}

/** Every as-sent key and value of a parameter or sensor record, in its original order. */
export function pairsText(record: Record<string, number | string | boolean>): string {
  const pairs = Object.entries(record).map(([key, value]) => `${key}=${JSON.stringify(value)}`);
  return pairs.length > 0 ? pairs.join(' · ') : 'None';
}

/** One exported point: time, position, values and parameters as the series sent them. */
export interface TelemetryRow {
  time: string;
  position: { latitude: number; longitude: number } | null;
  values: Record<string, number>;
  parameters: Record<string, number | string | boolean>;
  alarms: string[];
}

export const exportRows = (series: Pick<SensorSeries, 'points'>): TelemetryRow[] =>
  series.points.map((point: SeriesPoint) => ({
    time: point.at,
    position: point.position ? { ...point.position } : null,
    values: { ...point.values },
    parameters: { ...point.params },
    alarms: [...point.alarms],
  }));

export type ExportFormat = 'csv' | 'json';

export const exportMime = (format: ExportFormat): string =>
  format === 'csv' ? 'text/csv' : 'application/json';

const csvCell = (value: string): string =>
  /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/** The export file always carries time, position, values, parameters and alarms. */
export const telemetryCsv = (rows: readonly TelemetryRow[]): string => {
  const lines = ['time,position,values,parameters,alarms'];
  for (const row of rows) {
    const position = row.position ? `${row.position.latitude},${row.position.longitude}` : '';
    lines.push(
      [
        csvCell(row.time),
        csvCell(position),
        csvCell(JSON.stringify(row.values)),
        csvCell(JSON.stringify(row.parameters)),
        csvCell(JSON.stringify(row.alarms)),
      ].join(','),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
};

export const telemetryJson = (rows: readonly TelemetryRow[]): string =>
  `${JSON.stringify(rows, null, 2)}\n`;

/** A filename that says incomplete before the extension when the server cut the export. */
export function telemetryFilename(
  unitId: string,
  window: Window,
  format: ExportFormat,
  truncated: boolean,
): string {
  const unit = unitId.replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 40) || 'unit';
  const stamp = (iso: string) => iso.replace(/[^0-9]/g, '').slice(0, 14);
  const incomplete = truncated ? '-incomplete' : '';
  return `telemetry-${unit}-${stamp(window.from)}-${stamp(window.to)}${incomplete}.${format}`;
}
