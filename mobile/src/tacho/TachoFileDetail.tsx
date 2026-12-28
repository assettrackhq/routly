// One tachograph file: what it says it is, when the unit or card was read, the period it holds,
// who it belongs to, what reading it left to warn about, and the verifier that checked it.
import { Stack } from 'expo-router';
import { useState } from 'react';
import { accessDecision, useAccess } from '@/api/access';
import { readFailure } from '@/api/failure';
import { usePoll } from '@/api/hooks';
import type { TachoFileDetail as Detail, TachoFile } from '@/api/schema';
import { useSession } from '@/api/session';
import { TACHO_COMPLETENESS, TACHO_KIND, TACHO_SIGNATURE, TACHO_SOURCE } from '@/domain/meta';
import { go } from '@/flows/go';
import { bytes, dateTime } from '@/lib/format';
import { RecordMissing } from '@/navigation/RecordMissing';
import { to } from '@/navigation/routes';
import { Busy, Group, ListRow, Page, Refusal } from '@/ui';
import { AssignTachoFile } from './AssignTachoFile';
import {
  CARD_TYPES,
  COMPLETENESS_NOTE,
  fileTitle,
  GENERATIONS,
  kindName,
  ownerText,
  periodText,
  SIGNATURE_NOTE,
} from './labels';
import { TachoOriginal } from './TachoOriginal';

const DRIVER_DENIED = 'Opening the driver screen needs drivers.read.';

