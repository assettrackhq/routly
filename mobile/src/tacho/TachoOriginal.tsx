// Downloads the whole original DDD file, verifies its SHA-256 against the install's record, and
// hands it to the system save/share sheet. A 410 is final: the original is gone and there is no
// retry to offer.
import type { TachoFile } from '@/api/schema';
import { bytes } from '@/lib/format';
import { useDownload } from '@/media/save';
import { GUTTER } from '@/theme';
import { Group, ListRow, Refusal, Txt } from '@/ui';
import { ORIGINAL_GONE, originalFailure, prepareOriginal } from './original';

export function TachoOriginal({ file }: { file: TachoFile }) {
  const state = useDownload<TachoFile>(prepareOriginal, originalFailure);
  const gone = state.error === ORIGINAL_GONE;
  const { busy, sheetOpen, done, error } = state;

  return (
    <Group title="Original file">
      {gone ? (
        <ListRow
          title="Original no longer on the server"
          subtitle={ORIGINAL_GONE}
          icon="xmark.circle"
          iconTone="warning"
          chevron={false}
        />
      ) : (
        <ListRow
          title={
            sheetOpen
              ? 'Save or share in the system sheet'
              : busy
                ? 'Cancel download'
                : done === null
                  ? 'Download original'
                  : 'Download original again'
          }
          subtitle={
            sheetOpen
              ? 'Choose a destination in the system sheet. Dismissing it does not confirm a save.'
              : busy
                ? 'The whole original must arrive and match the recorded checksum before it is handed off.'
                : 'Downloads the original DDD file and checks its SHA-256 before the system sheet opens.'
          }
          value={busy && !sheetOpen ? bytes(state.received) : undefined}
          progress={busy ? (file.size ? state.received / file.size : 0) : undefined}
          icon={busy && !sheetOpen ? 'xmark.circle' : 'arrow.down.circle'}
          iconTone="info"
          chevron={false}
          onPress={sheetOpen ? undefined : () => (busy ? state.cancel() : void state.start(file))}
        />
      )}
      <Refusal>{gone ? null : error}</Refusal>
      {done === null || gone ? null : (
        <Txt face="footnote" tone="muted" style={{ paddingHorizontal: GUTTER }}>
          {`The whole ${bytes(done)} original reached the system save/share sheet. The sheet does not tell Routly whether a copy was saved or shared.`}
        </Txt>
      )}
    </Group>
  );
}
