import type { Prisma } from '@prisma/client';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  DEFAULT_PROFILES,
  effectiveFuelProfile,
  effectiveTripProfile,
  type FuelProfile,
  type TripProfile,
} from 'fleet-telematics-engine';
import {
  canAccessVehicle,
  getAccessibleGroupIds,
  resolveVehicleScope,
  toVehicleIdFilter,
} from '../../lib/rbac/index.js';
import { requireOrganizationId } from '../../plugins/tenant.js';
import {
  invalidateProfiles,
  KIND_TO_DB,
} from '../../services/analysis-config/AnalysisProfileService.js';
import {
  deleteProfileRow,
  findProfileOwnership,
  findVehicleAssetClass,
  listProfileRows,
  upsertProfileRow,
} from '../../services/analysis-config/store.js';
import { badRequest, notFound } from '../../utils/httpErrors.js';
import { idParam, kindQuery, upsertProfileSchema, vehicleIdParam } from './schemas.js';
import { resolveTarget } from './target.js';

/** Every override this organisation has stored for one kind; group and vehicle rows within the caller's grant. */
export async function listProfiles(fastify: FastifyInstance, request: FastifyRequest) {
  const organizationId = requireOrganizationId(request);
  const { kind } = kindQuery.parse(request.query);
  const [vehicles, groups] = await Promise.all([
    resolveVehicleScope(fastify, request).then(toVehicleIdFilter),
    getAccessibleGroupIds(fastify, request),
  ]);

  const [profiles, resolved] = await Promise.all([
    listProfileRows(fastify, KIND_TO_DB[kind], organizationId, vehicles, groups),
    fastify.analysisProfile.getOrganizationProfile(kind, organizationId),
  ]);

  return {
    kind,
    /** What a fleet that has configured nothing would get. */
    defaults: DEFAULT_PROFILES[kind],
    /**
     * What this fleet gets today. The settings form edits this and sends back
     * only what differs, so a later correction to a shipped default still
     * reaches a fleet that once opened the page.
     */
    effective: resolved?.config ?? DEFAULT_PROFILES[kind],
    profiles,
  };
}

/**
 * What is actually in effect for one vehicle, and which layers produced it.
 *
 * This is the endpoint the settings page needs. An operator looking at a
 * vehicle behaving oddly wants the resolved numbers and the reason for them,
 * not a list of rows they have to merge in their head.
 */
export async function getResolvedProfile(fastify: FastifyInstance, request: FastifyRequest) {
  const organizationId = requireOrganizationId(request);
  const { kind } = kindQuery.parse(request.query);
  const { vehicleId } = vehicleIdParam.parse(request.params);

  const vehicle = await findVehicleAssetClass(fastify, organizationId, vehicleId);
  if (!vehicle || !(await canAccessVehicle(fastify, request, vehicleId))) {
    notFound('Vehicle not found');
  }

  const resolved = await fastify.analysisProfile.getProfile(kind, vehicleId);
  return {
    kind,
    vehicleId,
    // What the calculation runs on: an unpowered unit's fuel is off whatever
    // a layer says, and its trips never ride on ignition; the answer should not
    // pretend otherwise.
    config:
      kind === 'fuel'
        ? effectiveFuelProfile(resolved.config as FuelProfile, vehicle.assetClass)
        : kind === 'trip'
          ? effectiveTripProfile(resolved.config as TripProfile, vehicle.assetClass)
          : resolved.config,
    appliedLayerIds: resolved.appliedLayerIds,
    // An empty list is the honest answer that nothing is configured and the
    // vehicle is running on the shipped defaults.
    isDefault: resolved.appliedLayerIds.length === 0,
  };
}

/**
 * Create or replace the override at one scope.
 *
 * An upsert rather than separate create and update because there is at most one
 * profile per kind and target — the database says so — and asking a caller to
 * discover which verb applies is asking them to race.
 */
export async function upsertProfile(fastify: FastifyInstance, request: FastifyRequest) {
  const organizationId = requireOrganizationId(request);
  const body = upsertProfileSchema.parse(request.body);
  const kind = KIND_TO_DB[body.kind];

  const target = await resolveTarget(fastify, body, organizationId);
  // Validated above against the kind's layer schema; Prisma wants its own type.
  const saved = await upsertProfileRow(fastify, {
    kind,
    scope: body.scope,
    name: body.name,
    config: body.config as Prisma.InputJsonObject,
    target,
  });
  if (INGEST_KINDS.has(body.kind)) await forgetIngestSettings(fastify);
  await invalidateProfiles(fastify.cache, organizationId);
  return saved;
}

/** The kinds ingest reads with the cached device index: the fuel module (#114) and trips (#115). */
const INGEST_KINDS = new Set<string>(['fuel', 'trip']);

/**
 * A write to a kind ingest reads with the cached device index clears it: the
 * next batch runs on what was saved, not on a minute-old copy.
 */
async function forgetIngestSettings(fastify: FastifyInstance) {
  await fastify.cache.delete('device-index:v2');
}

export async function deleteProfile(fastify: FastifyInstance, request: FastifyRequest) {
  const organizationId = requireOrganizationId(request);
  const { id } = idParam.parse(request.params);

  const profile = await findProfileOwnership(fastify, id);
  if (!profile) notFound('Profile not found');

  // A system default is not one tenant's to remove.
  if (profile.scope === 'SYSTEM') badRequest('System defaults cannot be deleted');

  const owner =
    profile.organizationId ?? profile.group?.organizationId ?? profile.vehicle?.organizationId;
  if (organizationId && owner !== organizationId) notFound('Profile not found');

  await deleteProfileRow(fastify, id);
  await invalidateProfiles(fastify.cache, owner ?? organizationId ?? null);
  if (profile.kind === 'FUEL' || profile.kind === 'TRIP') await forgetIngestSettings(fastify);
  return { deleted: true };
}
