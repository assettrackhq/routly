// The module tabs on a unit's card and above its open module: one strip, in the saved order.

import type { Me, Unit } from '@/api';
import { Segmented } from '@/components/ui/tabs';
import { MODULES, type ModuleKey } from './modules/registry';
import { type Rows, unitRows } from './rows';

export function CardTabs({
  unit,
  me,
  rows,
  module,
  onModule,
}: {
  unit: Unit;
  me: Me;
  /** The saved rows, so changing them on the card updates the strip at once. */
  rows: Rows;
  /** The open module, or null on the card; one that is not a tab marks none. */
  module: ModuleKey | null;
  onModule: (key: ModuleKey) => void;
}) {
  const options = unitRows(rows, unit, me).flatMap((row) => {
    if (!row.on) return [];
    const found = MODULES.find((mod) => mod.key === row.key);
    return found ? [{ value: row.key, label: found.label }] : [];
  });
  if (!options.length) return null;
  return (
    <div className="shrink-0 px-2 py-2">
      <Segmented<ModuleKey>
        value={module ?? ('' as ModuleKey)}
        options={options}
        onChange={(key) => {
          if (key !== module) onModule(key);
        }}
        className="flex w-full overflow-x-auto whitespace-nowrap [scrollbar-width:none] [&>button]:flex-1 [&>button]:justify-center [&>button]:px-1.5"
      />
    </div>
  );
}
