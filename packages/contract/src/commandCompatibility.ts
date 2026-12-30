// Whether a unit can take a saved command, why not, and the sentence a run stores for that refusal.
import { COMMANDS_BY_PROTOCOL, type CommandName } from './commands.js';
import type { SupportedProtocol } from './commandTemplates.js';
import type { DeviceProtocol } from './ingest.js';
import { coversModel } from './plain/unitModels.js';

const EITHER = new Intl.ListFormat('en', { type: 'disjunction' });

export type CompatibleUnit = {
  protocol: DeviceProtocol | null;
  expectedProtocol: DeviceProtocol | null;
  model: string;
};

/** Why this unit cannot take the command, without its name or the send: the check shows it under the unit. */
export function compatibility(
  unit: CompatibleUnit,
  command: CommandName,
  protocol: SupportedProtocol,
  profiles: string[],
): string | null {
  if (!COMMANDS_BY_PROTOCOL[protocol].includes(command))
    return `Expects ${protocol}, which does not take ${command}`;
  const spoken = unit.protocol ?? unit.expectedProtocol;
  if (spoken !== protocol) return `Speaks ${spoken ?? 'an unknown protocol'}, not ${protocol}`;
  if (!spoken || !COMMANDS_BY_PROTOCOL[spoken].includes(command))
    return `Speaks ${spoken}, which does not take ${command}`;
  if (!coversModel(profiles, unit.model))
    return `Model ${unit.model || '(not recorded)'}, not ${EITHER.format(profiles)}`;
  return null;
}

const lowerFirst = (text: string) => `${text.slice(0, 1).toLowerCase()}${text.slice(1)}`;

/** The sentence a run and its audit store for a refused unit, built from compatibility's reason. */
export function refusalSentence(unitName: string, reason: string): string {
  const said = reason.startsWith('Model ')
    ? `${unitName} is ${lowerFirst(reason)}`
    : `${unitName} ${lowerFirst(reason)}`;
  return `${said}. No command was sent.`;
}
