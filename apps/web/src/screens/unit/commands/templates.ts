// Which saved commands a unit takes from this person: the tab, its number and the pane read one list.
import type { CommandTemplate, CommandTemplates } from '@routly/contract';
import { COMMAND_ACTION, COMMANDS_BY_PROTOCOL, coversModel } from '@routly/contract';
import { can } from '@/access';
import { allPages, type Me, type Unit, useLoad } from '@/api';
import { PAGE_SIZE } from '@/api/rhythm';

/** Whether the unit takes the command, by the rule the server uses. */
export function fitsUnit(unit: Unit, chosen: Pick<CommandTemplate, 'protocol' | 'profiles'>) {
  return (
    chosen.protocol === (unit.protocol ?? unit.expectedProtocol) &&
    coversModel(chosen.profiles, unit.model)
  );
}

/** Whether this person may send this saved command to this unit; the server checks the same again. */
export function maySendTemplate(me: Me, unit: Unit, chosen: CommandTemplates['templates'][number]) {
  if (!can(me, 'unit.control') || !can(me, COMMAND_ACTION[chosen.command])) return false;
  if (!COMMANDS_BY_PROTOCOL[chosen.protocol].includes(chosen.command)) return false;
  return fitsUnit(unit, chosen);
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
    data && unit ? data.templates.filter((one) => maySendTemplate(me, unit, one)) : null;
  return { saved, error, reload };
}
