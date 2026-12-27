// A saved command is the same typed question as one sent from a unit. Its run stores the target
// membership and compatibility decisions, including refusals that never enter the device queue.
import { z } from 'zod';
import type { UnitCommandBody } from './commands.js';
import {
  COMMAND_NAMES,
  COMMAND_STATES,
  COMMANDS_BY_PROTOCOL,
  type CommandName,
  expectedRemovals,
  unitCommandBody,
  unitCommands,
} from './commands.js';
import type { DeviceProtocol } from './ingest.js';

export type { CommandName as CommandTemplateName } from './commands.js';

import { answer, apiError, isoDate, paged, pageQuery } from './primitives.js';
import type { Route } from './route.js';

export const SUPPORTED_PROTOCOLS = (Object.keys(COMMANDS_BY_PROTOCOL) as DeviceProtocol[]).filter(
  (protocol) => COMMANDS_BY_PROTOCOL[protocol].length > 0,
);
export type SupportedProtocol = (typeof SUPPORTED_PROTOCOLS)[number];
export const templateRevision = z.number().int().min(1);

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

export const commandTemplateRunBody = z
  .discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('unit'),
      unitId: z.string().min(1),
      revision: templateRevision,
      expectedRemovals,
    }),
    z.strictObject({
      kind: z.literal('group'),
      groupId: z.string().min(1),
      revision: templateRevision,
      targetUnitIds: z
        .array(z.string().min(1))
        .optional()
        .describe(
          'Compatible group members chosen for this submission; omitted targets the whole group.',
        ),
      expectedRemovals: z
        .record(z.string().min(1), expectedRemovals.unwrap())
        .optional()
        .describe(
          'Per-unit IDs read from the preview; required together with a chosen targetUnitIds list.',
        ),
    }),
  ])
  .meta({ id: 'CommandTemplateRunBody' });
export type CommandTemplateRunBody = z.infer<typeof commandTemplateRunBody>;

export const commandTemplateTarget = answer({
  unitId: z.string(),
  unitName: z.string(),
  protocol: z
    .enum(Object.keys(COMMANDS_BY_PROTOCOL) as [DeviceProtocol, ...DeviceProtocol[]])
    .nullable(),
  compatible: z.boolean(),
  commandId: z.string().nullable(),
  state: z.enum(COMMAND_STATES).nullable(),
  reply: z.string().nullable(),
  error: z.string().nullable(),
  refusal: z.string().nullable(),
}).meta({ id: 'CommandTemplateTarget' });
export type CommandTemplateTarget = z.infer<typeof commandTemplateTarget>;

/** The menu may share which compatible units can take a template; refusals still explain it at run. */
export const templateFits = (
  unit: {
    protocol: DeviceProtocol | null;
    expectedProtocol: DeviceProtocol | null;
    model: string;
  },
  question: { command: CommandName; protocol: SupportedProtocol; profiles: string[] },
) => {
  const spoken = unit.protocol ?? unit.expectedProtocol;
  return (
    COMMANDS_BY_PROTOCOL[question.protocol].includes(question.command) &&
    spoken === question.protocol &&
    coversModel(question.profiles, unit.model)
  );
};

export const commandTemplateRun = answer({
  id: z.string(),
  templateId: z.string(),
  templateName: z.string(),
  templateRevision,
  groupId: z.string().nullable(),
  unitIds: z.array(z.string()).describe('The target membership stored at submission.'),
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

export const commandTemplateGroupPreview = answer({
  groupId: z.string(),
  group: z.string(),
  templateRevision,
  templateName: z.string(),
  units: z.array(
    commandTemplateTarget
      .pick({
        unitId: true,
        unitName: true,
        protocol: true,
        compatible: true,
        refusal: true,
      })
      .extend({
        delivery: z.enum(['now', 'queued']).nullable(),
        removalIds: z.array(z.string()),
        queue: unitCommands,
      }),
  ),
  total: z.number().int(),
}).meta({ id: 'CommandTemplateGroupPreview' });
export type CommandTemplateGroupPreview = z.infer<typeof commandTemplateGroupPreview>;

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
    summary: 'One immutable template submission and its first page of per-unit outcomes.',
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
    answers: { 200: commandTemplate, ...failures, 409: apiError },
  },
  {
    method: 'delete',
    path: '/v1/commands/templates/{id}',
    summary: 'Move a command template to Trash; its run history remains available.',
    action: 'commands.template.write',
    body: z.strictObject({ revision: templateRevision }).meta({ id: 'DeleteCommandTemplate' }),
    answers: { 200: commandTemplate, ...failures, 409: apiError },
  },
  {
    method: 'post',
    path: '/v1/commands/templates/{id}/group-preview',
    summary:
      'Read the current group compatibility and queue ahead of a saved-command run, without writing anything.',
    action: 'unit.control',
    body: z
      .strictObject({ groupId: z.string().min(1) })
      .meta({ id: 'CommandTemplateGroupPreviewBody' }),
    answers: { 200: commandTemplateGroupPreview, ...failures },
  },
  {
    method: 'post',
    path: '/v1/commands/templates/{id}/run',
    summary: 'Run a saved command against one unit or a snapshot of a unit group.',
    action: 'unit.control',
    body: commandTemplateRunBody,
    answers: { 201: commandTemplateRun, ...failures, 409: apiError },
  },
];

/** One adapter from the two transport fields to unitCommandBody, used by both HTTP save and run. */
export function parseTemplateQuestion(input: unknown):
  | {
      data: {
        name: UnitCommandBody['name'];
        properties?: Extract<UnitCommandBody, { properties: unknown }>['properties'];
        profiles: string[];
        protocol: SupportedProtocol;
      };
    }
  | { error: string } {
  const question = newCommandTemplate.shape.question.safeParse(input);
  if (!question.success) return { error: question.error.issues[0]?.message ?? 'invalid question' };
  // The stored shape carries command and profiles; only this request vocabulary has `name`.
  const typed = question.data as {
    command: UnitCommandBody['name'];
    profiles: string[];
    protocol: SupportedProtocol;
    properties?: Extract<UnitCommandBody, { properties: unknown }>['properties'];
  };
  const body = unitCommandBody.parse({
    name: typed.command,
    ...(typed.properties === undefined ? {} : { properties: typed.properties }),
  } as UnitCommandBody);
  if (!COMMANDS_BY_PROTOCOL[typed.protocol].includes(body.name))
    return {
      error: `${typed.protocol} supports ${COMMANDS_BY_PROTOCOL[typed.protocol].join(', ') || 'no commands'}, not ${body.name}. No command was saved.`,
    };
  return {
    data: {
      name: body.name,
      ...('properties' in body ? { properties: body.properties } : {}),
      profiles: typed.profiles,
      protocol: typed.protocol,
    },
  };
}
