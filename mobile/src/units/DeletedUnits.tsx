// Units the install deleted and still keeps for restoring. The trash mixes every kind and has no
// kind filter, so the screen pages until it has units to show or the list is spent.
import { useEffect, useRef, useState } from 'react';
import { ApiError, call } from '@/api/client';
import { useWatching } from '@/api/hooks';
import { type PagedReader, type PagedState, pagedReader } from '@/api/paging';
import type { TrashItem } from '@/api/schema';
import { useSession } from '@/api/session';
import { feel } from '@/lib/feel';
import { dateTime } from '@/lib/format';
import { Busy, Button, Empty, Group, ListRow, Page, Refusal } from '@/ui';

type TrashRoute = '/v1/trash';
const EMPTY_TRASH: PagedState<TrashRoute> = {
  rows: [],
  page: 0,
  total: null,
  end: false,
  busy: true,
  error: null,
};

const Note = 'Units removed from the fleet. Restoring returns the unit to Fleet.';
const rowSubtitle = (item: TrashItem) =>
  `Deleted by ${item.deletedByName} · ${dateTime(item.deletedAt)} · Purge after ${dateTime(item.purgeAfter)}`;

export function DeletedUnits() {
  const { base, lost } = useSession();
  const watching = useWatching();
  const [trash, setTrash] = useState<PagedState<TrashRoute>>(EMPTY_TRASH);
  const [reader, setReader] = useState<PagedReader<TrashRoute> | null>(null);
  const [removed, setRemoved] = useState<ReadonlySet<string>>(() => new Set());
  const [restoring, setRestoring] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const running = useRef(false);

  // A new session starts its own list; the screen's lifetime cancels an in-flight page.
  useEffect(() => {
    if (!base) {
      setReader(null);
      return;
    }
    const screen = new AbortController();
    setRemoved(new Set());
    setProblem(null);
    setReader(pagedReader(base, '/v1/trash', { signal: screen.signal, lost }, setTrash));
    return () => screen.abort();
  }, [base, lost]);

  // Returning to the screen or the foreground re-reads the pages already loaded; a hidden screen
  // cancels its page and a first failure keeps page zero.
  useEffect(() => {
    if (!reader) return;
    if (!watching) {
      reader.cancel();
      return;
    }
    if (reader.state.page === 0) void reader.first();
    else void reader.reload();
  }, [reader, watching]);

  const vehicles = trash.rows.filter((row) => row.kind === 'vehicle' && !removed.has(row.id));

  // The route filters nothing: keep asking for the next page while it holds no unit and the list
  // has not ended. A unit shown now satisfies the screen; restoring it resumes the walk.
  useEffect(() => {
    if (!reader || !watching) return;
    if (trash.error || trash.busy || trash.end || trash.page === 0) return;
    if (vehicles.length > 0) return;
    void reader.next();
  }, [reader, watching, trash.error, trash.busy, trash.end, trash.page, vehicles.length]);

  const restore = async (item: TrashItem) => {
    if (!base || running.current) return;
    running.current = true;
    setRestoring(item.id);
    setProblem(null);
    try {
      await call(base, 'post', '/v1/trash/{id}/restore', { params: { id: item.id } });
      setRemoved((held) => new Set(held).add(item.id));
      feel.done();
    } catch (reason) {
      feel.refused();
      if (reason instanceof ApiError && reason.status === 401) {
        lost();
        return;
      }
      if (reason instanceof ApiError && reason.status === 404) {
        setRemoved((held) => new Set(held).add(item.id));
        setProblem(
          `${item.label} is no longer in the trash. It was restored already, or its retention ended.`,
        );
        return;
      }
      setProblem(reason instanceof Error ? reason.message : String(reason));
    } finally {
      running.current = false;
      setRestoring(null);
    }
  };

  const loading = !trash.error && (trash.page === 0 || (vehicles.length === 0 && !trash.end));
  if (!base || loading) {
    return <Busy label="Asking the install for deleted units…" />;
  }

  return (
    <Page>
      {problem ? <Refusal inset>{problem}</Refusal> : null}
      {trash.error ? (
        <>
          <Refusal inset>{trash.error}</Refusal>
          <Button
            label="Try again"
            kind="plain"
            onPress={() => {
              if (reader) void reader.retry();
            }}
          />
        </>
      ) : null}
      <Group title="Deleted units" note={Note}>
        {vehicles.length === 0 && !trash.error ? (
          <Empty icon="trash">No deleted units.</Empty>
        ) : (
          vehicles.map((item) => (
            <ListRow
              key={item.id}
              title={item.label}
              subtitle={rowSubtitle(item)}
              icon="trash"
              lines={2}
              trailing={
                <Button
                  label="Restore"
                  kind="tinted"
                  busy={restoring === item.id}
                  disabled={restoring !== null && restoring !== item.id}
                  onPress={() => void restore(item)}
                />
              }
            />
          ))
        )}
      </Group>
    </Page>
  );
}
