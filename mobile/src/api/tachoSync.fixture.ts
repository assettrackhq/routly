// TachoSync import states for the fixtures: linked and healthy, linked with a failing pass, and
// not linked on an install with no key to store one.
import type { FixtureRead } from './fixtures';
import type { TachoSyncState } from './schema';

export const TACHO_SYNC_LINKED: TachoSyncState = {
  configured: true,
  company: { id: 'fixture-company-1', name: 'Nordic Freight' },
  canStore: true,
  checkpoint: '2026-12-27T05:00:00.000Z',
  lastRunAt: '2026-12-28T05:00:00.000Z',
  lastError: null,
  imported: 12,
};

export const TACHO_SYNC_FAILING: TachoSyncState = {
  ...TACHO_SYNC_LINKED,
  lastError: 'vu files: timed out',
};

export const TACHO_SYNC_UNLINKED: TachoSyncState = {
  configured: false,
  company: null,
  canStore: false,
  checkpoint: null,
  lastRunAt: null,
  lastError: null,
  imported: 0,
};

export const tachoSyncReads: readonly FixtureRead[] = [
  { path: '/v1/tacho/sync', answer: TACHO_SYNC_LINKED },
];
