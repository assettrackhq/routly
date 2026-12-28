// One adapter from a template's request question to the unit command body shared by save and run.
import { COMMANDS_BY_PROTOCOL, type UnitCommandBody, unitCommandBody } from './commands.js';
import { newCommandTemplate, type SupportedProtocol } from './commandTemplates.js';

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
