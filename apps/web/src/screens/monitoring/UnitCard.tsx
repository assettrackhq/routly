// One panel for the chosen unit: its summary, its module tabs and the open tab's content.
// One line for the unit and when it last spoke, where it is, then the chips a person picked for
// this unit, then the module tabs they chose, then the open module.

import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { can } from '@/access';
import type { Me, Unit } from '@/api';
import { UnitVehicle } from '@/components/domain/vehicle-icon';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Panel } from '@/components/ui/panel';
import { cn } from '@/lib/cn';
import { mergeShown } from '@/lib/persist';
import { m } from '@/paraglide/messages.js';
import { UnitGroupList } from './actions/UnitGroupList';
import { CardChips } from './CardChips';
import { CardMenu, CardRows } from './CardRows';
import { CardTabs } from './CardTabs';
import type { ModuleKey } from './modules';
import { FILLS, PanelScroll } from './PanelScroll';
import { type Rows, shownTabs, unitRows } from './rows';
import { LastMessage, Location } from './UnitFacts';

export function UnitCard({
  unit,
  me,
  path,
  rows,
  onRows,
  module,
  titleTo,
  chips,
  onChips,
  onModule,
  onBack,
  children,
  className,
}: {
  unit: Unit;
  me: Me;
  path: { label: string; onSelect: () => void }[];
  /** The full saved rows; a tab this unit has nothing behind keeps its saved place. */
  rows: Rows;
  onRows: (next: Rows) => void;
  /** The open module, or null when the panel shows only its summary and tabs. */
  module: ModuleKey | null;
  /** The unit page this panel opens in full. */
  titleTo: string;
  /** The chips picked for this unit's card, in order, and changing them. */
  chips: string[];
  onChips: (next: string[]) => void;
  onModule: (key: ModuleKey) => void;
  /** Back to the units list. */
  onBack: () => void;
  children: ReactNode;
  className?: string;
}) {
  const visible = unitRows(rows, unit, me);
  const setRows = (next: Rows) => onRows(mergeShown(rows, next));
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
  const open = editing ? null : module;
  const grows = !editing && module !== null && FILLS.includes(module);
  const tabbed = !editing && shownTabs(rows, unit, me).length > 0;

  return (
    <Panel
      title={unit.name}
      path={path}
      onBack={onBack}
      titleTo={titleTo}
      expandable={false}
      scroll={false}
      className={cn(className, grows && 'grow')}
      menu={
        editing ? (
          <Button variant="accent" size="sm" onClick={() => setEditing(false)}>
            {m.common_button_done()}
          </Button>
        ) : (
          <span ref={head} className="contents">
            <CardMenu
              rows={visible}
              onRows={setRows}
              onEdit={() => setEditing(true)}
              onGroups={can(me, 'settings.write') ? () => setGrouping(true) : undefined}
            />
          </span>
        )
      }
    >
      <PanelScroll
        unitId={unit.id}
        module={open}
        tabbed={tabbed}
        summary={
          <div>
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
          </div>
        }
        strip={
          editing ? (
            <CardRows rows={visible} onRows={setRows} />
          ) : (
            <CardTabs unit={unit} me={me} rows={rows} module={module} onModule={onModule} />
          )
        }
      >
        {open ? children : null}
      </PanelScroll>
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
