// The zones a place names, shared by the alert calculators and the geofence layer.
import type { AlertZone } from '@routly/contract';

export type Place = Pick<AlertZone, 'zoneIds' | 'groupIds'>;

/// The zones a trigger or filter names, its groups read as their zones now: each once, its own
/// zones first.
export function placeIds(place: Place, members: Map<string, string[]>): string[] {
  return [...new Set([...place.zoneIds, ...place.groupIds.flatMap((g) => members.get(g) ?? [])])];
}
