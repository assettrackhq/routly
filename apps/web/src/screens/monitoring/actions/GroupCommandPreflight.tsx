// What a group's question shows before the command is sent: the units that will receive it and
// the ones that will not, or one line saying why there is nothing to show.
import type { CommandTemplateCheck } from '@routly/contract';
import { Skeletons } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';
import { GroupCommandUnits } from './GroupCommandUnits';

export function GroupCommandPreflight({
  check,
  removed,
  onRemoved,
  busy,
  checkError,
  lost,
  error,
}: {
  /** Null until a check has answered. */
  check: CommandTemplateCheck | null;
  removed: ReadonlySet<string>;
  onRemoved: (removed: ReadonlySet<string>) => void;
  busy: boolean;
  checkError: string | null;
  lost: boolean;
  error: string | null;
}) {
  const stopped = lost ? m.commands_error_lost() : checkError;
  return (
    <>
      <Problem error={stopped} />
      <Problem error={error} />
      {check ? (
        <GroupCommandUnits check={check} removed={removed} onRemoved={onRemoved} busy={busy} />
      ) : stopped ? null : (
        <Skeletons n={1} className="h-5" />
      )}
    </>
  );
}
