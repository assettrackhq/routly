// What the demo counts as a confirmed queue removal and the refusal a changed queue produces.
import {
  type CommandTemplate,
  type CommandTemplateTarget,
  compatibility,
  displacedBy,
  type Unit,
  type UnitCommand,
  type UnitCommandBody,
} from '@routly/contract';

export const CHANGED_QUEUE =
  'The command could not be queued: The queue changed before the command was sent. Read the updated warning and confirm again.';

export function excludedOf(
  members: Unit[],
  template: Pick<CommandTemplate, 'command' | 'protocol' | 'profiles'>,
  body: Record<string, unknown>,
  matches?: ReadonlyMap<string, CommandTemplate>,
): Response | Set<string> {
  const list =
    body.kind === 'group' && Array.isArray(body.excludedUnitIds) ? body.excludedUnitIds : [];
  const excluded = new Set(list.filter((one): one is string => typeof one === 'string'));
  if (!excluded.size) return excluded;
  const kept = members.filter((unit) => !excluded.has(unit.id));
  if (members.length - kept.length !== excluded.size)
    return Response.json(
      { error: 'a unit left out of this send is not in the group' },
      { status: 400 },
    );
  if (
    !kept.some((unit) =>
      matches
        ? matches.has(unit.id)
        : compatibility(unit, template.command, template.protocol, template.profiles) === null,
    )
  )
    return Response.json(
      { error: 'every unit that can take the command is left out' },
      { status: 400 },
    );
  return excluded;
}

export function refusedTarget(unit: Unit, refusal: string): CommandTemplateTarget {
  return {
    unitId: unit.id,
    unitName: unit.name,
    protocol: unit.protocol ?? unit.expectedProtocol,
    compatible: false,
    commandId: null,
    state: null,
    reply: null,
    error: null,
    refusal,
  };
}

export function expectedRemovalsOf(
  body: Record<string, unknown>,
  unitId: string,
): string[] | undefined {
  if (body.kind === 'group') {
    const map = body.expectedRemovals;
    if (map === undefined) return undefined;
    const list =
      map && typeof map === 'object' && !Array.isArray(map)
        ? (map as Record<string, unknown>)[unitId]
        : undefined;
    return Array.isArray(list) ? list.filter((one): one is string => typeof one === 'string') : [];
  }
  if (body.expectedRemovals === undefined) return undefined;
  return Array.isArray(body.expectedRemovals)
    ? body.expectedRemovals.filter((one): one is string => typeof one === 'string')
    : [];
}

export function queueChanged(
  open: UnitCommand[],
  next: UnitCommandBody,
  limit: number,
  expected: string[],
): boolean {
  const waiting = open.filter((one) => one.state === 'queued');
  const { replaced, dropped } = displacedBy(waiting, next, limit);
  const actual = [...replaced, ...dropped].map((one) => one.id).sort();
  const said = [...expected].sort();
  return actual.length !== said.length || actual.some((id, index) => id !== said[index]);
}
