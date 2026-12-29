// A saved command is the same typed question as one sent from a unit. Its run stores the target
// membership and compatibility decisions, including refusals that never enter the device queue.
import { z } from 'zod';
import {
  COMMAND_NAMES,
  COMMAND_STATES,
  COMMANDS_BY_PROTOCOL,
  type CommandName,
  expectedRemovalIds,
  expectedRemovals,
  unitCommand,
  unitCommandBody,
} from './commands.js';
import type { DeviceProtocol } from './ingest.js';
import { TEMPLATE_REVISION_CONFLICT } from './plain/commands.js';

export type { CommandName as CommandTemplateName } from './commands.js';

import { answer, apiError, isoDate, paged, pageQuery } from './primitives.js';
import type { Route } from './route.js';

export const SUPPORTED_PROTOCOLS = (Object.keys(COMMANDS_BY_PROTOCOL) as DeviceProtocol[]).filter(
  (protocol) => COMMANDS_BY_PROTOCOL[protocol].length > 0,
);
export type SupportedProtocol = (typeof SUPPORTED_PROTOCOLS)[number];
export const templateRevision = z.number().int().min(1);

/// A 409 on a saved template's write, check or run. A template that moved on under the caller
/// carries the stable code; another conflict — a run id another command holds, a group or
/// its receivers changed since the check — is refused in prose alone.
export const templateConflict = answer({
  error: z.string(),
  code: z
    .literal(TEMPLATE_REVISION_CONFLICT)
    .optional()
    .describe('Present when the template changed since the revision that was read.'),
}).meta({ id: 'CommandTemplateConflict' });
export type CommandTemplateConflict = z.infer<typeof templateConflict>;

/** The longest name of a template, and the longest model it covers. */
export const TEMPLATE_TITLE = 120;
const title = z.string().trim().min(1).max(TEMPLATE_TITLE);
/** How many models one template covers. Protects the server: the list is copied into every run and
 *  named in full in every refusal, and a protocol's whole device family still fits. */
export const TEMPLATE_MODELS = 50;
/** Two spellings of one device model: spaces around it and letter case do not tell them apart. */
export const modelKey = (model: string) => model.trim().toLowerCase();
/** Whether a unit of this model is one the template is for. */
export const coversModel = (profiles: string[], model: string) =>
  profiles.some((one) => modelKey(one) === modelKey(model));

const profiles = z
  .array(title)
  .min(1, 'choose at least one model')
  .max(TEMPLATE_MODELS, `a template covers at most ${TEMPLATE_MODELS} models`)
  .refine((all) => new Set(all.map(modelKey)).size === all.length, 'each model is named once')
  .describe('The unit models it is for, each compared case-insensitively at submission.');
const questionShape = {
  command: z.enum(COMMAND_NAMES),
  protocol: z.enum(SUPPORTED_PROTOCOLS),
  profiles,
  properties: z.record(z.string(), z.unknown()).optional(),
};
/** Fields stay identical to unitCommandBody; `command` is its `name` discriminator. */
const templateVariant = (variant: z.ZodObject<{ name: z.ZodLiteral<CommandName> }>) =>
  variant.omit({ name: true }).extend({
    command: variant.shape.name,
    protocol: z.enum(SUPPORTED_PROTOCOLS),
    profiles,
  });
const questionVariants = unitCommandBody.options.map((variant) => templateVariant(variant));
const firstQuestion = templateVariant(unitCommandBody.options[0]);
const commandQuestion = z
  .discriminatedUnion('command', [firstQuestion, ...questionVariants.slice(1)])
  .meta({ id: 'CommandTemplateQuestion' });
export type CommandQuestion = {
  command: CommandName;
  protocol: SupportedProtocol;
  profiles: string[];
  properties?: Record<string, unknown>;
};

export const commandTemplate = answer({
  id: z.string(),
  name: z.string(),
  ...questionShape,
  revision: templateRevision,
  ownerId: z.string().nullable(),
  ownerName: z.string().nullable(),
  createdBy: z.string().nullable(),
  createdByName: z.string().nullable(),
  createdAt: isoDate,
  updatedAt: isoDate,
}).meta({ id: 'CommandTemplate' });
export type CommandTemplate = z.infer<typeof commandTemplate>;
export const commandTemplates = answer({ templates: z.array(commandTemplate), ...paged }).meta({
  id: 'CommandTemplates',
});
export type CommandTemplates = z.infer<typeof commandTemplates>;

export const newCommandTemplate = z
  .strictObject({ name: title, question: commandQuestion })
  .meta({ id: 'NewCommandTemplate' });
export const commandTemplatePatch = z
  .strictObject({
    name: title.optional(),
    question: commandQuestion.optional(),
    revision: templateRevision,
  })
  .meta({ id: 'CommandTemplatePatch' });

