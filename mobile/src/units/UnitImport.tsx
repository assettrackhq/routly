// The server alone decides what an import changes. Applying repeats the rows that were previewed,
// once, and never substitutes a sequence of single-unit creates.
import { useEffect, useRef, useState } from 'react';
import { accessDecision, useAccess } from '@/api/access';
import { useSend } from '@/api/hooks';
import type { UnitImported, UnitImportRow } from '@/api/schema';
import { feel } from '@/lib/feel';
import { useUnsavedChanges } from '@/navigation/unsaved';
import { ask, Busy, Button, Field, Group, Inset, ListRow, Missing, Page, Refusal } from '@/ui';
import {
  type CsvTable,
  IMPORT_FIELDS,
  IMPORT_LABELS,
  type ImportColumns,
  type ImportField,
  importRows,
  parseCsv,
  suggestedColumns,
} from './csv';

type ImportState = { table: CsvTable | null; columns: ImportColumns | null };
const unprepared: ImportState = { table: null, columns: null };

function ImportLines({ answer }: { answer: UnitImported }) {
  return (
    <>
      <Group title={answer.applied ? 'Import applied' : 'Dry run · nothing written'}>
        {answer.lines.map((line, at) => (
          <ListRow
            // biome-ignore lint/suspicious/noArrayIndexKey: Import results are immutable and preserve the exact row order.
            key={`${at}:${line.ident}`}
            title={`${at + 1}. ${line.ident || 'No device ID'}`}
            subtitle={line.error ?? (line.changes.length ? line.changes.join(', ') : undefined)}
            subtitleTone={line.error ? 'danger' : undefined}
            value={line.outcome}
            tone={line.error ? 'danger' : undefined}
            lines={2}
            untruncated
            chevron={false}
          />
        ))}
      </Group>
      {answer.newGroups.length ? (
        <Group title={answer.applied ? 'New groups' : 'New groups on apply'}>
          {answer.newGroups.map((name) => (
            <ListRow key={name} title={name} icon="rectangle.3.group" chevron={false} />
          ))}
        </Group>
      ) : null}
    </>
  );
}

