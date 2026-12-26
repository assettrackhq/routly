// Which saved commands a unit takes from this person: the tab, its number and the pane read one list.
import type { CommandTemplate, CommandTemplates } from '@routly/contract';
import { COMMAND_ACTION, COMMANDS_BY_PROTOCOL, coversModel } from '@routly/contract';
import { can } from '@/access';
import { allPages, type Me, type Unit, useLoad } from '@/api';
import { PAGE_SIZE } from '@/api/rhythm';
import { m } from '@/paraglide/messages.js';

/** Why this unit does not take it from this person, or null; the server checks the same again. */
export function templateRefusal(me: Me, unit: Unit, chosen: CommandTemplates['templates'][number]) {
  if (!can(me, 'unit.control') || !can(me, COMMAND_ACTION[chosen.command]))
    return m.settings_command_error_forbidden();
  if (!COMMANDS_BY_PROTOCOL[chosen.protocol].includes(chosen.command))
    return m.settings_command_error_capability();
  if (chosen.protocol !== (unit.protocol ?? unit.expectedProtocol))
    return m.settings_command_error_profile();
  if (!coversModel(chosen.profiles, unit.model)) return m.settings_command_error_model();
  return null;
}

const allTemplates = allPages<CommandTemplates>('templates');

/** Read whole, so a command saved past the first page is there too. */
export function useSavedCommands(unit: Unit | null, me: Me) {
  const { data, error, reload } = useLoad<CommandTemplates>(
    can(me, 'unit.control') ? `/commands/templates?pageSize=${PAGE_SIZE.strip}` : null,
    undefined,
    undefined,
    allTemplates,
  );
  /** The ones that fit and may be sent; null while they load. */
  const saved: CommandTemplate[] | null =
    data && unit ? data.templates.filter((one) => templateRefusal(me, unit, one) === null) : null;
  return { saved, error, reload };
}
