// What one more command would push out of the unit's queue, named before it is sent. The server
// decides by the same `displacedBy`, so the question and the send agree.
import { displacedBy } from '@routly/contract';
import { useEffect } from 'react';
import type { UnitCommand, UnitCommands } from '@/api';
import { useLoad } from '@/api';
import { POLL_MS } from '@/api/rhythm';
import { Problem, Warning } from '@/components/ui/notice';
import { dayAt } from '@/format';
import { m } from '@/paraglide/messages.js';
import { fullNameOf } from './meta';
import { commandsPath } from './send';

const said = (c: UnitCommand) => ({
  command: fullNameOf(c),
  at: dayAt(c.createdAt),
  name: c.askedBy ?? m.commands_text_system(),
});

export function QueueWarning({
  unitId,
  next,
}: {
  unitId: string;
  next: Pick<UnitCommand, 'name' | 'properties'>;
}) {
  // The rows of a page are not read, only the queue beside them; asked anew as the question opens.
  const { data, error, reload } = useLoad<UnitCommands>(
    `${commandsPath(unitId)}?page=1&pageSize=1`,
    POLL_MS.live,
  );
  useEffect(reload, [reload]);
  if (!data) return <Problem error={error} />;
  const { replaced, dropped } = displacedBy(data.waiting, next, data.waitingLimit);
  if (!replaced.length && !dropped.length) return null;
  return (
    <Warning>
      {replaced.map((c) => (
        <p key={c.id}>{m.commands_dialog_replaced(said(c))}</p>
      ))}
      {dropped.length ? <p className="font-medium">{m.commands_dialog_full()}</p> : null}
      {dropped.map((c) => (
        <p key={c.id}>{m.commands_dialog_dropped(said(c))}</p>
      ))}
    </Warning>
  );
}
