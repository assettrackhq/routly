// Tachograph files for the hosted fixture: a full vehicle-unit file, a damaged driver card, an
// unmatched partial vehicle unit file, and a company-card overview. The filtered queries are the
// ones the files screen requests from them.
import { LIMITS } from '../config/limits';
import type { FixtureRead } from './fixtures';
import type { TachoFile, TachoFileDetail, TachoFileList } from './schema';

const VERIFIER = 'Routly Tachograph Reader 1.4';

const VU_FULL: TachoFile = {
  id: 'fixture-file-1',
  kind: 'vu',
  fileName: 'evidence-vu-full.ddd',
  size: 184_320,
  sha256: '3a7bd3e2360a3d29eea436fcfb7e44c735d117c42d1c1835420b6b9942dd4f1b',
  source: 'upload',
  receivedAt: '2026-12-20T09:15:00.000Z',
  downloadedAt: '2026-12-15T06:00:00.000Z',
  firstDay: '2026-12-01',
  lastDay: '2026-12-15',
  completeness: 'full',
  generation: 'gen2v2',
  cardType: null,
  signature: 'valid',
  identity: {
    vin: 'VINFIXTURE1',
    plate: 'CI-1',
    plateNation: 'ESP',
    cardNumber: null,
    cardNation: null,
  },
  vehicle: { id: 'fixture-1', name: 'Evidence vehicle 1' },
  driver: null,
};

const CARD_DAMAGED: TachoFile = {
  id: 'fixture-file-2',
  kind: 'card',
  fileName: 'evidence-card-damaged.ddd',
  size: 40_960,
  sha256: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
  source: 'upload',
  receivedAt: '2026-12-21T10:00:00.000Z',
  downloadedAt: null,
  firstDay: '2026-11-20',
  lastDay: '2026-12-20',
  completeness: 'damaged',
  generation: null,
  cardType: 'driver',
  signature: 'invalid',
  identity: {
    vin: null,
    plate: null,
    plateNation: null,
    cardNumber: 'D1234567',
    cardNation: 'ESP',
  },
  vehicle: null,
  driver: { id: 'fixture-driver-2', name: 'Evidence driver 2' },
};

const VU_UNMATCHED: TachoFile = {
  id: 'fixture-file-3',
  kind: 'vu',
  fileName: null,
  size: 51_200,
  sha256: '4e07408562bedb8b60ce05c1decfe3ad16b72230967de01f640b7e4729b49fce',
  source: 'tachosync',
  receivedAt: '2026-12-22T07:30:00.000Z',
  downloadedAt: '2026-12-20T05:00:00.000Z',
  firstDay: '2026-12-05',
  lastDay: '2026-12-20',
  completeness: 'partial',
  generation: 'gen2',
  cardType: null,
  signature: 'chain_incomplete',
  identity: {
    vin: 'VINFIXTUREUNKNOWN',
    plate: 'UN-42',
    plateNation: 'PRT',
    cardNumber: null,
    cardNation: null,
  },
  vehicle: null,
  driver: null,
};

const CARD_OVERVIEW: TachoFile = {
  id: 'fixture-file-4',
  kind: 'card',
  fileName: 'evidence-card-overview.ddd',
  size: 8_192,
  sha256: '2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae',
  source: 'upload',
  receivedAt: '2026-12-23T08:00:00.000Z',
  downloadedAt: '2026-12-22T12:00:00.000Z',
  firstDay: null,
  lastDay: null,
  completeness: 'overview_only',
  generation: 'gen1',
  cardType: 'company',
  signature: 'unchecked',
  identity: {
    vin: null,
    plate: null,
    plateNation: null,
    cardNumber: 'C0000042',
    cardNation: 'ESP',
  },
  vehicle: null,
  driver: null,
};

export const TACHO_FILES: readonly TachoFile[] = [
  VU_FULL,
  CARD_DAMAGED,
  VU_UNMATCHED,
  CARD_OVERVIEW,
];

const WARNINGS: Record<string, string[]> = {
  [CARD_DAMAGED.id]: ['Record 7: checksum mismatch; the file could not be read to the end.'],
  [VU_UNMATCHED.id]: ['Certificate chain: 2 certificates are not in the file.'],
  [CARD_OVERVIEW.id]: ['No activity records: only the card overview was downloaded.'],
};

export const tachoFileDetailOf = (id: string): TachoFileDetail | null => {
  const file = TACHO_FILES.find((entry) => entry.id === id);
  if (!file) return null;
  return { file, warnings: WARNINGS[id] ?? [], verifier: VERIFIER };
};

const list = (files: readonly TachoFile[]): TachoFileList => ({
  files: [...files],
  total: files.length,
  page: 1,
  pageSize: LIMITS.pageSize,
});

const PAGE = [
  ['page', '1'],
  ['pageSize', String(LIMITS.pageSize)],
] as const;

const filtered = (predicate: (file: TachoFile) => boolean): TachoFileList =>
  list(TACHO_FILES.filter(predicate));

export const TACHO_FILES_ALL = list(TACHO_FILES);
export const TACHO_FILES_CARD = filtered((file) => file.kind === 'card');
export const TACHO_FILES_MATCHED = filtered((file) => Boolean(file.vehicle ?? file.driver));
export const TACHO_FILES_UNMATCHED = filtered((file) => !file.vehicle && !file.driver);
export const TACHO_FILES_VEHICLE = filtered((file) => file.vehicle?.id === 'fixture-1');
export const TACHO_FILES_DRIVER = filtered((file) => file.driver?.id === 'fixture-driver-2');
export const TACHO_FILES_UNMATCHED_VU = filtered(
  (file) => file.kind === 'vu' && !file.vehicle && !file.driver,
);

const queries = {
  all: PAGE,
  card: [['kind', 'card'], ...PAGE] as const,
  matched: [['matched', 'true'], ...PAGE] as const,
  unmatched: [['matched', 'false'], ...PAGE] as const,
  vehicle: [['vehicleId', 'fixture-1'], ...PAGE] as const,
  driver: [['driverId', 'fixture-driver-2'], ...PAGE] as const,
  unmatchedVu: [['kind', 'vu'], ['matched', 'false'], ...PAGE] as const,
};

export const TACHO_FILES_QUERIES = queries;

export const tachoFilesReads: readonly FixtureRead[] = [
  { path: '/v1/tacho/files', query: queries.all, answer: TACHO_FILES_ALL },
  { path: '/v1/tacho/files', query: queries.card, answer: TACHO_FILES_CARD },
  { path: '/v1/tacho/files', query: queries.matched, answer: TACHO_FILES_MATCHED },
  { path: '/v1/tacho/files', query: queries.unmatched, answer: TACHO_FILES_UNMATCHED },
  { path: '/v1/tacho/files', query: queries.vehicle, answer: TACHO_FILES_VEHICLE },
  { path: '/v1/tacho/files', query: queries.driver, answer: TACHO_FILES_DRIVER },
  { path: '/v1/tacho/files', query: queries.unmatchedVu, answer: TACHO_FILES_UNMATCHED_VU },
  ...TACHO_FILES.map((file) => ({
    path: '/v1/tacho/files/{id}',
    params: { id: file.id },
    answer: tachoFileDetailOf(file.id),
  })),
];
