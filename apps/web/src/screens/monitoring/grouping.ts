// What Monitoring shows of the fleet by its unit groups: every unit or the picked group's, and
// whether the list is split into groups, a choice kept in this browser.
import { useMemo, useRef } from 'react';
import type { Unit, UnitGroup } from '@/api';
import { POLL_MS } from '@/api/rhythm';
import { useUnitGroups } from '@/domain/unitGroups';
import { onOff, usePersisted } from '@/lib/persist';

const NO_GROUPS: UnitGroup[] = [];

export function useGrouping(units: Unit[] | null, groupId: string | null) {
  const { groups: loaded, error, reload } = useUnitGroups(true, POLL_MS.steady);
  const [grouped, setGrouped] = usePersisted('fs.list.grouped', '1', onOff);
  // Once they have answered or failed they count as answered: a retry clears the error while it
  // runs, and must not take the fleet off the screen.
  const answered = useRef(false);
  if (loaded || error) answered.current = true;
  const ready = answered.current;
  const groups = loaded ?? NO_GROUPS;
  const picked = groups.find((group) => group.id === groupId) ?? null;
  const shown = useMemo(() => {
    if (!units || !ready) return null;
    if (!picked) return units;
    const members = new Set(picked.unitIds);
    return units.filter((unit) => members.has(unit.id));
  }, [units, ready, picked]);
  return {
    groups,
    picked,
    /** The units of the list, the map and Live; null while the units or their groups load. */
    shown,
    /** The groups the list is split into; none for a flat list. */
    split: grouped ? (picked ? [picked] : groups) : NO_GROUPS,
    grouped,
    setGrouped,
    error,
    reload,
  };
}
