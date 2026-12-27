// The lines of the unit list, in folding sections by group or flat. A fleet of thousands is drawn
// a screenful at a time: every line keeps its place in a list of the full height, and only those
// near the view are there.
import { type RefObject, useCallback, useMemo, useRef } from 'react';
import type { Me, Sensor, Unit, UnitGroup } from '@/api';
import { ago } from '@/format';
import { commaList, usePersisted } from '@/lib/persist';
import { m } from '@/paraglide/messages.js';
import type { GroupCommandPick } from './GroupCommand';
import { placesIn, useNear } from './near';
import { SectionHead } from './SectionHead';
import { sectionsOf } from './sections';
import { UnitLine } from './UnitLine';
import type { Lines } from './Worklist';

/** One value for every unit without readings, so its line is not drawn again for a new one. */
const NO_READINGS: Sensor[] = [];
const NO_GROUPS: UnitGroup[] = [];

export function UnitSections({
  units,
  groups = NO_GROUPS,
  skipEmpty,
  finding,
  chosen,
  picked,
  onPick,
  lines,
  scroller,
  me,
  onCommand,
}: {
  units: Unit[];
  groups?: UnitGroup[];
  skipEmpty: boolean;
  /** Something is searched for: every section left has a match, and is open. */
  finding: boolean;
  chosen: string | null;
  picked?: string[];
  onPick: (id: string) => void;
  lines?: Lines;
  /** What the list scrolls in. */
  scroller: RefObject<HTMLElement | null>;
  /** The signed-in person, for the group command button. */
  me?: Me | null;
  onCommand?: (pick: GroupCommandPick) => void;
}) {
  const [folded, setFolded] = usePersisted('fs.list.folded', '', commaList);
  const list = useRef<HTMLDivElement>(null);
  const near = useNear(scroller, list);
  // The same two functions on every render, or each would draw every line again.
  const act = useRef({ onPick, onSensor: lines?.onSensor });
  act.current = { onPick, onSensor: lines?.onSensor };
  const pick = useCallback((id: string) => act.current.onPick(id), []);
  const openSensor = useCallback(
    (id: string, key: string | null) => act.current.onSensor?.(id, key),
    [],
  );
  const sections = useMemo(() => {
    const all = sectionsOf(units, groups, m.monitoring_term_no_group());
    return finding || skipEmpty ? all.filter((one) => one.units.length > 0) : all;
  }, [units, groups, finding, skipEmpty]);

  const toggle = (id: string) =>
    setFolded(folded.includes(id) ? folded.filter((one) => one !== id) : [...folded, id]);

  const linesOf = (of: Unit[], top: number, name?: string) => (
    <ul aria-label={name} className="relative" style={{ height: of.length * near.line }}>
      {placesIn(near.spans, top, of.length, near.line).map((i) => {
        const unit = of[i] as Unit;
        return (
          <li
            key={unit.id}
            aria-setsize={of.length}
            aria-posinset={i + 1}
            data-line
            className="absolute inset-x-0"
            style={{ top: i * near.line }}
          >
            <UnitLine
              unit={unit}
              seen={ago(unit.lastSeenAt)}
              chosen={unit.id === chosen || (picked?.includes(unit.id) ?? false)}
              marked={picked !== undefined}
              onPick={pick}
              chips={lines?.chips}
              sensors={lines?.readings ? (lines.readings.get(unit.id) ?? NO_READINGS) : undefined}
              onSensor={openSensor}
            />
          </li>
        );
      })}
    </ul>
  );

  let top = 0;
  return (
    <div ref={list}>
      {groups.length === 0
        ? linesOf(units, 0)
        : sections.map((section) => {
            const open = finding || !folded.includes(section.id);
            const first = top + near.head;
            top = first + (open ? section.units.length * near.line : 0);
            return (
              <div key={section.id}>
                <SectionHead
                  section={section}
                  open={open}
                  disabled={finding}
                  me={me}
                  onCommand={onCommand}
                  onToggle={toggle}
                />
                {open ? linesOf(section.units, first, section.name) : null}
              </div>
            );
          })}
    </div>
  );
}
