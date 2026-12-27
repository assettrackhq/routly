import type { ReactNode } from 'react';
import { timeColumn } from '@/components/domain/columns';
import { ChevronRight } from '@/components/icons';
import { Link } from '@/components/nav';
import { Badge, Dot } from '@/components/ui/badge';
import type { Column } from '@/components/ui/table';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { commandOf, opensUnits, reasonOf, tally } from './auditCommands';
import { type Names, placeHref, placeLabel, templateHref } from './auditPlaces';
import { type AuditRow, toolsOf } from './auditRuns';
import { actionTone, detailOf, entryLabel, targetHref, targetLabel } from './auditText';
import { deliveryFailed, deliveryLabel, driverDeliveries } from './driverDelivery';

/** A link or button inside a row that opens a run must not also open or close it. */
const own = (e: { stopPropagation: () => void }) => e.stopPropagation();

function Action({ row, open }: { row: AuditRow; open: boolean }) {
  if (row.run)
    return (
      <span className="flex items-center gap-2">
        <ChevronRight className={cn('size-3.5 transition-transform', open && 'rotate-90')} />
        <span>{m.settings_text_audit_run({ count: row.run.length })}</span>
      </span>
    );
  const tone = actionTone(row.action);
  return (
    <span className={cn('flex items-center gap-2', row.inRun && 'pl-5')}>
      {opensUnits(row) ? (
        <ChevronRight className={cn('size-3.5 transition-transform', open && 'rotate-90')} />
      ) : (
        <Dot tone={tone} />
      )}
      <span
        className={cn(
          tone === 'danger' && 'font-medium text-danger',
          tone === 'warning' && 'font-medium',
        )}
      >
        {entryLabel(row)}
      </span>
    </span>
  );
}

function Detail({ row }: { row: AuditRow }): ReactNode {
  if (row.run) return toolsOf(row.run).join(', ');
  return (
    <span className="flex flex-wrap gap-x-3">
      {detailOf(row).map(([key, value]) => (
        <span key={key}>
          {key ? `${key}: ` : null}
          <span className="text-foreground">{value}</span>
        </span>
      ))}
    </span>
  );
}

function DriverDeliveries({ detail }: { detail: string | null }) {
  const deliveries = driverDeliveries(detail);
  if (!deliveries.length) return null;
  return (
    <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
      {deliveries.map((one) => (
        <li key={one.key} className="flex max-w-full flex-wrap items-center gap-1.5">
          <code>{one.driverId}</code>
          <span title={m.settings_tip_driver_delivery_ack()}>
            <Badge
              tone={
                deliveryFailed(one.delivery?.state ?? null, one.error, one.outcome)
                  ? 'danger'
                  : 'neutral'
              }
            >
              {deliveryLabel(one.delivery?.state ?? null, one.error, one.outcome)}
            </Badge>
          </span>
          {one.error ? <span className="text-destructive break-words">{one.error}</span> : null}
        </li>
      ))}
    </ul>
  );
}

function To({ href, children }: { href: string | null; children: ReactNode }) {
  return href ? (
    <Link to={href} onClick={own} onKeyDown={own} className="text-accent hover:underline">
      {children}
    </Link>
  ) : (
    children
  );
}

function Status({ row }: { row: AuditRow }) {
  const outcomes = commandOf(row)?.outcomes ?? [];
  const counts = tally(outcomes);
  const reason = reasonOf(outcomes);
  if (!counts.length) return '—';
  return (
    <span className="flex min-w-64 flex-wrap items-center gap-x-3 gap-y-1 py-1">
      {counts.map((one) => (
        <span key={one.label} className="inline-flex items-center gap-1">
          <Badge tone={one.tone}>{one.label}</Badge>
          {outcomes.length > 1 ? one.count : null}
        </span>
      ))}
      {reason ? <span className="min-w-48 flex-1 whitespace-normal">{reason}</span> : null}
    </span>
  );
}

/** Where a command went, from which template and how it stands, in place of target and details. */
const commandColumns = (names: Names): Column<AuditRow>[] => [
  {
    key: 'place',
    header: m.settings_table_audit_place(),
    className: 'text-muted-foreground',
    cell: (row) => {
      const command = commandOf(row);
      const left = command?.outcomes.filter((one) => one.refusal).length ?? 0;
      return (
        <span className="inline-flex gap-1.5">
          <To href={placeHref(row, names)}>{placeLabel(row, names) ?? '—'}</To>
          {command && opensUnits(row) ? (
            <span>
              {m.settings_text_audit_reached({
                sent: command.outcomes.length - left,
                total: command.outcomes.length,
              })}
            </span>
          ) : null}
        </span>
      );
    },
  },
  {
    key: 'template',
    header: m.settings_term_audit_template(),
    className: 'text-muted-foreground',
    cell: (row) => {
      const command = commandOf(row);
      return (
        <span title={command?.kind ?? undefined}>
          <To href={templateHref(row)}>{command?.template?.name ?? '—'}</To>
        </span>
      );
    },
  },
  {
    key: 'status',
    header: m.settings_table_audit_status(),
    className: 'text-muted-foreground',
    cell: (row) => <Status row={row} />,
  },
];

export function auditColumns({
  names,
  unitIds,
  open,
  onActor,
  commands,
}: {
  names: Names;
  /** A unit's id by its id or its ident, the two an audit row may name it by. */
  unitIds: Map<string, string>;
  open: ReadonlySet<string>;
  onActor: (row: AuditRow) => void;
  /** Only commands are listed, so they take columns of their own. */
  commands: boolean;
}): Column<AuditRow>[] {
  const common: Column<AuditRow>[] = [
    { ...timeColumn((row: AuditRow) => row.at), sort: (row) => row.at },
    {
      key: 'actor',
      header: m.common_term_user(),
      sort: (row) => row.actor,
      cell: (row) => (
        <span className="flex items-center gap-1.5">
          <button
            type="button"
            title={m.settings_tip_audit_actor({ name: row.actor })}
            onKeyDown={own}
            className="truncate hover:underline"
            onClick={(e) => {
              own(e);
              onActor(row);
            }}
          >
            {row.actor}
          </button>
          {row.actorKind === 'agent' ? <Badge tone="info">{m.settings_badge_key()}</Badge> : null}
          {row.actorKind === 'alert' ? <Badge tone="info">{m.settings_badge_alert()}</Badge> : null}
        </span>
      ),
    },
    {
      key: 'action',
      header: m.settings_term_action(),
      sort: (row) => row.action,
      cell: (row) => (
        <div>
          <Action row={row} open={open.has(row.id)} />
          <DriverDeliveries detail={row.detail} />
        </div>
      ),
    },
  ];
  if (commands) return [...common, ...commandColumns(names)];
  return [
    ...common,
    {
      key: 'target',
      header: m.settings_table_target(),
      hide: 'sm',
      className: 'text-muted-foreground',
      cell: (row) => {
        if (row.run) return null;
        return <To href={targetHref(row, unitIds, names)}>{targetLabel(row, names)}</To>;
      },
    },
    {
      key: 'detail',
      header: m.common_term_details(),
      hide: 'md',
      className: 'text-muted-foreground',
      cell: (row) => <Detail row={row} />,
    },
  ];
}
