// Typed management answers for a hosted fixture run. Request text lives only in this handler;
// the shared transport journals the method, path, query and status, never these bodies.
import type { FixtureResponse } from './fixtures';
import type { UnitGroup, UnitImported, UnitImportRow } from './schema';
import { UNIT_PROTOCOLS } from './schema';

export const MANAGEMENT_GROUP: UnitGroup = {
  id: 'g1',
  name: 'Northern fleet',
  unitIds: ['fixture-1'],
  createdAt: '2026-01-01T00:00:00Z',
};

export const MANAGEMENT_WRITES = [
  { method: 'POST', path: '/v1/unit-groups' },
  { method: 'PATCH', path: '/v1/unit-groups/g1' },
  { method: 'POST', path: '/v1/vehicles/import' },
  { method: 'DELETE', path: '/v1/unit-groups/g1' },
] as const;

export const FIXTURE_IMPORT_TEXT = 'ident,name,group\n007,Truck,Север\n008,Fixture refusal,Astana';

const bad = (): FixtureResponse => ({
  status: 400,
  answer: { error: 'The management fixture expected typed rows.' },
});

function bodyOf(init?: RequestInit): Record<string, unknown> | null {
  if (typeof init?.body !== 'string') return null;
  try {
    const body: unknown = JSON.parse(init.body);
    return typeof body === 'object' && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function typedRows(value: unknown): UnitImportRow[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const fields = ['ident', 'protocol', 'name', 'plate', 'model', 'group'] as const;
  const rows: UnitImportRow[] = [];
  for (const candidate of value) {
    if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate))
      return null;
    const record = candidate as Record<string, unknown>;
    if (
      Object.keys(record).some((key) => ![...fields, 'cameraChannels'].includes(key)) ||
      typeof record.ident !== 'string'
    )
      return null;
    const row: UnitImportRow = { ident: record.ident };
    for (const field of fields) {
      const value = record[field];
      if (value === undefined) continue;
      if (typeof value !== 'string') return null;
      if (
        field === 'protocol' &&
        !UNIT_PROTOCOLS.includes(value as UnitImportRow['protocol'] & string)
      )
        return null;
      row[field] = value as UnitImportRow['protocol'] & string;
    }
    if (record.cameraChannels !== undefined) {
      if (typeof record.cameraChannels !== 'number' || !Number.isInteger(record.cameraChannels))
        return null;
      row.cameraChannels = record.cameraChannels;
    }
    rows.push(row);
  }
  return rows;
}

function imported(rows: UnitImportRow[], applied: boolean): UnitImported {
  return {
    lines: rows.map((row) => ({
      ident: row.ident,
      outcome: row.name === 'Fixture refusal' ? 'error' : 'add',
      error: row.name === 'Fixture refusal' ? 'Fixture row refused' : null,
      changes: [],
      unitId: applied && row.name !== 'Fixture refusal' ? `fixture-${row.ident}` : null,
      knocking: false,
    })),
    newGroups: [...new Set(rows.flatMap((row) => (row.group ? [row.group] : [])))],
    applied,
  };
}

function changeGroup(original: UnitGroup, body: Record<string, unknown> | null): UnitGroup | null {
  if (!body || Object.keys(body).some((field) => field !== 'name' && field !== 'unitIds')) {
    return null;
  }
  if (body.name !== undefined && typeof body.name !== 'string') return null;
  if (
    body.unitIds !== undefined &&
    (!Array.isArray(body.unitIds) || body.unitIds.some((id) => typeof id !== 'string'))
  )
    return null;
  return {
    ...original,
    ...(body.name === undefined ? {} : { name: body.name }),
    ...(body.unitIds === undefined ? {} : { unitIds: body.unitIds }),
  } as UnitGroup;
}

export function managementFixture(
  url: URL,
  init: RequestInit | undefined,
  groups: UnitGroup[],
): FixtureResponse | null {
  const method = init?.method?.toUpperCase();
  if (method === 'POST' && url.pathname === '/v1/unit-groups') {
    const created = changeGroup(
      { ...MANAGEMENT_GROUP, id: 'fixture-evidence-group', unitIds: [] },
      bodyOf(init),
    );
    if (!created) return bad();
    groups.push(created);
    return { status: 201, answer: created };
  }
  const edit = url.pathname.match(/^\/v1\/unit-groups\/([^/]+)$/);
  const id = edit?.[1];
  const at = id === undefined ? -1 : groups.findIndex((group) => group.id === id);
  if ((method === 'PATCH' || method === 'DELETE') && id !== undefined) {
    if (at === -1) return { status: 404, answer: { error: 'This unit group is unavailable.' } };
    if (method === 'DELETE') {
      // The held group and its members stay listed, just as they do when a real server refuses.
      return {
        status: 409,
        answer: { error: 'A zone applies to this group alone. Choose another group first.' },
      };
    }
    const original = groups[at];
    if (!original) return bad();
    const changed = changeGroup(original, bodyOf(init));
    if (!changed) return bad();
    groups[at] = changed;
    return { status: 200, answer: changed };
  }
  if (method === 'POST' && url.pathname === '/v1/vehicles/import') {
    const body = bodyOf(init);
    const rows = typedRows(body?.rows);
    if (!rows || (body?.dryRun !== undefined && typeof body.dryRun !== 'boolean')) return bad();
    return { status: 200, answer: imported(rows, body?.dryRun !== true) };
  }
  return null;
}
