// One sent group command: every target of the run, failed and refused units first.
// What a device answered is in its unit's own command history, not here.
import type { CommandTemplateRun } from '@routly/contract';
import { Badge } from '@/components/ui/badge';
import { type Column, DataTable } from '@/components/ui/table';
import { m } from '@/paraglide/messages.js';
import { STATE_META } from '@/screens/unit/commands/meta';
import { deviceReason } from './GroupCommandText';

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

/** Why a unit got no command: its own history has nothing to say it. */
function reasonOf(one: StatusRow, run: CommandTemplateRun): string | null {
  if (one.refusal === null) return null;
  if (one.refusal === changedQueue) return m.commands_text_queue_changed();
  const device = deviceReason(one.protocol, run.protocol);
  if (device) return device;
  return one.refusal.startsWith(`${one.unitName} is model `)
    ? m.commands_text_reason_model()
    : one.refusal;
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
        const reason = reasonOf(row, run);
        return (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Badge tone={meta.tone}>{meta.label}</Badge>
            {reason ? <span className="wrap-anywhere text-muted-foreground">{reason}</span> : null}
          </div>
        );
      },
      className: 'whitespace-normal',
    },
  ];
  return <DataTable rows={rows} columns={columns} />;
}
