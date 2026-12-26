import { type ReactNode, useContext, useEffect, useRef } from 'react';
import type { UnitCommand } from '@/api';
import { Boxes } from '@/components/icons';
import { FlatHost } from '@/components/layout/ContentContext';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHead } from '@/components/ui/card';
import { InfoChip } from '@/components/ui/chip';
import { EmptyState, Skeletons } from '@/components/ui/feedback';
import { Warning } from '@/components/ui/notice';
import { type Column, DataTable } from '@/components/ui/table';
import { dayAt } from '@/format';
import { cn } from '@/lib/cn';
import { usePhone } from '@/lib/usePhone';
import { m } from '@/paraglide/messages.js';
import { kindOf, nameOf, removalOf, replyOf, STATE_META } from './meta';

const NOTHING = <span className="text-muted-foreground">—</span>;

/** A direct command has no template to be called by, so its values stand under its kind. */
function Command({ c }: { c: UnitCommand }) {
  const kind = kindOf(c);
  return (
    <p className="font-medium wrap-anywhere" title={kind}>
      {c.template ? nameOf(c) : kind}
    </p>
  );
}

function Status({ c }: { c: UnitCommand }) {
  const how = [
    c.attempts > 1 ? m.commands_badge_attempts({ count: c.attempts }) : null,
    c.rttMs === null ? null : m.commands_text_rtt({ ms: c.rttMs }),
  ].filter(Boolean);
  return (
    <span title={how.join(', ') || undefined}>
      <Badge tone={STATE_META[c.state].tone}>{STATE_META[c.state].label}</Badge>
    </span>
  );
}

function SentBy({ c }: { c: UnitCommand }) {
  return (
    <span className="inline-flex max-w-full flex-wrap items-center gap-1.5">
      {c.askedBy ?? m.commands_text_system()}
      {c.group ? (
        <InfoChip title={m.commands_tip_group({ name: c.group.name })} className="max-w-full">
          <Boxes />
          <span className="truncate">{c.group.name}</span>
        </InfoChip>
      ) : null}
    </span>
  );
}

function Answer({ c }: { c: UnitCommand }) {
  const said = replyOf(c);
  return said ? (
    <p className={cn('whitespace-pre-wrap wrap-anywhere', said.failed && 'text-danger')}>
      {said.text}
    </p>
  ) : null;
}

