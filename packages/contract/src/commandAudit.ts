// What became of the commands an audit row names, read beside the row and never stored in it.
import { z } from 'zod';
import { COMMAND_STATES } from './commands.js';
import { matchedTemplate } from './commandTemplates.js';

/// `detail.sent` of an audit row about commands and their templates. A state is the command's
/// current one, and null when no command left or its row is gone.
export const commandAudit = z.object({
  template: z
    .object({
      id: z.string().nullable().describe('Null once the template is deleted.'),
      name: z.string(),
    })
    .nullable()
    .describe('Null for a command sent without a template.'),
  targets: z.array(
    z.object({
      matched: matchedTemplate.optional(),
      matchedLive: z.boolean().optional().describe('Whether the saved match still has an editor.'),
      unitId: z.string(),
      unitName: z.string().nullable().describe('As it was when the template ran.'),
      state: z.enum(COMMAND_STATES).nullable(),
      error: z.string().nullable(),
      refusal: z.string().nullable().describe('Why this unit was left out.'),
    }),
  ),
});
export type CommandAudit = z.infer<typeof commandAudit>;
