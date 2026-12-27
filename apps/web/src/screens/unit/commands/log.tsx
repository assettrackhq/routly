// What a unit was sent, a page at a time, read once for the unit's page and for its pane on
// Monitoring, which draw the same history.
import { COMMAND_ACTION } from '@routly/contract';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { can } from '@/access';
import { type UnitCommands as List, type Me, type Unit, useLoad } from '@/api';
import { POLL_MS } from '@/api/rhythm';
import { Problem } from '@/components/ui/notice';
import { PAGE_SIZE, Pager } from '@/components/ui/pager';
import { CommandHistory } from './history';
import { isOpen } from './meta';
import { pageView } from './paging';
import { commandsPath, useRemoval } from './send';

export function useCommandLog(
  unit: Unit,
  me: Me,
  head: { title: string; action?: ReactNode; empty?: ReactNode },
) {
  // Asked often only while something is on its way, so a quiet history costs no traffic.
  const [waiting, setWaiting] = useState(false);
  const [page, setPage] = useState(1);
  const { data, error, reload } = useLoad<List>(
    `${commandsPath(unit.id)}?page=${page}&pageSize=${PAGE_SIZE}`,
    waiting ? POLL_MS.live : POLL_MS.near,
  );
  const { pages, shownPage, rows, loading, clampTo } = pageView(data, page, error);
  useEffect(() => {
    if (clampTo !== null) setPage(clampTo);
  }, [clampTo]);
  const open = Boolean(data?.waiting.length || data?.commands.some(isOpen));
  useEffect(() => setWaiting(open), [open]);
  // An answer can come after the page was turned, so what it refreshes is the page shown by then.
  const latest = useRef(() => {});
  latest.current = () => (page === 1 ? reload() : setPage(1));
  /** Back to the newest, where a command just sent is. */
  const refresh = useCallback(() => latest.current(), []);
  const removal = useRemoval(unit, refresh);
  return {
    refresh,
    history: (
      <>
        <Problem error={error} />
        <Problem error={removal.error} />
        <CommandHistory
          {...head}
          commands={rows}
          loading={loading}
          waiting={data?.waiting.length ?? 0}
          limit={data?.waitingLimit ?? 0}
          maySend={can(me, 'unit.control')}
          mayRemove={(c) => can(me, COMMAND_ACTION[c.name])}
          onRemove={removal.remove}
          busy={removal.busy}
          pager={
            <Pager
              className="border-t border-border px-4 py-2.5"
              page={shownPage}
              pages={pages}
              onPage={setPage}
            />
          }
        />
      </>
    ),
  };
}