const runId = z.string().min(1).max(64).describe('Repeating this id returns the existing run.');
const checkedUnitIdList = z.array(z.string().min(1));
const expectedRemovalsByUnit = z.record(z.string().min(1), expectedRemovalIds);
export const commandTemplateRunBody = z
  .discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('unit'),
      unitId: z.string().min(1),
      revision: templateRevision,
      expectedRemovals,
      id: runId.optional(),
    }),
    z.strictObject({
      kind: z.literal('group'),
      groupId: z.string().min(1),
      revision: templateRevision,
      id: runId.optional(),
      checkedUnitIds: checkedUnitIdList
        .optional()
        .describe(
          'The unit ids the check showed for this group; when present, the run refuses with 409 if the group now has different members.',
        ),
      checkedReceiverIds: checkedUnitIdList
        .optional()
        .describe(
          'The unit ids the check showed as receiving the command, now or queued; when present, the run refuses with 409 if other units can take it now. Omit for the legacy behavior.',
        ),
      expectedRemovals: expectedRemovalsByUnit
        .optional()
        .describe(
          'Per unit id, the queued command ids the check showed this send confirms for removal. When present, a unit without an entry confirms none; omit for the legacy behavior.',
        ),
      excludedUnitIds: checkedUnitIdList
        .optional()
        .describe(
          'Units of the group to leave out: no command, no queue change, no target. The checked lists still name every unit. 400 if one is not in the group or nobody is left to receive it.',
        ),
    }),
  ])
  .meta({ id: 'CommandTemplateRunBody' });
export type CommandTemplateRunBody = z.infer<typeof commandTemplateRunBody>;

const protocolAnswer = z
  .enum(Object.keys(COMMANDS_BY_PROTOCOL) as [DeviceProtocol, ...DeviceProtocol[]])
  .nullable();

export const commandTemplateTarget = answer({
  unitId: z.string(),
  unitName: z.string(),
  protocol: protocolAnswer,
  compatible: z.boolean(),
  commandId: z.string().nullable(),
  state: z.enum(COMMAND_STATES).nullable(),
  reply: z.string().nullable(),
  error: z.string().nullable(),
  refusal: z.string().nullable(),
}).meta({ id: 'CommandTemplateTarget' });
export type CommandTemplateTarget = z.infer<typeof commandTemplateTarget>;

/** One unit as a read-only check sees it; `removed` is dropped by a full queue, `replaced` by a newer switch. */
export const commandTemplateCheckUnit = answer({
  unitId: z.string(),
  unitName: z.string(),
  protocol: protocolAnswer,
  speed: z.number().describe("The unit's last known speed in km/h; above 0 it is moving."),
  refusal: z.string().nullable(),
  removed: z
    .array(unitCommand)
    .describe(
      'Waiting commands a full queue would remove, oldest first; empty when none is removed.',
    ),
  replaced: z
    .array(unitCommand)
    .describe('Open commands of the same output this send replaces; empty when none is replaced.'),
}).meta({ id: 'CommandTemplateCheckUnit' });
export type CommandTemplateCheckUnit = z.infer<typeof commandTemplateCheckUnit>;

/** What running the template on a target would do, split into disjoint unit lists; nothing is sent. */
export const commandTemplateCheck = answer({
  templateId: z.string(),
  templateName: z.string(),
  templateRevision,
  groupId: z.string().nullable(),
  ...questionShape,
  receivesNow: z.array(commandTemplateCheckUnit),
  queued: z
    .array(commandTemplateCheckUnit)
    .describe('Units that will take it later: offline, or behind what already waits.'),
  refused: z
    .array(commandTemplateCheckUnit)
    .describe('Units that will not receive it, each with the refusal the run would record.'),
}).meta({ id: 'CommandTemplateCheck' });
export type CommandTemplateCheck = z.infer<typeof commandTemplateCheck>;

/** A template offered for one group's action, with how many of that group's units can take it. */
export const groupCommandTemplate = answer({
  ...commandTemplate.shape,
  canTake: z
    .number()
    .int()
    .nonnegative()
    .describe('How many units of the group this template can take.'),
}).meta({ id: 'GroupCommandTemplate' });
export type GroupCommandTemplate = z.infer<typeof groupCommandTemplate>;

export const groupCommandTemplates = answer({
  templates: z.array(groupCommandTemplate),
  units: z.number().int().nonnegative().describe('How many units the group has.'),
}).meta({ id: 'GroupCommandTemplates' });
export type GroupCommandTemplates = z.infer<typeof groupCommandTemplates>;

export const commandTemplateRun = answer({
  id: z.string(),
  templateId: z.string(),
  templateName: z.string(),
  templateRevision,
  groupId: z.string().nullable(),
  unitIds: z
    .array(z.string())
    .describe('The target membership at submission; a unit left out has no target.'),
  actorId: z.string().nullable(),
  actorName: z.string().nullable(),
  ...questionShape,
  createdAt: isoDate,
  targets: z.array(commandTemplateTarget),
}).meta({ id: 'CommandTemplateRun' });
export type CommandTemplateRun = z.infer<typeof commandTemplateRun>;
export const commandTemplateRuns = answer({ runs: z.array(commandTemplateRun), ...paged }).meta({
  id: 'CommandTemplateRuns',
});
export type CommandTemplateRuns = z.infer<typeof commandTemplateRuns>;

export const templateQuery = pageQuery
  .extend({ q: z.string().optional().describe('A case-insensitive name match.') })
  .meta({ id: 'CommandTemplateQuery' });
export const templateResultsQuery = pageQuery
  .extend({
    templateId: z.string().optional(),
    runId: z.string().optional().describe('One submission: page its units, not its runs.'),
  })
  .meta({ id: 'CommandTemplateResultsQuery' });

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
