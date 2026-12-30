import { z } from 'zod';
import {
  commandTemplate,
  commandTemplateCheck,
  commandTemplatePatch,
  commandTemplateRun,
  commandTemplateRunBody,
  commandTemplateRuns,
  commandTemplates,
  groupCommandTemplates,
  newCommandTemplate,
  templateConflict,
  templateQuery,
  templateResultsQuery,
  templateRevision,
} from './commandTemplates.js';
import { apiError } from './primitives.js';
import type { Route } from './route.js';

const failures = { 400: apiError, 401: apiError, 403: apiError, 404: apiError, 413: apiError };
/** No safe MCP template write: saving and run stay behind signed-in sessions on these HTTP routes. */
export const COMMAND_TEMPLATE_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/commands/templates',
    summary: 'Command templates in this organisation, a page at a time.',
    action: null,
    query: templateQuery,
    answers: { 200: commandTemplates, 400: apiError, 401: apiError, 413: apiError },
  },
  {
    method: 'post',
    path: '/v1/commands/templates',
    summary: 'Save a typed command template for a supported device protocol.',
    action: 'commands.template.write',
    body: newCommandTemplate,
    answers: { 201: commandTemplate, ...failures, 409: apiError },
  },
  {
    method: 'get',
    path: '/v1/commands/templates/results',
    summary: 'Submissions with the first page of target outcomes; runId pages one submission.',
    action: null,
    query: templateResultsQuery,
    answers: { 200: commandTemplateRuns, 400: apiError, 401: apiError, 413: apiError },
  },
  {
    method: 'get',
    path: '/v1/commands/templates/results/{id}',
    summary: 'One immutable template submission and all of its per-unit outcomes.',
    action: null,
    answers: { 200: commandTemplateRun, 401: apiError, 404: apiError, 413: apiError },
  },
  {
    method: 'get',
    path: '/v1/commands/templates/{id}',
    summary: 'One live command template, including its current optimistic revision.',
    action: null,
    answers: { 200: commandTemplate, 401: apiError, 404: apiError, 413: apiError },
  },
  {
    method: 'patch',
    path: '/v1/commands/templates/{id}',
    summary: 'Change a command template, conditional on the revision that was read.',
    action: 'commands.template.write',
    body: commandTemplatePatch,
    answers: { 200: commandTemplate, ...failures, 409: templateConflict },
  },
  {
    method: 'delete',
    path: '/v1/commands/templates/{id}',
    summary: 'Move a command template to Trash; its run history remains available.',
    action: 'commands.template.write',
    body: z.strictObject({ revision: templateRevision }).meta({ id: 'DeleteCommandTemplate' }),
    answers: { 200: commandTemplate, ...failures, 409: templateConflict },
  },
  {
    method: 'post',
    path: '/v1/commands/templates/{id}/run',
    summary: 'Run a saved command against one unit or a snapshot of a unit group.',
    action: 'unit.control',
    body: commandTemplateRunBody,
    // A repeated id answers 201 with the stored run: every target has its command or its refusal
    // from the moment the run exists.
    answers: {
      201: commandTemplateRun,
      ...failures,
      409: templateConflict,
    },
  },
  {
    method: 'post',
    path: '/v1/commands/templates/{id}/check',
    summary:
      'What running a saved command against one unit or a unit group would do for every unit; nothing is written, queued or audited.',
    action: 'unit.control',
    body: commandTemplateRunBody,
    answers: { 200: commandTemplateCheck, ...failures, 409: templateConflict },
  },
  {
    method: 'get',
    path: '/v1/unit-groups/{id}/command-templates',
    query: z.object({ byName: z.literal('1').optional() }).meta({ id: 'GroupCommandMenuQuery' }),
    summary:
      'Command templates at least one unit of the group can take and this person may send, each with how many units can take it.',
    action: 'unit.control',
    answers: {
      200: groupCommandTemplates,
      401: apiError,
      403: apiError,
      404: apiError,
      413: apiError,
    },
  },
];