/** Every command this unit was sent, the waiting ones first, with what came of each. */
export function CommandHistory({
  title,
  action,
  empty,
  commands,
  loading,
  waiting,
  limit,
  maySend,
  mayRemove,
  onRemove,
  busy,
  pager,
}: {
  title: string;
  /** Beside the title; on a phone, above everything. */
  action?: ReactNode;
  /** In place of the usual words when nothing was sent. */
  empty?: ReactNode;
  commands: UnitCommand[] | null;
  loading: boolean;
  /** How many wait, of how many that may. */
  waiting: number;
  limit: number;
  maySend: boolean;
  mayRemove: (c: UnitCommand) => boolean;
  onRemove: (id: string) => void;
  busy: boolean;
  pager: ReactNode;
}) {
  const pane = useContext(FlatHost);
  const phone = usePhone();
  const list = useRef<HTMLDivElement>(null);
  const removeButtons = useRef(new Map<string, HTMLButtonElement>());
  const pendingFocus = useRef<{ removedId: string; targets: string[] } | null>(null);
  const count = waiting ? m.commands_text_waiting({ count: waiting, limit }) : undefined;
  const full = maySend && limit > 0 && waiting >= limit ? m.commands_text_full() : null;
  // A failed load has no rows to call none: the line above says why.
  const none = commands
    ? (empty ?? <EmptyState title={m.commands_empty_none()} text={m.commands_empty_none_text()} />)
    : null;
  const remove = (c: UnitCommand, className?: string) =>
    c.state === 'queued' && mayRemove(c) ? (
      <Button
        ref={(node) => {
          if (node) removeButtons.current.set(c.id, node);
          else removeButtons.current.delete(c.id);
        }}
        size="sm"
        disabled={busy}
        className={className}
        aria-label={m.commands_button_remove_label({ command: nameOf(c), at: dayAt(c.createdAt) })}
        onClick={(event) => {
          if (typeof document !== 'undefined' && document.activeElement === event.currentTarget) {
            const waitingRows = (commands ?? []).filter(
              (row) => row.state === 'queued' && mayRemove(row),
            );
            const at = waitingRows.findIndex((row) => row.id === c.id);
            const targets =
              at < 0
                ? []
                : [
                    ...waitingRows.slice(at + 1).map((row) => row.id),
                    ...waitingRows
                      .slice(0, at)
                      .reverse()
                      .map((row) => row.id),
                  ];
            pendingFocus.current = { removedId: c.id, targets };
          } else {
            pendingFocus.current = null;
          }
          onRemove(c.id);
        }}
      >
        {m.common_button_remove()}
      </Button>
    ) : null;

  // After a keyboard removal the button is gone: move focus to the next waiting row, else the one
  // before it, once the reloaded list no longer shows the removed row as waiting, but only if
  // focus was really lost, not when the person moved elsewhere or the removal failed.
  useEffect(() => {
    const asked = pendingFocus.current;
    if (!asked || busy || loading || !commands) return;
    const stillWaiting = commands.some(
      (c) => c.id === asked.removedId && c.state === 'queued' && mayRemove(c),
    );
    if (stillWaiting) return;
    pendingFocus.current = null;
    if (
      typeof document === 'undefined' ||
      (document.activeElement !== null && document.activeElement !== document.body)
    )
      return;
    const next = asked.targets.find((id) => {
      const row = commands.find((c) => c.id === id);
      return row !== undefined && row.state === 'queued' && mayRemove(row);
    });
    const button = next ? removeButtons.current.get(next) : undefined;
    if (button) button.focus();
    else list.current?.focus();
  }, [commands, loading, busy, mayRemove]);

  if (pane || phone)
    return (
      <div ref={list} tabIndex={-1} className={cn('grid', !pane && 'gap-3')}>
        {pane ? <CardHead title={title} hint={count} /> : action}
        {!pane && count ? <p className="text-label text-muted-foreground">{count}</p> : null}
        {full ? <Warning className={cn(pane && 'mb-2')}>{full}</Warning> : null}
        {loading ? <Skeletons n={3} className="h-14" /> : null}
        {commands?.length ? (
          <ul className={pane ? 'divide-y divide-border' : 'grid gap-2'}>
            {commands.map((c) => (
              <li key={c.id}>
                <Card className={cn('grid gap-1 text-label', pane ? 'py-2.5' : 'p-3')}>
                  <div className="flex items-start gap-2 text-body">
                    <div className="min-w-0 flex-1">
                      <Command c={c} />
                    </div>
                    <Status c={c} />
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
                    <SentBy c={c} />
                    <span className="tabular-nums">{dayAt(c.createdAt)}</span>
                  </div>
                  {removalOf(c) ? <p className="text-muted-foreground">{removalOf(c)}</p> : null}
                  <Answer c={c} />
                  {remove(c, 'mt-1 w-full justify-center')}
                </Card>
              </li>
            ))}
          </ul>
        ) : !loading ? (
          none
        ) : null}
        {pager}
      </div>
    );

  const columns: Column<UnitCommand>[] = [
    {
      key: 'command',
      header: m.commands_table_command(),
      cell: (c) => <Command c={c} />,
      className: 'w-1/5 whitespace-normal',
    },
    {
      key: 'state',
      header: m.commands_table_status(),
      cell: (c) => (
        <div className="grid justify-items-start gap-0.5 py-1">
          <Status c={c} />
          {removalOf(c) ? <span className="text-muted-foreground">{removalOf(c)}</span> : null}
        </div>
      ),
      className: 'w-40 whitespace-normal',
    },
    { key: 'by', header: m.commands_table_by(), cell: (c) => <SentBy c={c} />, className: 'w-1/4' },
    { key: 'at', header: m.commands_table_at(), cell: (c) => dayAt(c.createdAt) },
    {
      key: 'reply',
      header: m.commands_table_answer(),
      cell: (c) => (replyOf(c) ? <Answer c={c} /> : NOTHING),
      className: 'w-1/4 whitespace-normal',
    },
    { key: 'act', header: '', align: 'right', className: 'w-24', cell: (c) => remove(c) },
  ];

  return (
    <div ref={list} tabIndex={-1}>
      <Card className="overflow-hidden">
        <CardHead title={title} hint={count} action={action} />
        {full ? <Warning className="rounded-none px-4">{full}</Warning> : null}
        <DataTable
          rows={commands ?? (loading ? undefined : [])}
          columns={columns}
          loading={loading}
          empty={none}
        />
        {pager}
      </Card>
    </div>
  );
}
