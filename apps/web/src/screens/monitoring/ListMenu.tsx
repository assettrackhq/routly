// The pane's ⋯: which units the list and the map show, whether the list is split into groups, and
// what its lines show.
import { useMemo } from 'react';
import type { Unit, UnitGroup } from '@/api';
import { Boxes, Check, Sliders } from '@/components/icons';
import { MoreMenu } from '@/components/ui/menu';
import { m } from '@/paraglide/messages.js';

export function ListMenu({
  units,
  groups,
  groupId,
  onGroup,
  grouped,
  onGrouped,
  onBadges,
}: {
  /** Every unit the list can show, whichever group is picked: what the rows count. */
  units: Unit[];
  groups: UnitGroup[];
  /** The picked group; null is all units. */
  groupId: string | null;
  onGroup: (id: string | null) => void;
  grouped: boolean;
  onGrouped: (on: boolean) => void;
  /** Opens the editor of the badges; absent where the list only picks units. */
  onBadges?: () => void;
}) {
  const counts = useMemo(() => {
    const ids = new Set(units.map((unit) => unit.id));
    return groups.map((group) => group.unitIds.filter((id) => ids.has(id)).length);
  }, [units, groups]);
  const choice = (id: string | null) => ({
    pressed: id === groupId,
    icon: id === groupId ? <Check className="[&_svg]:text-accent!" /> : <span className="size-4" />,
    onSelect: () => onGroup(id),
  });
  return (
    <MoreMenu
      label={m.common_term_settings()}
      items={[
        { ...choice(null), label: m.common_select_all_units(), value: String(units.length) },
        ...groups.map((group, i) => ({
          ...choice(group.id),
          key: group.id,
          label: group.name,
          value: String(counts[i]),
          group: m.common_term_groups(),
          divided: i === 0,
        })),
        ...(groups.length
          ? [
              {
                label: m.monitoring_menu_group_list(),
                icon: <Boxes />,
                on: grouped,
                onSelect: () => onGrouped(!grouped),
                divided: true,
              },
            ]
          : []),
        ...(onBadges
          ? [
              {
                label: m.monitoring_title_badges(),
                icon: <Sliders />,
                onSelect: onBadges,
                divided: groups.length === 0,
              },
            ]
          : []),
      ]}
    />
  );
}
