// The module tabs of a unit's panel: one strip, in the saved order.

import type { Me, Unit } from '@/api';
import { Segmented } from '@/components/ui/tabs';
import { MODULES, type ModuleKey } from './modules/registry';
import { type Rows, shownTabs } from './rows';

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
  const options = shownTabs(rows, unit, me).flatMap((key) => {
    const found = MODULES.find((mod) => mod.key === key);
    return found ? [{ value: key, label: found.label }] : [];
  });
  if (!options.length) return null;
  return (
    <div className="sticky top-0 z-20 shrink-0 bg-card px-4 py-2">
      <Segmented<ModuleKey>
        tone="accent"
        value={module ?? ('' as ModuleKey)}
        options={options}
        onChange={(key) => {
          if (key !== module) onModule(key);
        }}
        className="flex w-full overflow-x-auto [scrollbar-width:none] [&>button]:flex-auto [&>button]:justify-center [&>button]:px-0.5"
      />
    </div>
  );
}
