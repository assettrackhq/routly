// The group's units in one table: who will receive the command and who will not, with a button to
// leave a unit out of this send and one to take it back.
import type { CommandTemplateCheck, CommandTemplateCheckUnit } from '@routly/contract';
import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { type Column, DataTable } from '@/components/ui/table';
import { m } from '@/paraglide/messages.js';

type Row = { id: string; name: string; reason: string | null; removed: boolean };

/** A few words in place of the server's sentence, which the result table shows in full. */
function reasonOf(unit: CommandTemplateCheckUnit, check: CommandTemplateCheck): string {
  if (unit.protocol === null) return m.commands_text_reason_unknown();
  return unit.protocol === check.protocol
    ? m.commands_text_reason_model()
    : m.commands_text_reason_device();
}

/** By name, not by who is connected: a new check must not move a row from under the pointer. */
const byName = (a: Row, b: Row) => a.name.localeCompare(b.name, undefined, { numeric: true });

export function GroupCommandUnits({
  check,
  removed,
  onRemoved,
  busy,
}: {
  check: CommandTemplateCheck;
  removed: ReadonlySet<string>;
  onRemoved: (removed: ReadonlySet<string>) => void;
  busy: boolean;
}) {
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const focusNext = useRef<string | null>(null);
  // The pressed button leaves with its row, so the focus goes to a neighbour once it has moved.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the rows have moved
  useEffect(() => {
    if (focusNext.current) buttons.current.get(focusNext.current)?.focus();
    focusNext.current = null;
  }, [removed]);

  const receivers: Row[] = [...check.receivesNow, ...check.queued].map((one) => ({
    id: one.unitId,
    name: one.unitName,
    reason: removed.has(one.unitId) ? m.commands_text_reason_removed() : null,
    removed: removed.has(one.unitId),
  }));
  const refused: Row[] = check.refused.map((one) => ({
    id: one.unitId,
    name: one.unitName,
    reason: reasonOf(one, check),
    removed: false,
  }));
  const will = receivers.filter((one) => !one.removed).sort(byName);
  const wont = [...receivers.filter((one) => one.removed), ...refused].sort(byName);

  const toggle = (row: Row) => {
    const peers = row.removed ? wont.filter((one) => one.removed) : will;
    const at = peers.indexOf(row);
    focusNext.current = (peers[at + 1] ?? peers[at - 1] ?? row).id;
    const next = new Set(removed);
    if (!next.delete(row.id)) next.add(row.id);
    onRemoved(next);
  };

  const columns: Column<Row>[] = [
    {
      key: 'unit',
      header: m.commands_table_unit(),
      cell: (row) => row.name,
      className: 'whitespace-normal wrap-anywhere',
    },
    {
      key: 'reason',
      header: m.commands_table_reason(),
      cell: (row) => row.reason,
      className: 'whitespace-normal text-muted-foreground',
    },
    {
      key: 'action',
      header: '',
      align: 'right',
      cell: (row) =>
        row.reason === null || row.removed ? (
          <Button
            ref={(node) => {
              if (node) buttons.current.set(row.id, node);
              else buttons.current.delete(row.id);
            }}
            variant="ghost"
            size="sm"
            disabled={busy}
            aria-label={
              row.removed
                ? m.commands_button_add_back_unit({ unit: row.name })
                : m.commands_button_remove_unit({ unit: row.name })
            }
            onClick={() => toggle(row)}
          >
            {row.removed ? m.commands_button_add_back() : m.common_button_remove()}
          </Button>
        ) : null,
    },
  ];
  return (
    // The two headings say what the columns are; the header row stays for a screen reader.
    <div className="[&_thead]:sr-only">
      <DataTable
        rows={[...will, ...wont]}
        columns={columns}
        groupOf={(row) =>
          row.reason === null
            ? m.commands_text_will_receive({ count: will.length })
            : m.commands_text_wont_receive({ count: wont.length })
        }
        height="max-h-[50vh]"
        empty={<p>{m.commands_empty_group()}</p>}
      />
    </div>
  );
}
