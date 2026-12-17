import { LAYER_SCHEMAS } from 'fleet-telematics-engine';
import { z } from 'zod';

/**
 * The kinds the API accepts, which is the kinds the pipeline actually reads.
 *
 * A kind joins this list when its wiring lands, not before: a settings page
 * that stores an override, returns 200 with a version and changes nothing is
 * worse than one that is missing a section.
 *
 * `calculators` joined when the interval engine started reading the ladder in
 * production; `fuel` when FuelCalculator and the consumption figures did (#114).
 */
const PROFILE_KINDS = ['trip', 'scoring', 'alerts', 'calculators', 'fuel'] as const;

const KIND_DESCRIPTION =
  'Profile kind: trip (trip detection), scoring (driving score), alerts (per-alert overrides) or calculators (interval engine thresholds) or fuel (the fuel module: tanks, fill and drain detection, filtration and consumption method).';

export const kindQuery = z.object({
  kind: z.enum(PROFILE_KINDS).describe(KIND_DESCRIPTION),
});

export const vehicleIdParam = z.object({ vehicleId: z.string().min(1).describe('Vehicle ID.') });
export const idParam = z.object({
  id: z.string().min(1).describe('Analysis profile override ID.'),
});

/**
 * An override, and where it applies.
 *
 * The config is validated against the kind's layer schema rather than accepted
 * as free JSON: a threshold that is a string, or an idle timeout of a year,
 * fails here rather than in the middle of the ingest path a day later. The
 * organisation is never taken from the body — it comes from the tenant, so a
 * caller cannot write a profile into somebody else's fleet.
 */
export const upsertProfileSchema = z
  .discriminatedUnion('scope', [
    z.object({ scope: z.literal('ORGANIZATION').describe('Applies to the whole organization.') }),
    z.object({
      scope: z.literal('GROUP').describe('Applies to one vehicle group.'),
      groupId: z.string().min(1).describe('Group ID the override applies to.'),
    }),
    z.object({
      scope: z.literal('VEHICLE').describe('Applies to one vehicle.'),
      vehicleId: z.string().min(1).describe('Vehicle ID the override applies to.'),
    }),
  ])
  .and(
    z.object({
      kind: z.enum(PROFILE_KINDS).describe(KIND_DESCRIPTION),
      name: z
        .string()
        .max(120)
        .optional()
        .describe('Optional label for the override, up to 120 characters.'),
      config: z
        .record(z.string(), z.unknown())
        .describe(
          'Override values, validated against the kind schema; this replaces the previous config at this scope and is layered over inherited values. Use listAnalysisProfiles to see the defaults and the shape.'
        ),
    })
  )
  .superRefine((value, ctx) => {
    const result = LAYER_SCHEMAS[value.kind].safeParse(value.config);
    if (result.success) return;

    for (const issue of result.error.issues) {
      ctx.addIssue({
        code: 'custom',
        path: ['config', ...issue.path],
        message: issue.message,
      });
    }
  });
