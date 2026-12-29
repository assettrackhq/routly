// What a group's question shows before the command is sent: the names of the units that will
// receive it, or one line saying why there are none to show.
import type { CommandTemplateCheckUnit } from '@routly/contract';
import { Skeletons } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';

export function GroupCommandPreflight({
  groupName,
  receivers,
  checkError,
  lost,
  error,
}: {
  groupName: string;
  /** Null until a check has answered. */
  receivers: CommandTemplateCheckUnit[] | null;
  checkError: string | null;
  lost: boolean;
  error: string | null;
}) {
  const stopped = lost ? m.commands_error_lost() : checkError;
  return (
    <>
      <Problem error={stopped} />
      <Problem error={error} />
      {receivers?.length ? (
        <ul
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a long list scrolls, and a keyboard has to reach it
          tabIndex={0}
          aria-label={groupName}
          className="grid max-h-[50vh] gap-1 overflow-y-auto wrap-anywhere focus-visible:outline-2 focus-visible:outline-ring"
        >
          {receivers.map((one) => (
            <li key={one.unitId}>{one.unitName}</li>
          ))}
        </ul>
      ) : receivers ? (
        <p>{m.commands_empty_group()}</p>
      ) : stopped ? null : (
        <Skeletons n={1} className="h-5" />
      )}
    </>
  );
}
