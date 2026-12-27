// The navigation pane's second step: what one unit is doing, what is wrong with it, its video, and a tab per module.
// One line for the unit and when it last spoke, where it is, then the chips a person picked for
// this unit, then the module tabs they chose.

import { useCallback, useEffect, useRef, useState } from 'react';
import { can } from '@/access';
import type { Me, Unit } from '@/api';
import { UnitVehicle } from '@/components/domain/vehicle-icon';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Panel } from '@/components/ui/panel';
import { mergeShown } from '@/lib/persist';
import { m } from '@/paraglide/messages.js';
import { UnitGroupList } from './actions/UnitGroupList';
import { CardChips } from './CardChips';
import { CardMenu, CardRows } from './CardRows';
import { CardTabs } from './CardTabs';
import type { ModuleKey } from './modules';
import { type Rows, unitRows, useCardRows } from './rows';
import { LastMessage, Location } from './UnitFacts';

export function UnitCard({
  unit,
  me,
  path,
  chips,
  onChips,
  onModule,
  onBack,
  className,
}: {
  unit: Unit;
  me: Me;
  path: { label: string; onSelect: () => void }[];
  /** The chips picked for this unit's card, in order, and changing them. */
  chips: string[];
  onChips: (next: string[]) => void;
  onModule: (key: ModuleKey) => void;
  /** Back to the units list. */
  onBack: () => void;
  className?: string;
}) {
  const [stored, setStored] = useCardRows();
  // One choice for every unit: a tab this one has nothing behind is left out and keeps its place.
  const rows = unitRows(stored, unit, me);
  const setRows = (next: Rows) => setStored(mergeShown(stored, next));
  const [grouping, setGrouping] = useState(false);
  const [editingUnit, setEditingUnit] = useState<string | null>(null);
  if (editingUnit !== null && editingUnit !== unit.id) setEditingUnit(null);
  const editing = editingUnit === unit.id;
  const setEditing = useCallback((on: boolean) => setEditingUnit(on ? unit.id : null), [unit.id]);
  // Leaving editing hands focus back to the ⋯ that started it, unless another unit was picked.
  const head = useRef<HTMLSpanElement>(null);
  const was = useRef({ unit: unit.id, editing: false });
  useEffect(() => {
    const prev = was.current;
    was.current = { unit: unit.id, editing };
    if (prev.unit === unit.id && prev.editing && !editing)
      head.current?.querySelector('button')?.focus();
  }, [unit.id, editing]);

  return (
    <Panel
      title={unit.name}
      path={path}
      onBack={onBack}
      titleTo={`/units/${unit.id}`}
      expandable={false}
      menu={
        editing ? (
          <Button variant="accent" size="sm" onClick={() => setEditing(false)}>
            {m.common_button_done()}
          </Button>
        ) : (
          <span ref={head} className="contents">
            <CardMenu
              rows={rows}
              onRows={setRows}
              onEdit={() => setEditing(true)}
              onGroups={can(me, 'settings.write') ? () => setGrouping(true) : undefined}
            />
          </span>
        )
      }
      className={className}
    >
      <div className="flex items-center gap-2.5 px-4 pt-2 pb-1">
        <UnitVehicle unit={unit} dot status />
        <span className="min-w-0 flex-1 truncate text-body font-medium">{unit.name}</span>
        <LastMessage unit={unit} />
      </div>
      <Location unit={unit} />
      <CardChips
        unit={unit}
        chips={chips}
        onChips={onChips}
        editing={editing}
        onEditing={setEditing}
      />
      {editing ? (
        <CardRows rows={rows} onRows={setRows} />
      ) : (
        <CardTabs unit={unit} me={me} rows={stored} module={null} onModule={onModule} />
      )}
      <Modal
        open={grouping}
        title={m.monitoring_menu_unit_groups()}
        hint={unit.name}
        onClose={() => {
          setGrouping(false);
          // After the dialog has left, since the page behind it takes no focus until then.
          requestAnimationFrame(() => head.current?.querySelector('button')?.focus());
        }}
      >
        <UnitGroupList unitId={unit.id} />
      </Modal>
    </Panel>
  );
}
