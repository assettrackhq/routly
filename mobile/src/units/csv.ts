// Spreadsheet text stays here only long enough to become typed rows. Errors name a row, never its contents.
import { UNIT_PROTOCOLS, type UnitImportRow } from '@/api/schema';

type UnitProtocol = NonNullable<UnitImportRow['protocol']>;

export type CsvTable = { headers: string[]; rows: string[][] };
export const IMPORT_FIELDS = [
  'ident',
  'protocol',
  'name',
  'plate',
  'model',
  'cameraChannels',
  'group',
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];
export type ImportColumns = Record<ImportField, number | null>;

export const IMPORT_LABELS: Record<ImportField, string> = {
  ident: 'Device ID',
  protocol: 'Protocol',
  name: 'Name',
  plate: 'Plate',
  model: 'Model',
  cameraChannels: 'Camera channels',
  group: 'Group',
};

function delimiterOf(text: string): ',' | ';' {
  let quoted = false;
  let commas = 0;
  let semicolons = 0;
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at];
    if (char === '"') {
      if (quoted && text[at + 1] === '"') at += 1;
      else quoted = !quoted;
    } else if (!quoted && char === ',') commas += 1;
    else if (!quoted && char === ';') semicolons += 1;
    else if (!quoted && (char === '\n' || char === '\r')) break;
  }
  return semicolons > commas ? ';' : ',';
}

/** Quotes may contain separators and newlines; a doubled quote is a literal quote. */
export function parseCsv(input: string): CsvTable {
  const text = input.startsWith('\uFEFF') ? input.slice(1) : input;
  if (!text.trim()) throw new Error('Paste a CSV header and at least one unit row.');
  const delimiter = delimiterOf(text);
  const records: string[][] = [];
  let record: string[] = [];
  let cell = '';
  let quoted = false;
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at];
    if (quoted) {
      if (char === '"') {
        if (text[at + 1] === '"') {
          cell += '"';
          at += 1;
        } else quoted = false;
      } else cell += char;
    } else if (char === '"' && cell === '') quoted = true;
    else if (char === delimiter) {
      record.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[at + 1] === '\n') at += 1;
      record.push(cell);
      records.push(record);
      record = [];
      cell = '';
    } else cell += char;
  }
  if (quoted) throw new Error('The CSV has an unclosed quoted value.');
  record.push(cell);
  records.push(record);
  if (records.at(-1)?.every((value) => value.trim() === '')) records.pop();
  const headers = records.shift()?.map((value) => value.trim()) ?? [];
  if (!headers.some(Boolean)) throw new Error('The CSV header is empty.');
  return { headers, rows: records };
}

const heading = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
const aliases: Record<ImportField, string[]> = {
  ident: ['ident', 'deviceid', 'terminalid', 'imei', 'dsno'],
  protocol: ['protocol'],
  name: ['name', 'unit', 'unitname'],
  plate: ['plate', 'registration', 'registrationplate'],
  model: ['model'],
  cameraChannels: ['camerachannels', 'channels', 'cameras'],
  group: ['group', 'unitgroup'],
};

export function suggestedColumns(headers: string[]): ImportColumns {
  const normalized = headers.map(heading);
  return Object.fromEntries(
    IMPORT_FIELDS.map((field) => {
      const at = normalized.findIndex((value) => aliases[field].includes(value));
      return [field, at === -1 ? null : at];
    }),
  ) as ImportColumns;
}

export function importRows(table: CsvTable, columns: ImportColumns): UnitImportRow[] {
  const identColumn = columns.ident;
  if (identColumn === null) throw new Error('Choose the Device ID column.');
  if (table.rows.length === 0) throw new Error('The CSV has no unit rows.');
  return table.rows.map((record, at) => {
    const cell = (field: Exclude<ImportField, 'ident'>): string | undefined => {
      const column = columns[field];
      const value = column === null ? '' : (record[column] ?? '').trim();
      return value || undefined;
    };
    const ident = (record[identColumn] ?? '').trim();
    const protocol = cell('protocol');
    if (protocol && !UNIT_PROTOCOLS.includes(protocol as UnitProtocol)) {
      throw new Error(`Row ${at + 2}: protocol must be jt808, teltonika or n9m.`);
    }
    const channels = cell('cameraChannels');
    const cameraChannels = channels === undefined ? undefined : Number(channels);
    if (cameraChannels !== undefined && !Number.isInteger(cameraChannels)) {
      throw new Error(`Row ${at + 2}: camera channels must be a whole number.`);
    }
    return {
      ident,
      ...(protocol === undefined ? {} : { protocol: protocol as UnitProtocol }),
      ...(cell('name') === undefined ? {} : { name: cell('name') }),
      ...(cell('plate') === undefined ? {} : { plate: cell('plate') }),
      ...(cell('model') === undefined ? {} : { model: cell('model') }),
      ...(cameraChannels === undefined ? {} : { cameraChannels }),
      ...(cell('group') === undefined ? {} : { group: cell('group') }),
    };
  });
}
