// One sent group command: every target of the run, failed and refused units first.
import type { CommandTemplateRun } from '@routly/contract';
import { Badge } from '@/components/ui/badge';
import { type Column, DataTable } from '@/components/ui/table';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { STATE_META } from '@/screens/unit/commands/meta';

type Target = CommandTemplateRun['targets'][number];
type StatusRow = Target & { id: string };

export const isFailed = (one: Target) => one.refusal !== null || one.state === 'failed';

function statusOf(one: StatusRow) {
  if (one.refusal) return { label: m.commands_badge_refused(), tone: 'warning' as const };
  return one.state
    ? STATE_META[one.state]
    : { label: m.commands_badge_pending(), tone: 'neutral' as const };
}

const changedQueue =
  'The command could not be queued: The queue changed before the command was sent. Read the updated warning and confirm again.';

function answerOf(one: StatusRow): string | null {
  const said = one.refusal ?? one.error ?? one.reply;
  return one.refusal === changedQueue ? m.commands_text_queue_changed() : said;
}

export function GroupCommandStatus({ run }: { run: CommandTemplateRun }) {
  const rows: StatusRow[] = [...run.targets]
    .sort((a, b) => Number(isFailed(b)) - Number(isFailed(a)))
    .map((one) => ({ ...one, id: one.unitId }));
  const columns: Column<StatusRow>[] = [
    {
      key: 'unit',
      header: m.commands_table_unit(),
      cell: (row) => row.unitName,
      className: 'whitespace-normal',
    },
    {
      key: 'status',
      header: m.commands_table_status(),
      cell: (row) => {
        const meta = statusOf(row);
        return <Badge tone={meta.tone}>{meta.label}</Badge>;
      },
    },
    {
      key: 'answer',
      header: m.commands_table_answer(),
      cell: (row) => {
        const said = answerOf(row);
        return said ? (
          <span
            className={cn(
              'whitespace-normal wrap-anywhere',
              (row.refusal || row.state === 'failed') && 'text-danger',
            )}
          >
            {said}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        );
      },
      className: 'whitespace-normal',
    },
  ];
  return <DataTable rows={rows} columns={columns} />;
}
