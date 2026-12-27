// What one more command would push out of the unit's queue, named before it is sent. The server
// decides by the same `displacedBy`, so the question and the send agree.
import { displacedBy } from '@routly/contract';
import { useCallback, useEffect, useState } from 'react';
import { api, type UnitCommand, type UnitCommands } from '@/api';
import { pollWhileVisible } from '@/api/poll';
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

// Not useLoad: it shows a cached answer first and drops the error when it asks again, while here
// Send waits for this question's own read and a failure stays up until a read succeeds.
export function useQueue(unitId: string | null): {
  queue: UnitCommands | null;
  error: string | null;
  refresh: () => void;
} {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{
    unitId: string;
    queue: UnitCommands | null;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    // The revision triggers an immediate replacement read after a refused confirmation.
    void revision;
    if (unitId === null) return;
    let live = true;
    let out = false;
    const path = `${commandsPath(unitId)}?page=1&pageSize=1`;
    const read = () => {
      if (out) return;
      out = true;
      api.get<UnitCommands>(path).then(
        (queue) => {
          out = false;
          if (live) setState({ unitId, queue, error: null });
        },
        (failed: Error) => {
          out = false;
          if (live) setState({ unitId, queue: null, error: failed.message });
        },
      );
    };
    read();
    const stop = pollWhileVisible(POLL_MS.live, read);
    return () => {
      live = false;
      stop();
      // A unit chosen again waits for a new read; its old answer may be minutes old.
      setState(null);
    };
  }, [unitId, revision]);

  const refresh = useCallback(() => {
    // A refused confirmation stays closed to further sends until its replacement question arrives.
    setState(null);
    setRevision((current) => current + 1);
  }, []);
  const current = state?.unitId === unitId ? state : null;
  return { queue: current?.queue ?? null, error: current?.error ?? null, refresh };
}

export function removalsNamed(
  queue: UnitCommands,
  next: Pick<UnitCommand, 'name' | 'properties'>,
): string[] {
  const { replaced, dropped } = displacedBy(queue.waiting, next, queue.waitingLimit);
  return [...replaced, ...dropped].map((command) => command.id);
}

export function QueueWarning({
  queue,
  error,
  next,
  displaced = [],
}: {
  queue: UnitCommands | null;
  error: string | null;
  next: Pick<UnitCommand, 'name' | 'properties'>;
  /** An exact server preview can include an in-flight switch, beyond the ordinary waiting list. */
  displaced?: string[];
}) {
  if (!queue) return <Problem error={error} />;
  const { replaced, dropped } = displacedBy(queue.waiting, next, queue.waitingLimit);
  const ordinary = new Set([...replaced, ...dropped].map((one) => one.id));
  const inFlight = new Set(displaced.filter((id) => !ordinary.has(id)));
  const inflightRows = queue.commands.filter((one) => inFlight.has(one.id));
  if (!replaced.length && !dropped.length && !inflightRows.length) return null;
  return (
    <Warning>
      {replaced.map((c) => (
        <p key={c.id}>{m.commands_dialog_replaced(said(c))}</p>
      ))}
      {inflightRows.map((c) => (
        <p key={c.id}>{m.commands_dialog_replaced(said(c))}</p>
      ))}
      {dropped.length ? <p className="font-medium">{m.commands_dialog_full()}</p> : null}
      {dropped.map((c) => (
        <p key={c.id}>{m.commands_dialog_dropped(said(c))}</p>
      ))}
    </Warning>
  );
}
