import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AlertOverride } from 'fleet-telematics-engine';
import { deepMerge } from 'fleet-telematics-engine';
import { requireOrganizationId } from '../../plugins/tenant.js';
import { listVisibleAlertEventTypes } from '../../services/analysis-config/store.js';
import { badRequest } from '../../utils/httpErrors.js';

/**
 * Every alert this fleet can receive, with the settings actually in force.
 *
 * The settings page cannot be built from the event types alone: those are the
 * global definitions, and what an operator needs to see is their own fleet's
 * numbers. Nor can it be built from the overrides alone, which only exist for
 * the alerts somebody has already touched. This returns the join — the whole
 * list, each with its effective values and a flag for whether the fleet has
 * changed it — so the page renders from one request and a reset is visibly
 * different from a value that merely happens to match the default.
 */
export async function listAlertSettings(fastify: FastifyInstance, request: FastifyRequest) {
  const organizationId = requireOrganizationId(request);
  if (!organizationId) badRequest('No organisation in scope');

  const [eventTypes, resolved] = await Promise.all([
    listVisibleAlertEventTypes(fastify, organizationId),
    fastify.analysisProfile.getOrganizationProfile('alerts', organizationId),
  ]);

  const overrides = resolved.config;

  return {
    alerts: eventTypes.map((eventType) => {
      const override: AlertOverride | undefined = overrides[eventType.slug];
      const baseTriggerConfig = eventType.triggerConfig as Record<string, unknown>;

      return {
        slug: eventType.slug,
        name: eventType.name,
        description: eventType.description,
        domain: eventType.domain,
        triggerType: eventType.triggerType,
        severity: eventType.severity,
        /** What the alert does today, after the fleet's changes. */
        effective: {
          triggerConfig: override?.triggerConfig
            ? deepMerge(baseTriggerConfig, override.triggerConfig)
            : baseTriggerConfig,
          isEnabled: override?.isEnabled ?? true,
        },
        /** What it would do if the fleet reset it. */
        defaults: {
          triggerConfig: baseTriggerConfig,
          isEnabled: true,
        },
        isCustomised: Boolean(override),
      };
    }),
  };
}
