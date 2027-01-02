import type { MediaRow } from '@/api/schema';
import { MEDIA_SOURCE } from '@/domain/meta';
import { go } from '@/flows/go';
import { bytes, dateTime, duration } from '@/lib/format';
import { to } from '@/navigation/routes';
import { Group, Inset, ListRow, Refusal, Txt } from '@/ui';
import { fileLabel } from './retention';
import { useFileDownload } from './save';

export { fileLabel } from './retention';

export function FileDownload({ file }: { file: MediaRow }) {
  const state = useFileDownload();
  return (
    <>
      <ListRow
        title={
          state.sheetOpen
            ? 'Save or share in the system sheet'
            : state.busy
              ? 'Cancel download'
              : 'Save or share file'
        }
        subtitle={
          state.sheetOpen
            ? 'Choose a destination in the system sheet. Dismissing it does not confirm a save.'
            : state.busy
              ? 'The whole file must arrive before it can be handed off.'
              : undefined
        }
        value={state.busy && !state.sheetOpen ? bytes(state.received) : undefined}
        progress={state.busy ? (state.total ? state.received / state.total : 0) : undefined}
        icon={state.busy && !state.sheetOpen ? 'xmark.circle' : 'arrow.down.circle'}
        iconTone="info"
        chevron={false}
        onPress={
          state.sheetOpen ? undefined : () => (state.busy ? state.cancel() : void state.start(file))
        }
      />
      {state.error ? (
        <Inset>
          <Refusal>{state.error}</Refusal>
        </Inset>
      ) : null}
      {state.done === null ? null : (
        <Inset>
          <Txt face="footnote" tone="muted">
            {`The whole ${bytes(state.done)} file reached the system save/share sheet. The sheet does not tell Routly whether a copy was saved or shared.`}
          </Txt>
        </Inset>
      )}
    </>
  );
}

const placeLinks = (file: MediaRow) => [
  file.vehicleId ? (
    <ListRow
      key="unit"
      title={file.vehicleName ?? 'Unit'}
      subtitle="Open the unit"
      icon="car"
      onPress={go(to('unit', { id: file.vehicleId }))}
    />
  ) : null,
  file.eventId ? (
    <ListRow
      key="event"
      title="Event"
      subtitle="Open the event behind this story"
      icon="exclamationmark.triangle"
      iconTone="warning"
      onPress={go(to('event', { id: file.eventId }))}
    />
  ) : null,
];

export function FileDetails({
  file,
  zone,
  canDownload,
}: {
  file: MediaRow;
  zone?: string;
  canDownload: boolean;
}) {
  const source = MEDIA_SOURCE[file.source];
  return (
    <Group title={fileLabel(file)}>
      <ListRow title="Camera" value={file.ident} chevron={false} />
      {file.channel === null ? null : (
        <ListRow title="Channel" value={String(file.channel)} chevron={false} />
      )}
      <ListRow title="Kind" value={file.kind} subtitle={file.contentType} chevron={false} />
      <ListRow title="Source" value={source.label} icon={source.icon} chevron={false} />
      <ListRow title="Recorded" value={dateTime(file.startedAt, zone)} chevron={false} />
      <ListRow title="Duration" value={duration(file.durationMs)} chevron={false} />
      <ListRow title="Size" value={bytes(file.sizeBytes)} chevron={false} />
      <ListRow
        title="Retention expiry"
        value={file.expiresAt ? dateTime(file.expiresAt, zone) : 'Not scheduled'}
        chevron={false}
      />
      <ListRow
        title="Hold"
        value={file.heldUntil ? `Until ${dateTime(file.heldUntil, zone)}` : 'None'}
        subtitle={
          [file.heldReason, file.heldByName, file.heldAt ? dateTime(file.heldAt, zone) : null]
            .filter(Boolean)
            .join(' · ') || undefined
        }
        chevron={false}
      />
      {placeLinks(file)}
      {canDownload && file.status === 'ready' ? <FileDownload file={file} /> : null}
      {canDownload ? null : (
        <Inset>
          <Txt face="footnote" tone="muted">
            Downloading requires media.download.
          </Txt>
        </Inset>
      )}
    </Group>
  );
}
