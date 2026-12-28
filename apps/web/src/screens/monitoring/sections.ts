// The unit list as its groups: which units each section holds, and what its header counts.
import type { Unit, UnitGroup } from '@/api';

/** The section of the units in no group, where a section is named by its group's id. */
export const NO_GROUP = 'none';

export type Section = {
  id: string;
  /** The server's group id; null for the section of units in no group. */
  groupId: string | null;
  name: string;
  /** In the fleet's order. */
  units: Unit[];
  /** The open tasks of all its units. */
  tasks: number;
};

/** One section for each group, in the order given, a unit under every group it is in; the units in
 *  none come last, in a section there is only when there are such units. */
export function sectionsOf(
  units: readonly Unit[],
  groups: readonly UnitGroup[],
  noGroup: string,
): Section[] {
  const sections: Section[] = groups.map(({ id, name }) => ({
    id,
    groupId: id,
    name,
    units: [],
    tasks: 0,
  }));
  const rest: Section = { id: NO_GROUP, groupId: null, name: noGroup, units: [], tasks: 0 };
  const homes = new Map<string, Section[]>();
  groups.forEach((group, i) => {
    const section = sections[i] as Section;
    for (const id of group.unitIds) {
      const found = homes.get(id);
      if (found) found.push(section);
      else homes.set(id, [section]);
    }
  });
  for (const unit of units)
    for (const section of homes.get(unit.id) ?? [rest]) {
      section.units.push(unit);
      section.tasks += unit.openEvents;
    }
  return rest.units.length ? [...sections, rest] : sections;
}