function Opened({
  detail,
  error,
  onReload,
}: {
  detail: Detail;
  error: string | null;
  onReload: () => void;
}) {
  const [assigned, setAssigned] = useState<{ id: string; file: TachoFile } | null>(null);
  const shown = assigned?.id === detail.file.id ? { ...detail, file: assigned.file } : detail;
  const { readerTimezone, organizationTimezone } = useSession();
  const driverAccess = accessDecision(useAccess(), 'drivers.read');
  const canOpenDriver = driverAccess.state === 'ready';
  const driverNote =
    shown.file.driver && !canOpenDriver
      ? driverAccess.state === 'denied'
        ? DRIVER_DENIED
        : driverAccess.state === 'unavailable'
          ? driverAccess.message
          : undefined
      : undefined;
  const { file, warnings, verifier } = shown;
  const completeness = TACHO_COMPLETENESS[file.completeness];
  const signature = TACHO_SIGNATURE[file.signature];
  const source = TACHO_SOURCE[file.source];
  const kind = TACHO_KIND[file.kind];
  const identity = [
    ['VIN', file.identity.vin],
    [
      'Plate',
      file.identity.plate
        ? `${file.identity.plate}${file.identity.plateNation ? ` (${file.identity.plateNation})` : ''}`
        : null,
    ],
    [
      'Card number',
      file.identity.cardNumber
        ? `${file.identity.cardNumber}${file.identity.cardNation ? ` (${file.identity.cardNation})` : ''}`
        : null,
    ],
    ['Card type', file.cardType ? CARD_TYPES[file.cardType] : null],
    ['Generation', file.generation ? GENERATIONS[file.generation] : null],
  ].filter((row): row is [string, string] => row[1] !== null);
  const unmatched = !file.vehicle && !file.driver;

  return (
    <Page>
      <Stack.Screen options={{ title: fileTitle(file) }} />
      <Refusal inset>{error}</Refusal>
      <Group
        title="Reading"
        note={
          file.completeness === 'damaged'
            ? 'The install’s metadata records this file as damaged and kept. That records damage and retention metadata, not that the original file can still be downloaded.'
            : undefined
        }
      >
        <ListRow
          title="Completeness"
          value={completeness.label}
          icon={completeness.icon}
          iconTone={completeness.tone}
          subtitle={COMPLETENESS_NOTE[file.completeness]}
          subtitleTone={file.completeness === 'damaged' ? 'danger' : undefined}
          chevron={false}
        />
        <ListRow
          title="Signature"
          value={signature.label}
          icon={signature.icon}
          iconTone={signature.tone}
          subtitle={SIGNATURE_NOTE[file.signature]}
          chevron={false}
        />
        <ListRow title="Verifier" subtitle={verifier} chevron={false} />
      </Group>
      <Group title="File">
        <ListRow title="Kind" value={kindName(file)} icon={kind.icon} chevron={false} />
        <ListRow title="File name" value={file.fileName ?? 'None given'} chevron={false} />
        <ListRow
          title="Received"
          value={dateTime(file.receivedAt, readerTimezone ?? undefined)}
          chevron={false}
        />
        <ListRow
          title="Downloaded"
          value={
            file.downloadedAt
              ? dateTime(file.downloadedAt, readerTimezone ?? undefined)
              : 'Not recorded'
          }
          chevron={false}
        />
        <ListRow
          title="Activity period"
          value={periodText(file, organizationTimezone)}
          chevron={false}
        />
        <ListRow title="Size" value={bytes(file.size)} chevron={false} />
        <ListRow
          title="Source"
          value={source.label}
          icon={source.icon}
          iconTone={source.tone}
          chevron={false}
        />
        <ListRow title="SHA-256" subtitle={file.sha256} chevron={false} />
      </Group>
      <TachoOriginal file={file} />
      <Group title="What the file says it is">
        {identity.length === 0 ? (
          <ListRow title="Nothing recorded in the file" chevron={false} />
        ) : (
          identity.map(([label, value]) => (
            <ListRow key={label} title={label} value={value} chevron={false} />
          ))
        )}
      </Group>
      <Group
        title="Belongs to"
        note={
          unmatched
            ? 'No vehicle or driver claimed this file yet. Assign it here or in the console.'
            : driverNote
        }
      >
        {file.vehicle ? (
          <ListRow
            title={file.vehicle.name}
            subtitle="Vehicle unit"
            icon="truck.box.fill"
            onPress={go(to('unit', { id: file.vehicle.id }))}
          />
        ) : null}
        {file.driver ? (
          <ListRow
            title={file.driver.name}
            subtitle="Driver card"
            icon="person.text.rectangle.fill"
            onPress={canOpenDriver ? go(to('driver', { id: file.driver.id })) : undefined}
            chevron={canOpenDriver}
          />
        ) : null}
        {unmatched ? (
          <ListRow
            title={ownerText(file)}
            subtitle="Waiting for an owner"
            icon="questionmark.circle"
            iconTone="warning"
            chevron={false}
          />
        ) : null}
        {unmatched ? (
          <AssignTachoFile
            file={file}
            onAssigned={(updated) => {
              setAssigned({ id: detail.file.id, file: updated });
              onReload();
            }}
          />
        ) : null}
      </Group>
      <Group title="Warnings">
        {warnings.length === 0 ? (
          <ListRow title="Nothing to warn about" chevron={false} />
        ) : (
          warnings.map((warning, index) => (
            <ListRow
              // biome-ignore lint/suspicious/noArrayIndexKey: warnings have no id and the same warning can repeat, so the parser's order is the list
              key={`${index}:${warning}`}
              title={warning}
              untruncated
              icon="exclamationmark.triangle.fill"
              iconTone="warning"
              chevron={false}
            />
          ))
        )}
      </Group>
    </Page>
  );
}

export function TachoFileDetail({ id }: { id: string }) {
  const reading = usePoll('/v1/tacho/files/{id}', {
    params: { id },
    resetOnKeyChange: true,
    dropOnRefusal: true,
  });
  if (reading.pending) return <Busy label="Asking the install about this file…" />;
  if (reading.error && !reading.data) {
    return (
      <RecordMissing fallback={to('tachoFiles')}>
        {readFailure(reading.error, reading.cause)}
      </RecordMissing>
    );
  }
  if (!reading.data) return <Busy label="Asking the install about this file…" />;
  return (
    <Opened
      key={id}
      detail={reading.data}
      error={reading.error ? readFailure(reading.error, reading.cause) : null}
      onReload={reading.reload}
    />
  );
}
