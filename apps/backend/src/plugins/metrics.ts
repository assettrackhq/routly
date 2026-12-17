import { collectDefaultMetrics } from '@prometheus-io/client';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { timingSafeEqualUtf8 } from 'fleet-telematics-engine';
import { config } from '../config/env.js';
import { type AppMetrics, createAppMetrics, register } from './metricsRegistry.js';

interface MetricsPluginOptions {
  /** Enable default Node.js metrics (default: true) */
  defaultMetrics?: boolean;
  /** Metrics endpoint path (default: /metrics) */
  endpoint?: string;
  /** Prefix for all metrics (default: routly_) */
  prefix?: string;
  /**
   * Bearer token a scraper must present. Unset leaves the endpoint open to
   * anything that can reach the port — see the note on the plugin below.
   */
  token?: string;
}

/**
 * Prometheus metrics plugin for Fastify
 *
 * Provides:
 * - /metrics endpoint for Prometheus scraping
 * - HTTP request metrics (count, duration)
 * - Webhook-specific metrics
 * - Rate limit metrics
 *
 * The endpoint is deliberately outside the session guard — `plugins.ts` lists it
 * in `excludePaths` because a scraper has no session — so nothing else stops a
 * request that reaches this port. It reached the public internet: nginx proxied
 * `/api/` to this service as a catch-all with no `/api/metrics` carve-out, so
 * `/api/metrics` answered 200 to anyone. What that hands out is fleet size,
 * traffic shape, and which ingestion stages are failing.
 *
 * Two things now stand in the way, because either alone can be deployed around:
 * the bundled nginx configs refuse `/api/metrics`, and `METRICS_TOKEN` makes
 * this endpoint require a bearer token for operators fronting the service with
 * something else. Prometheus scrapes `backend:3001` on the internal network and
 * never traverses nginx, so blocking it at the proxy costs nothing.
 */
async function metricsPlugin(fastify: FastifyInstance, options: MetricsPluginOptions) {
  const { defaultMetrics = true, endpoint = '/metrics' } = options;
  const token = options.token?.trim() || undefined;

  if (!token && config.NODE_ENV === 'production') {
    fastify.log.warn(
      { endpoint },
      'METRICS_TOKEN is unset: this endpoint answers anything that can reach the port. ' +
        'The bundled nginx refuses it from the public ingress; set METRICS_TOKEN if ' +
        'anything else fronts this service.'
    );
  }

  // Collect default Node.js metrics (CPU, memory, event loop, etc.)
  if (defaultMetrics) {
    collectDefaultMetrics({ register, prefix: 'routly_' });
  }

  // Create metrics interface
  const metrics: AppMetrics = createAppMetrics();

  // Decorate fastify with metrics
  fastify.decorate('metrics', metrics);

  // Track active connections
  fastify.addHook('onRequest', async () => {
    metrics.incActiveConnections();
  });

  fastify.addHook('onResponse', async (request: FastifyRequest, reply: FastifyReply) => {
    metrics.decActiveConnections();

    // Skip metrics endpoint itself
    if (request.url === endpoint) return;

    const startTime = request.startTime ?? process.hrtime.bigint();
    const durationMs = Number(process.hrtime.bigint() - startTime) / 1_000_000;

    metrics.incHttpRequests(request.method, request.url, reply.statusCode);
    metrics.observeHttpDuration(request.method, request.url, reply.statusCode, durationMs);
  });

  // Register metrics endpoint
  fastify.get(
    endpoint,
    {
      schema: {
        operationId: 'getMetrics',
        summary: 'Get Prometheus metrics',
        description:
          'Prometheus text-format metrics for the backend (HTTP request counts and durations, webhook and ingest counters). For monitoring scrapers, not application data. Requires a Bearer scrape token when one is configured (METRICS_TOKEN), unauthenticated otherwise.',
        tags: ['monitoring'],
        response: {
          200: { type: 'string' },
        },
      },
      // Logged, because a failed scrape is otherwise silent here: the operator
      // debugging "Prometheus says 401" has nothing else to look at.
      onRequest: async (request: FastifyRequest, reply: FastifyReply) => {
        if (!token) return;

        const header = request.headers.authorization ?? '';
        const provided = header.startsWith('Bearer ') ? header.slice(7) : '';

        if (!provided || !timingSafeEqualUtf8(provided, token)) {
          request.log.warn({ ip: request.ip }, 'Rejected an unauthenticated metrics scrape');
          return reply
            .code(401)
            .header('WWW-Authenticate', 'Bearer')
            .type('text/plain')
            .send('Unauthorized\n');
        }
      },
    },
    async (_request, reply) => {
      reply.header('Content-Type', register.contentType);
      return register.metrics();
    }
  );

  fastify.log.info({ endpoint }, 'Metrics plugin initialized');
}

export default fp(metricsPlugin, { name: 'metrics', fastify: '5.x' });

// Type augmentation for Fastify
declare module 'fastify' {
  interface FastifyInstance {
    metrics: AppMetrics;
  }
}
