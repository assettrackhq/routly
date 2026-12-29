// What a proposed write would change, described from fleet rows the server reads: the model's
// words are data and never become the summary or a target name.
import type { AssistantProposalTarget } from '@routly/contract';
import { getAlert } from '../domain/alerts/index.js';
import { getDashboard, getSavedReport } from '../domain/dashboards/index.js';
import { findCard } from '../domain/events/index.js';
import { listUnitGroups, listUnits } from '../domain/fleet/index.js';
import { installZone } from '../domain/settings/index.js';
import { getZone, listZoneGroups, listZones } from '../domain/zones/index.js';
import { displayText } from '../infra/redact.js';

type TargetKind = AssistantProposalTarget['kind'];
type Target = AssistantProposalTarget;

const NAME_MOST = 80;

const clean = (value: unknown): string =>
  typeof value === 'string'
    ? displayText(value).replace(/\s+/g, ' ').trim().slice(0, NAME_MOST)
    : '';

const target = (kind: TargetKind, id: string, name: string): Target => ({ kind, id, name });

const one = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null;

async function unitTargets(ids: string[]): Promise<Target[]> {
  if (!ids.length) return [];
  const zone = await installZone();
  const found = await listUnits(zone, ids);
  const byId = new Map(found.map((unit) => [unit.id, unit]));
  return ids.map((id) => target('unit', id, clean(byId.get(id)?.name)));
}

async function eventTarget(id: string): Promise<Target> {
  const found = await findCard(id);
  return target('event', id, clean(found?.vehicleName));
}

async function zoneTarget(id: string): Promise<Target> {
  const found = await getZone(id);
  return target('zone', id, clean(found?.name));
}

async function groupTarget(tool: string, id: string): Promise<Target> {
  const zoneGroup = tool.includes('zone_group');
  const groups = zoneGroup ? await listZoneGroups() : await listUnitGroups();
  const found = groups.find((group) => group.id === id);
  return target(zoneGroup ? 'zoneGroup' : 'unitGroup', id, clean(found?.name));
}

async function otherTarget(tool: string, id: string): Promise<Target> {
  if (tool === 'share_clip') return target('other', id, 'clip');
  if (tool === 'run_report' || tool === 'update_saved_report' || tool === 'delete_saved_report') {
    const found = await getSavedReport(id);
    return target('report', id, clean(found?.name));
  }
  if (tool === 'update_dashboard' || tool === 'delete_dashboard') {
    const found = await getDashboard(id);
    return target('dashboard', id, clean(found?.name));
  }
  if (tool === 'save_alert' || tool === 'delete_alert') {
    const found = await getAlert(id);
    return target('alert', id, clean(found?.name));
  }
  return target('other', id, '');
}

const CREATED_KIND: Record<string, TargetKind> = {
  add_unit: 'unit',
  save_report: 'report',
  save_dashboard: 'dashboard',
  save_unit_group: 'unitGroup',
  save_zone_group: 'zoneGroup',
  save_zone: 'zone',
  save_alert: 'alert',
};

/// Resolve every entity a write's arguments address, using ids and names the server already knows.
export async function proposalTargets(
  tool: string,
  args: Record<string, unknown>,
): Promise<Target[]> {
  const targets: Target[] = [];
  const seen = new Set<string>();
  const push = (one: Target) => {
    const key = `${one.kind}:${one.id}:${one.name}`;
    if (!seen.has(key)) {
      seen.add(key);
      targets.push(one);
    }
  };
  const unitId = one(args.unitId) ?? one(args.vehicleId);
  if (unitId) {
    if (tool === 'comment_on_trip') {
      const begin = one(args.begin) ?? '';
      const units = await unitTargets([unitId]);
      push(target('trip', `${unitId}@${begin}`, units[0]?.name ?? ''));
    } else for (const unit of await unitTargets([unitId])) push(unit);
  }
  const eventId = one(args.eventId);
  if (eventId) push(await eventTarget(eventId));
  const zoneId = one(args.zoneId);
  if (zoneId) push(await zoneTarget(zoneId));
  const groupId = one(args.groupId);
  if (groupId) push(await groupTarget(tool, groupId));
  for (const key of ['alertId', 'reportId', 'dashboardId', 'mediaId'] as const) {
    const id = one(args[key]);
    if (id) push(await otherTarget(tool, id));
  }
  if (Array.isArray(args.unitIds)) {
    const ids = args.unitIds.filter((id): id is string => typeof id === 'string');
    for (const unit of await unitTargets(ids.slice(0, 20))) push(unit);
  }
  if (Array.isArray(args.zoneIds)) {
    const wanted = new Set(args.zoneIds.filter((id): id is string => typeof id === 'string'));
    if (wanted.size) {
      for (const zone of await listZones()) {
        if (wanted.has(zone.id)) push(target('zone', zone.id, clean(zone.name)));
      }
    }
  }
  if (tool === 'import_units' && Array.isArray(args.rows)) {
    push(target('unit', '', `${args.rows.length} units`));
  }
  const kind = CREATED_KIND[tool];
  if (kind && !targets.length) {
    const id = one(args.zoneId) ?? one(groupId) ?? one(args.alertId) ?? '';
    push(target(kind, id, ''));
  }
  if (tool === 'update_settings') push(target('settings', 'settings', 'Settings'));
  return targets;
}

/// The server's own sentence: a fixed tool title plus the resolved entity names as plain labels.
export function proposalSummary(title: string, targets: Target[]): string {
  const names = targets.map((one) => one.name).filter((name) => name !== '');
  return names.length ? `${title}: ${names.join(', ')}` : `${title}.`;
}