function ImportForm({ canWrite, accessError }: { canWrite: boolean; accessError: string | null }) {
  const write = useSend('post', '/v1/vehicles/import');
  const [text, setText] = useState('');
  const [{ table, columns }, setPrepared] = useState<ImportState>(unprepared);
  const [rows, setRows] = useState<UnitImportRow[]>([]);
  const [answer, setAnswer] = useState<UnitImported | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [phase, setPhase] = useState<'preview' | 'apply' | null>(null);
  const revision = useRef(0);
  const running = useRef(false);
  const applying = useRef(false);
  const accepted = useRef(false);
  const writable = useRef(canWrite);
  writable.current = canWrite;
  const leave = useUnsavedChanges(Boolean(text) && answer?.applied !== true);

  const changeText = (value: string) => {
    if (!writable.current || applying.current || accepted.current) return;
    revision.current += 1;
    setText(value);
    setPrepared(unprepared);
    setRows([]);
    setAnswer(null);
    setProblem(null);
  };

  const prepare = () => {
    if (!writable.current || applying.current || accepted.current) return;
    try {
      const next = parseCsv(text);
      revision.current += 1;
      setPrepared({ table: next, columns: suggestedColumns(next.headers) });
      setRows([]);
      setAnswer(null);
      setProblem(null);
    } catch (reason) {
      setPrepared(unprepared);
      revision.current += 1;
      setAnswer(null);
      setProblem(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const choose = (field: ImportField) => {
    if (!writable.current || applying.current || accepted.current || !table || !columns) return;
    ask(
      IMPORT_LABELS[field],
      [
        { label: 'Not imported' },
        ...table.headers.map((header) => ({ label: header || 'Empty heading' })),
      ],
      (at) => {
        if (at === null || !writable.current || applying.current || accepted.current) return;
        revision.current += 1;
        setPrepared((held) => ({
          ...held,
          columns: held.columns ? { ...held.columns, [field]: at === 0 ? null : at - 1 } : null,
        }));
        setRows([]);
        setAnswer(null);
        setProblem(null);
      },
    );
  };

  const preview = async () => {
    if (!writable.current || running.current || accepted.current || !table || !columns) return;
    let checked: UnitImportRow[];
    try {
      checked = importRows(table, columns);
    } catch (reason) {
      setProblem(reason instanceof Error ? reason.message : String(reason));
      return;
    }
    running.current = true;
    const mine = revision.current;
    setProblem(null);
    setPhase('preview');
    try {
      const result = await write.send({ body: { rows: checked, dryRun: true } });
      if (result === null) return feel.refused();
      if (mine !== revision.current) return;
      setRows(checked);
      setAnswer(result);
    } finally {
      running.current = false;
      setPhase(null);
    }
  };

  const apply = async () => {
    if (
      !writable.current ||
      running.current ||
      accepted.current ||
      !answer ||
      answer.applied ||
      rows.length === 0
    )
      return;
    running.current = true;
    applying.current = true;
    const mine = revision.current;
    setProblem(null);
    setPhase('apply');
    try {
      const result = await write.send({ body: { rows } });
      if (result === null) return feel.refused();
      if (mine !== revision.current) return;
      // An ambiguous or malformed success never tells the person that their fleet was imported.
      if (!result.applied) {
        setProblem('The install did not confirm that the import was applied.');
        feel.refused();
        return;
      }
      feel.done();
      accepted.current = true;
      setAnswer(result);
    } finally {
      running.current = false;
      applying.current = false;
      setPhase(null);
    }
  };

  return (
    <Page>
      <Group
        title="CSV text"
        note="Paste a spreadsheet export with a header row. The text is not logged or retained."
      >
        <Inset>
          <Field
            label="CSV text"
            value={text}
            onChangeText={changeText}
            placeholder="ident,name,plate"
            multiline
            disabled={phase === 'apply' || answer?.applied === true}
          />
        </Inset>
      </Group>
      {canWrite ? (
        <Button
          label="Read columns"
          onPress={prepare}
          disabled={!text.trim() || phase !== null || answer?.applied === true}
        />
      ) : null}
      {table && columns ? (
        <Group title="Column mapping" note="Choose the source column for each imported field.">
          {IMPORT_FIELDS.map((field) => (
            <ListRow
              key={field}
              title={IMPORT_LABELS[field]}
              value={
                columns[field] === null
                  ? 'Not imported'
                  : table.headers[columns[field]] || 'Empty heading'
              }
              onPress={
                canWrite && phase !== 'apply' && answer?.applied !== true
                  ? () => choose(field)
                  : undefined
              }
            />
          ))}
        </Group>
      ) : null}
      <Refusal inset>{accessError ?? problem ?? write.error}</Refusal>
      {canWrite ? (
        <Inset gap={8}>
          <Button
            label="Preview import"
            busy={phase === 'preview'}
            disabled={!table || !columns || phase === 'apply' || answer?.applied === true}
            onPress={() => void preview()}
          />
          <Button
            label="Import units"
            busy={phase === 'apply'}
            disabled={!answer || answer.applied}
            onPress={() => void apply()}
          />
          <Button
            label="Clear"
            kind="plain"
            disabled={phase === 'apply'}
            onPress={() => {
              accepted.current = false;
              leave(() => changeText(''));
            }}
          />
        </Inset>
      ) : null}
      {answer ? <ImportLines answer={answer} /> : null}
    </Page>
  );
}

export function UnitImport() {
  const access = useAccess();
  const decision = accessDecision(access, 'settings.write');
  const [opened, setOpened] = useState(decision.state === 'ready');
  useEffect(() => {
    if (decision.state === 'ready') setOpened(true);
  }, [decision.state]);
  if (!opened) {
    if (decision.state === 'loading') return <Busy label="Reading your access…" />;
    if (decision.state === 'unavailable') {
      return (
        <Page>
          <Missing>{decision.message}</Missing>
          <Button label="Try again" kind="plain" onPress={access.reload} />
        </Page>
      );
    }
    if (decision.state !== 'ready') return <Missing>{decision.message}</Missing>;
  }
  return (
    <ImportForm
      canWrite={decision.state === 'ready'}
      accessError={decision.state === 'unavailable' ? decision.message : null}
    />
  );
}
