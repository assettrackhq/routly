import { describe, expect, it, vi } from 'vitest';
import type { Unit } from '@/api/schema';
import { clusterMemberIds, clusterZoom, unitsForIds } from './cluster';

const leaf = (id: unknown): GeoJSON.Feature => ({
  type: 'Feature',
  properties: id === undefined ? {} : { id },
  geometry: { type: 'Point', coordinates: [12, 57.7] },
});

const unit = (id: string): Unit => ({ id, name: id }) as Unit;

describe('cluster expansion decision', () => {
  it('zooms when the expansion zoom is inside the spread limit', () => {
    expect(clusterZoom(11, 14)).toBe(11);
    expect(clusterZoom(14, 14)).toBe(14);
  });

  it('lists the units when expansion is missing, invalid or past the spread limit', () => {
    expect(clusterZoom(null, 14)).toBeNull();
    expect(clusterZoom(undefined, 14)).toBeNull();
    expect(clusterZoom(Number.NaN, 14)).toBeNull();
    expect(clusterZoom(Number.POSITIVE_INFINITY, 14)).toBeNull();
    expect(clusterZoom(15, 14)).toBeNull();
  });
});

describe('cluster member listing', () => {
  it('pages through every cluster leaf without losing a short first page', async () => {
    const getClusterLeaves = vi
      .fn()
      .mockResolvedValueOnce([leaf('unit-1'), leaf('unit-2')])
      .mockResolvedValueOnce([leaf('unit-3'), leaf('unit-4')]);
    const ids = await clusterMemberIds({ getClusterLeaves }, 41, 4);
    expect(ids).toEqual(['unit-1', 'unit-2', 'unit-3', 'unit-4']);
    expect(getClusterLeaves.mock.calls).toEqual([
      [41, 4, 0],
      [41, 2, 2],
    ]);
  });

  it('keeps opaque identifiers once and ignores malformed leaves', async () => {
    const getClusterLeaves = vi.fn(async () => [
      leaf('unit:001/A'),
      leaf('unit:001/A'),
      leaf(42),
      leaf(undefined),
    ]);
    await expect(clusterMemberIds({ getClusterLeaves }, 7, 4)).resolves.toEqual(['unit:001/A']);
  });

  it('stops when a native source cannot answer or the count is unusable', async () => {
    await expect(clusterMemberIds(null, 7, 3)).resolves.toEqual([]);
    await expect(clusterMemberIds({ getClusterLeaves: vi.fn() }, 7, 0)).resolves.toEqual([]);
    await expect(clusterMemberIds({ getClusterLeaves: vi.fn() }, 7, Number.NaN)).resolves.toEqual(
      [],
    );
    const getClusterLeaves = vi.fn(async () => []);
    await expect(clusterMemberIds({ getClusterLeaves }, 7, 3)).resolves.toEqual([]);
    expect(getClusterLeaves).toHaveBeenCalledOnce();
  });
});

describe('cluster members for the current fleet', () => {
  it('returns only displayed units in the cluster order and drops filtered ones', () => {
    const units = [unit('unit-2'), unit('unit-3')];
    expect(unitsForIds(['unit-3', 'missing', 'unit-2'], units).map((item) => item.id)).toEqual([
      'unit-3',
      'unit-2',
    ]);
  });
});
