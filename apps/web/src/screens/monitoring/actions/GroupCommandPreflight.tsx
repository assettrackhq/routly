// What a group would do with the command before it is sent: the check, its refusal, or a lost
// answer, read the same way by the dialog and the output switch's own question.
import type { CommandTemplate, CommandTemplateCheck } from '@routly/contract';
import { Skeletons } from '@/components/ui/feedback';
import { Problem, Warning } from '@/components/ui/notice';
import { speed } from '@/format';
import { m } from '@/paraglide/messages.js';
import { GroupCommandCheck } from './GroupCommandCheck';
import { CommandFacts } from './GroupCommandFacts';

type Preflight = {
  check: CommandTemplateCheck | null;
  checkError: string | null;
  lost: boolean;
};

/** The dialog's question body: what it does first, then the check or what stopped it. */
export function GroupCommandPreflight({
  template,
  error,
  ...preflight
}: Preflight & { template: CommandTemplate; error: string | null }) {
  const { check, checkError, lost } = preflight;
  return (
    <>
      <CommandFacts template={template} />
      {lost ? (
        <Problem error={m.commands_error_lost()} />
      ) : checkError ? (
        <Problem error={checkError} />
      ) : null}
      {check ? (
        <GroupCommandCheck check={check} />
      ) : !lost && !checkError ? (
        <Skeletons n={3} className="h-10" />
      ) : null}
      <Problem error={error} />
    </>
  );
}

/** Every unit on the move that will get the command, now or from its queue. */
function MovingUnits({ check }: { check: CommandTemplateCheck }) {
  const moving = [...check.receivesNow, ...check.queued].filter((one) => one.speed > 0);
  if (!moving.length) return null;
  return (
    <Warning>
      <p id="moving-units">{m.commands_dialog_group_moving({ count: moving.length })}</p>
      <ul
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a long list scrolls, and a keyboard has to reach it
        tabIndex={0}
        aria-labelledby="moving-units"
        className="mt-1 max-h-40 overflow-y-auto focus-visible:outline-2 focus-visible:outline-ring"
      >
        {moving.map((one) => (
          <li key={one.unitId} className="flex justify-between gap-3">
            <span className="min-w-0 font-medium">{one.unitName}</span>
            <span className="shrink-0 tabular-nums">{speed(one.speed)}</span>
          </li>
        ))}
      </ul>
    </Warning>
  );
}

/** The output dialog draws its own facts, and keeps the check under a lost answer or a refusal. */
export function GroupCommandOutputPreflight({ check, checkError, lost }: Preflight) {
  return (
    <>
      {lost ? (
        <Problem error={m.commands_error_lost()} />
      ) : checkError ? (
        <Problem error={checkError} />
      ) : null}
      {check ? (
        <>
          <MovingUnits check={check} />
          <GroupCommandCheck check={check} />
        </>
      ) : !lost && !checkError ? (
        <Skeletons n={3} className="h-10" />
      ) : null}
    </>
  );
}
