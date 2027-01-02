import type { MediaRow } from '@/api/schema';
import { bytes } from '@/lib/format';
import { Group, Inset, ListRow, Refusal, Txt } from '@/ui';
import { packageFailure, preparePackage } from './package';
import { useDownload } from './save';

const prepareSelectedPackage: Parameters<typeof useDownload>[0] = (
  base,
  file,
  signal,
  progress,
  handoff,
) => preparePackage(base, file.id, signal, progress, handoff);

/** Saves the story behind the viewer's current selection, without changing that selection. */
export function PackageSave({ file }: { file: MediaRow }) {
  const state = useDownload(prepareSelectedPackage, packageFailure);
  return (
    <Group
      title="Evidence package"
      note="The install packages the whole story and its indexes as one ZIP archive."
    >
      <ListRow
        title={
          state.sheetOpen
            ? 'Save or share package in the system sheet'
            : state.busy
              ? 'Cancel package download'
              : 'Save evidence package'
        }
        subtitle={
          state.sheetOpen
            ? 'Choose a destination in the system sheet. Dismissing it does not confirm a save.'
            : state.busy
              ? 'The whole archive must arrive before it can be handed off.'
              : undefined
        }
        value={state.busy && !state.sheetOpen ? bytes(state.received) : undefined}
        progress={state.busy ? (state.total ? state.received / state.total : 0) : undefined}
        icon={state.busy && !state.sheetOpen ? 'xmark.circle' : 'shippingbox'}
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
            {`The whole ${bytes(state.done)} archive reached the system save/share sheet. The sheet does not tell Routly whether a copy was saved or shared.`}
          </Txt>
        </Inset>
      )}
    </Group>
  );
}
