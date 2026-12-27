// A section's header in the unit list: its arrow, name and number of units fold it, and the open
// tasks stand beside that button, not in it, in the column of the lines' own badges.
import { ChevronRight, Send } from '@/components/icons';
import { useGo } from '@/components/nav';
import { Button } from '@/components/ui/button';
import { type MenuItem, MoreMenu } from '@/components/ui/menu';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { OpenTasks } from './OpenTasks';
import type { Section } from './sections';

export function SectionHead({
  section,
  open,
  disabled,
  onToggle,
  commands = [],
}: {
  section: Section;
  open: boolean;
  /** While a search decides what is open. */
  disabled: boolean;
  onToggle: (id: string) => void;
  commands?: MenuItem[];
}) {
  const count = section.units.length;
  const go = useGo();
  const tasks = m.monitoring_tip_open_tasks({ count: section.tasks });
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
        <Button
          variant="ghost"
          size="icon"
          aria-label={tasks}
          title={tasks}
          className="pointer-coarse:min-w-11"
          onClick={() => void go(`/events?groups=${encodeURIComponent(section.id)}`)}
        >
          <span role="img">
            <OpenTasks count={section.tasks} />
          </span>
        </Button>
      ) : null}
      <MoreMenu
        items={commands}
        label={m.monitoring_menu_group_commands({ name: section.name })}
        trigger={
          <Button
            variant="ghost"
            size="icon"
            aria-label={m.monitoring_menu_group_commands({ name: section.name })}
            title={m.monitoring_menu_group_commands({ name: section.name })}
            icon={<Send className="size-3.5" />}
          />
        }
      />
    </div>
  );
}
