// The TachoSync import's state: whether a company is linked, when the import last ran, what it
// last failed on and how many remote downloads it imported. The console links the company, enters
// the key and runs an import; this screen only reads, and asks again when a person asks it to.
import { Stack } from 'expo-router';
import { readFailure } from '@/api/failure';
import { useLoad } from '@/api/hooks';
import { useSession } from '@/api/session';
import { dateTime } from '@/lib/format';
import { Busy, Button, Group, Inset, ListRow, Page, Pill, Refusal } from '@/ui';
import { importedText, linkedText } from './labels';

const NO_SECRET = 'Set FS_SECRET_KEY on this install to store a TachoSync key.';

export function TachoSyncStatus() {
  const { readerTimezone } = useSession();
  const reading = useLoad('/v1/tacho/sync');
  const state = reading.data;
  const zone = readerTimezone ?? undefined;

  return (
    <Page>
      <Stack.Screen options={{ title: 'TachoSync' }} />
      {reading.error ? <Refusal inset>{readFailure(reading.error, reading.cause)}</Refusal> : null}
      {state ? (
        <>
          <Group
            title="Link"
            note="One TachoSync company is linked per organisation, in the console. Its remote downloads are imported every hour."
          >
            {state.company ? (
              <ListRow
                title={linkedText(state.company.name)}
                subtitle="Company the hourly import reads"
                icon="checkmark.circle.fill"
                iconTone="success"
                trailing={<Pill label="Linked" tone="success" />}
                chevron={false}
              />
            ) : (
              <ListRow
                title="Not linked"
                subtitle="A person links a TachoSync company and its key in the console."
                icon="xmark.circle"
                iconTone="quiet"
                trailing={<Pill label="Not linked" tone="neutral" />}
                chevron={false}
              />
            )}
            {!state.company && !state.canStore ? (
              <ListRow
                title="Install key"
                subtitle={NO_SECRET}
                icon="key.fill"
                iconTone="warning"
                chevron={false}
              />
            ) : null}
          </Group>
          <Group
            title="Import"
            note="Running an import, linking and unlinking stay in the console; the phone reads the status."
          >
            <ListRow
              title="Last run"
              value={state.lastRunAt ? dateTime(state.lastRunAt, zone) : 'Not run yet'}
              chevron={false}
            />
            <ListRow
              title="Last error"
              subtitle={state.lastError ?? undefined}
              subtitleTone={state.lastError ? 'danger' : undefined}
              value={state.lastError ? undefined : 'None'}
              icon={state.lastError ? 'exclamationmark.triangle.fill' : undefined}
              iconTone="danger"
              chevron={false}
            />
            <ListRow title="Imported" value={importedText(state.imported)} chevron={false} />
            <ListRow
              title="Imported through"
              value={state.checkpoint ? dateTime(state.checkpoint, zone) : 'Nothing imported yet'}
              chevron={false}
            />
          </Group>
        </>
      ) : reading.loading ? (
        <Busy label="Asking the install whether TachoSync is linked…" />
      ) : null}
      <Inset>
        <Button label="Check again" kind="tinted" icon="arrow.clockwise" onPress={reading.reload} />
      </Inset>
    </Page>
  );
}
