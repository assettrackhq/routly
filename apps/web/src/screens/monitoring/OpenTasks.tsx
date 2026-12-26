// How many tasks are open, as a unit's line and a section's header draw it.
import { ClipStack } from '@/components/icons';
import { Badge } from '@/components/ui/badge';

export function OpenTasks({ count }: { count: number }) {
  return (
    <Badge tone="accent">
      <ClipStack className="size-3.25" />
      {count}
    </Badge>
  );
}
