// Find passage search, clip requests and the finished clip for the features fixture. Only the
// exact paths and methods the Find and media screens use are answered; everything else falls through.
import { LIMITS } from '../../config/limits';
import type { FixtureReply } from '../fixtures';
import {
  type Allowed,
  type ApiError,
  type MediaItem,
  type NewPull,
  type Pass,
  type Passes,
  type SdRequest,
  type SdRequests,
  type StoryComments,
  type Unit,
  type Units,
} from '../schema';
import { fixtureUnit } from '../unit.fixture';
import { sensorHistoryReply } from './sensorHistory';

const CHANNELS: Unit['channels'] = [
  { name: 'Front', on: true },
  { name: 'Cabin', on: true },
];

const UNITS: Units = {
  vehicles: [1, 2, 3].map((index) => ({
    ...fixtureUnit(index),
    channels: CHANNELS.map((channel) => ({ ...channel })),
  })),
};

const PASSES: readonly Pass[] = [
  { vehicleId: 'fixture-2', at: '2026-12-24T06:52:00.000Z', metres: 180, position: { speed: 42 } },
  { vehicleId: 'fixture-1', at: '2026-12-24T07:05:00.000Z', metres: 320, position: { speed: 37 } },
  { vehicleId: 'fixture-3', at: '2026-12-24T07:18:00.000Z', metres: 460, position: { speed: 51 } },
];

const CLIP: MediaItem = {
  id: 'fixture-clip-1',
  ident: 'pull-fixture-2-1',
  vehicleId: 'fixture-2',
  vehicleName: 'Evidence vehicle 2',
  eventId: null,
  recordingId: null,
  kind: 'other',
  source: 'sd',
  channel: 1,
  startedAt: '2026-12-24T06:56:00.000Z',
  durationMs: 180_000,
  sizeBytes: 2_400_000,
  status: 'ready',
  contentType: 'application/octet-stream',
  fileName: 'fixture-clip.bin',
  expiresAt: null,
  heldUntil: null,
  heldReason: null,
  heldByName: null,
  heldAt: null,
  title: 'SD pull around the pass',
  shared: false,
  story: {
    kind: 'pull',
    id: 'fixture-pull-1',
    by: 'Evidence Reader',
    at: '2026-12-24T07:42:00.000Z',
  },
  eventType: null,
};

let pulled: SdRequest | null = null;

const askFor = (body: Partial<NewPull>): SdRequest => {
  const vehicleId = typeof body.vehicleId === 'string' ? body.vehicleId : 'fixture-2';
  const unit = UNITS.vehicles.find((one) => one.id === vehicleId);
  return {
    id: 'fixture-pull-1',
    vehicleId,
    vehicleName: unit?.name ?? 'Evidence vehicle',
    channels: Array.isArray(body.channels) ? body.channels : [1],
    from: typeof body.from === 'string' ? body.from : '2026-12-24T06:46:00.000Z',
    to: typeof body.to === 'string' ? body.to : '2026-12-24T07:16:00.000Z',
    mode: body.mode === 'now' ? 'now' : 'when_online',
    quality: body.quality === 'hd' ? 'hd' : 'sd',
    status: 'done',
    progress: 1,
    sizeBytes: CLIP.sizeBytes,
    mediaIds: [CLIP.id],
    error: null,
    askedBy: 'Evidence Reader',
    askedAt: '2026-12-24T07:40:00.000Z',
    attempts: 1,
    dueAt: null,
    sentAt: '2026-12-24T07:42:00.000Z',
    eventId: null,
  };
};

export const findSearchReply: FixtureReply = (url, init) => {
  const method = init?.method?.toUpperCase() ?? 'GET';
  if (method === 'GET' && url.pathname === '/v1/users/allowed') {
    const answer = sensorHistoryReply(url, init);
    if (!answer || answer.status !== 200) return answer;
    const allowed = answer.answer as Allowed;
    if (allowed.allowed.includes('sd.request')) return answer;
    return {
      status: 200,
      answer: { ...allowed, allowed: [...allowed.allowed, 'sd.request'] } satisfies Allowed,
    };
  }
  if (method === 'GET' && url.pathname === '/v1/vehicles') {
    return { status: 200, answer: UNITS };
  }
  if (method === 'GET' && url.pathname === '/v1/passes') {
    const lat = url.searchParams.get('lat');
    if (lat === '36.74') {
      return {
        status: 400,
        answer: { error: 'The place is outside the searchable area.' } satisfies ApiError,
      };
    }
    if (lat === '36.75') {
      return {
        status: 503,
        answer: { error: 'Fixture install is offline.' } satisfies ApiError,
      };
    }
    if (lat === '36.73') return { status: 200, answer: { passes: [] } satisfies Passes };
    if (lat !== '36.72') return null;
    const chosen = url.searchParams.get('units');
    const ids = chosen ? chosen.split(',') : null;
    const passes = ids ? PASSES.filter((pass) => ids.includes(pass.vehicleId)) : [...PASSES];
    return { status: 200, answer: { passes } satisfies Passes };
  }
  if (method === 'POST' && url.pathname === '/v1/sd/requests') {
    try {
      const body = JSON.parse(String(init?.body)) as Partial<NewPull>;
      pulled = askFor(body);
      return { status: 201, answer: pulled };
    } catch {
      return { status: 400, answer: { error: 'Invalid pull body.' } satisfies ApiError };
    }
  }
  if (method === 'GET' && url.pathname === '/v1/sd/requests') {
    const page = Number(url.searchParams.get('page') ?? '1') || 1;
    const pageSize =
      Number(url.searchParams.get('pageSize') ?? String(LIMITS.pageSize)) || LIMITS.pageSize;
    const requests = pulled ? [pulled] : [];
    const answer: SdRequests = { requests, total: requests.length, page, pageSize };
    return { status: 200, answer };
  }
  if (method === 'GET' && url.pathname === `/v1/media/${CLIP.id}`) {
    return { status: 200, answer: CLIP };
  }
  if (method === 'GET' && url.pathname === `/v1/media/${CLIP.id}/comments`) {
    return { status: 200, answer: { comments: [] } satisfies StoryComments };
  }
  return null;
};
