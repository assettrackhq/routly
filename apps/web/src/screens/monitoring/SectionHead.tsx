// A section's header in the unit list: its arrow, name and number of units fold it, the open tasks
// stand beside that button, and the lightning button sends a saved command to the whole group.
import { can } from '@/access';
import type { Me } from '@/api';
import { ChevronRight } from '@/components/icons';
import { Link } from '@/components/nav';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { GroupCommand, type GroupCommandPick } from './GroupCommand';
import { OpenTasks } from './OpenTasks';
import type { Section } from './sections';

export function SectionHead({
  section,
  open,
  disabled,
  me,
  onCommand,
  onToggle,
}: {
  section: Section;
  open: boolean;
  /** While a search decides what is open. */
  disabled: boolean;
  me?: Me | null;
  onCommand?: (pick: GroupCommandPick) => void;
  onToggle: (id: string) => void;
}) {
  const count = section.units.length;
  const tasks = m.monitoring_tip_open_tasks({ count: section.tasks });
  const tasksHref = section.groupId
    ? `/events?groups=${encodeURIComponent(section.groupId)}`
    : null;
  return (
    <div data-head className="flex min-h-row items-stretch bg-subtle pr-2 pointer-coarse:min-h-11">
      <h3 className="flex min-w-0 flex-1">
        <button
          type="button"
          aria-expanded={open}
          disabled={disabled}
          onClick={() => onToggle(section.id)}
          className="flex min-w-0 flex-1 items-center gap-1.5 pr-2 pl-3 text-left outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        >
          <ChevronRight
            className={cn(
              'size-3.5 shrink-0 text-muted-foreground transition-transform',
              open && 'rotate-90',
            )}
          />
          <span className="flex min-w-0 items-baseline gap-1.5">
            <span className="truncate text-body font-semibold" title={section.name}>
              {section.name}
            </span>
            <span aria-hidden className="shrink-0 text-label text-muted-foreground">
              {count}
            </span>
          </span>
          <span className="sr-only">{m.common_text_units({ count })}</span>
        </button>
      </h3>
      {section.tasks > 0 ? (
        tasksHref ? (
          <Link
            to={tasksHref}
            aria-label={tasks}
            title={tasks}
            className="flex shrink-0 items-center justify-center pointer-coarse:min-h-11 pointer-coarse:min-w-11"
          >
            <OpenTasks count={section.tasks} />
          </Link>
        ) : (
          <span
            role="img"
            aria-label={tasks}
            title={tasks}
            className="flex shrink-0 items-center justify-center pointer-coarse:min-h-11 pointer-coarse:min-w-11"
          >
            <OpenTasks count={section.tasks} />
          </span>
        )
      ) : null}
      {section.groupId && can(me, 'unit.control') ? (
        <GroupCommand
          groupId={section.groupId}
          groupName={section.name}
          me={me}
          onPick={onCommand}
        />
      ) : null}
    </div>
  );
}
