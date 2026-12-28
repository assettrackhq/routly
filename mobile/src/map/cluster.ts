// A cluster tap either separates its units with one zoom or, when they share a spot too closely,
// lists them. The map interface exposes the native leaves; this module holds the decision and paging.
import type { Unit } from '@/api/schema';

export interface ClusterSource {
  getClusterLeaves(clusterId: number, limit: number, offset: number): Promise<GeoJSON.Feature[]>;
}

/** The zoom that separates the cluster, or null when it would stay together past the spread zoom. */
export const clusterZoom = (
  expansionZoom: number | null | undefined,
  spreadZoom: number,
): number | null =>
  expansionZoom !== null &&
  expansionZoom !== undefined &&
  Number.isFinite(expansionZoom) &&
  expansionZoom <= spreadZoom
    ? expansionZoom
    : null;

/** All member ids of a cluster, fetched in pages until the native cluster's count is covered. */
export async function clusterMemberIds(
  source: ClusterSource | null | undefined,
  clusterId: number,
  count: number,
): Promise<string[]> {
  if (!source || !Number.isFinite(count) || count <= 0) return [];
  const wanted = Math.floor(count);
  const ids: string[] = [];
  let offset = 0;
  while (offset < wanted) {
    const leaves = await source.getClusterLeaves(clusterId, wanted - offset, offset);
    if (!Array.isArray(leaves) || leaves.length === 0) break;
    let added = 0;
    for (const leaf of leaves) {
      const id = leaf.properties?.id;
      if (typeof id === 'string' && !ids.includes(id)) {
        ids.push(id);
        added += 1;
      }
    }
    offset += leaves.length;
    // A native source that repeats the same page would otherwise keep asking forever.
    if (added === 0) break;
  }
  return ids;
}

/** The displayed units for cluster leaf ids, ignoring leaves filtered out of the current list. */
export const unitsForIds = (ids: readonly string[], units: readonly Unit[]): Unit[] => {
  const byId = new Map(units.map((unit) => [unit.id, unit]));
  return ids.flatMap((id) => {
    const found = byId.get(id);
    return found ? [found] : [];
  });
};
