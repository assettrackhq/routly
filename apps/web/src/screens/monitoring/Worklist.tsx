// The list the map is read next to: every unit, two rows each, and what it is doing, in sections
// by group or flat. The group picked in the pane's ⋯ narrows the map too; the search narrows the
// list only.

import { type ReactNode, useRef, useState } from 'react';
import type { Me, Sensor, Unit, UnitGroup } from '@/api';
import { Search, VehicleFront } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { EmptyState, FailedState, ROW_SKELETON, Skeletons } from '@/components/ui/feedback';
import { SearchField } from '@/components/ui/field';
import { Problem } from '@/components/ui/notice';
import { Panel } from '@/components/ui/panel';
import { ScrollArea } from '@/components/ui/scroll';
import { m } from '@/paraglide/messages.js';
import { GroupCommandDialog } from './actions/GroupCommandDialog';
import type { Chip } from './chips';
import type { GroupCommandPick } from './GroupCommand';
import { UnitSections } from './UnitSections';

/** What the lines show beside the unit, and what a click there does. */
export type Lines = {
  /** The badges chosen for the whole list, in order. */
  chips: Chip[];
  /** Every unit's readings by its id; null while they load. */
  readings: Map<string, Sensor[]> | null;
  error: string | null;
  onSensor: (unitId: string, key: string | null) => void;
};

export function Worklist({
  units,
  error = null,
  onRetry,
  chosen,
  onPick,
  picked,
  empty = m.common_empty_no_units(),
  menu,
  title = m.common_term_units(),
  groups,
  skipEmpty = false,
  lines,
  above,
  className,
  me,
}: {
  units: Unit[] | null;
  /** Why the units could not be loaded; the pane offers a retry instead of skeleton rows. */
  error?: string | null;
  onRetry?: () => void;
  chosen: string | null;
  onPick: (id: string) => void;
  /** Several units marked at once, such as those on the live wall. */
  picked?: string[];
  /** What an empty list says before anything is searched for. */
  empty?: string;
  /** The pane's ⋯, after its search. */
  menu?: ReactNode;
  title?: string;
  /** The groups the list is split into; with none it is flat. */
  groups?: UnitGroup[];
  /** Leaves out a group with no unit here, as a search always does. */
  skipEmpty?: boolean;
  /** The badges on each line; without it a line is only picked from, as on the live wall. */
  lines?: Lines;
  /** Over the list and under the search, out of what scrolls: the editor of the badges. */
  above?: ReactNode;
  className?: string;
  /** The signed-in person, for the group command button. */
  me?: Me | null;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const [command, setCommand] = useState<GroupCommandPick | null>(null);
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  // The search narrows this list alone: the map answers to the group picked above it.
  const found = needle
    ? (units ?? []).filter((unit) =>
        `${unit.name} ${unit.plate} ${unit.ident}`.toLowerCase().includes(needle),
      )
    : units;
  const closeCommand = () => {
    const trigger = command?.trigger;
    setCommand(null);
    // A live update may have taken the group's header, and its button with it.
    requestAnimationFrame(() => (trigger?.isConnected ? trigger : searchButton.current)?.focus());
  };
  return (
    <Panel
      title={title}
      expandable={false}
      className={className}
      scroll={false}
      actions={
        <Button
          ref={searchButton}
          variant="ghost"
          size="icon"
          onClick={() => {
            setFinding((on) => !on);
            if (finding) setQuery('');
          }}
          aria-expanded={finding}
          aria-label={m.monitoring_tip_find_unit()}
          title={m.monitoring_tip_find_unit()}
        >
          <Search className="size-4" />
        </Button>
      }
      menu={menu}
    >
      {finding ? (
        <div className="shrink-0 border-b border-border p-2">
          <SearchField
            value={query}
            autoFocus
            placeholder={m.monitoring_field_find_unit()}
            aria-label={m.monitoring_tip_find_unit()}
            onChange={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Escape') return;
              e.stopPropagation();
              setQuery('');
              setFinding(false);
            }}
          />
        </div>
      ) : null}
      {above}
      {lines?.error && lines.chips.some((chip) => chip.group === 'sensors') ? (
        <div className="shrink-0 border-b border-border px-4 py-2">
          <Problem error={lines.error} />
        </div>
      ) : null}
      {/* Measured out here: inside, a system's scrollbar would take its width off the steps. */}
      {/* Loaded groups keep their named zero-unit sections outside a search or a flat list. */}
      <div className="@container/list flex min-h-0 flex-1 flex-col">
        <ScrollArea ref={scroller} className="flex-1">
          {error && !units ? (
            <FailedState
              title={m.common_error_unreachable()}
              error={error}
              onRetry={() => onRetry?.()}
            />
          ) : !units || !found ? (
            <Skeletons n={6} className={ROW_SKELETON} />
          ) : found.length === 0 && (!groups?.length || needle || skipEmpty) ? (
            <EmptyState
              icon={<VehicleFront />}
              title={units.length === 0 ? empty : m.common_empty_nothing_matches()}
            />
          ) : (
            <UnitSections
              units={found}
              groups={groups}
              skipEmpty={skipEmpty}
              finding={needle !== ''}
              chosen={chosen}
              picked={picked}
              onPick={onPick}
              lines={lines}
              scroller={scroller}
              me={me}
              onCommand={setCommand}
            />
          )}
        </ScrollArea>
      </div>
      {command ? (
        <GroupCommandDialog
          key={`${command.group.id}:${command.template.id}`}
          group={command.group}
          template={command.template}
          onClose={closeCommand}
          onStale={command.onStale}
        />
      ) : null}
    </Panel>
  );
}
