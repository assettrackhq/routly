// One unit's command history, read-only for every signed-in role and usable while it is offline.
import { FlatList, RefreshControl, View } from 'react-native';
import { ApiError } from '@/api/client';
import { readFailure } from '@/api/failure';
import { useLoad } from '@/api/hooks';
import { useSession } from '@/api/session';
import { LIMITS } from '@/config/limits';
import { usePaged, usePaging } from '@/lib/pages';
import { RecordMissing } from '@/navigation/RecordMissing';
import { to } from '@/navigation/routes';
import { SPACE } from '@/theme';
import { Busy, Button, Empty, Inset, Page, Refusal, Txt } from '@/ui';
import { CommandCard } from './CommandCard';

const NOTE =
  "Commands sent to this unit and what came back. This is history, not the device's current condition.";

export function CommandHistory({ id }: { id: string }) {
  const { readerTimezone } = useSession();
  const zone = readerTimezone ?? undefined;
  const paging = usePaging(id);
  const load = useLoad('/v1/vehicles/{vehicleId}/commands', {
    params: { vehicleId: id },
    query: { page: String(paging.page), pageSize: String(LIMITS.pageSize) },
    resetOnKeyChange: true,
    dropOnRefusal: true,
  });
  const { rows, more, pulling, pull, next } = usePaged(
    paging,
    load,
    (answer) => answer.commands,
    (command) => command.id,
  );

  if (load.error && rows.length === 0) {
    if (load.cause instanceof ApiError && load.cause.status === 404) {
      return (
        <RecordMissing fallback={to('unit', { id })}>
          <Txt>This unit is no longer on the install. Its command history cannot be shown.</Txt>
        </RecordMissing>
      );
    }
    if (load.cause instanceof ApiError && load.cause.status === 0) {
      return (
        <Page>
          <Empty icon="wifi.slash">
            The install could not be reached. Command history is unavailable until the connection
            returns.
          </Empty>
          <Inset>
            <Txt face="footnote" tone="muted">
              {NOTE}
            </Txt>
            <Button label="Try again" kind="plain" onPress={load.reload} />
          </Inset>
        </Page>
      );
    }
    return (
      <Page>
        <Refusal inset>{readFailure(load.error, load.cause)}</Refusal>
        <Inset>
          <Txt face="footnote" tone="muted">
            {NOTE}
          </Txt>
          <Button label="Try again" kind="plain" onPress={load.reload} />
        </Inset>
      </Page>
    );
  }

  if (load.loading && rows.length === 0) {
    return <Busy label="Reading command history…" />;
  }

  const failedPage =
    load.error && rows.length > 0 ? (
      <Inset gap={SPACE.sm}>
        <Refusal inset>
          {`The next page could not be read. ${readFailure(load.error, load.cause)}`}
        </Refusal>
        <Button label="Try again" kind="plain" onPress={load.reload} />
      </Inset>
    ) : null;

  return (
    <View style={{ flex: 1 }}>
      <FlatList
        data={rows}
        keyExtractor={(command) => command.id}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={pull} />}
        contentInsetAdjustmentBehavior="automatic"
        ListHeaderComponent={
          <View style={{ paddingVertical: SPACE.md }}>
            <Inset gap={SPACE.xs}>
              <Txt face="title2" heading>
                Command history
              </Txt>
              <Txt face="footnote" tone="muted">
                {NOTE}
              </Txt>
            </Inset>
          </View>
        }
        ListEmptyComponent={
          <Empty icon="list.bullet">No commands have been sent to this unit yet.</Empty>
        }
        ListFooterComponent={
          failedPage ??
          (more ? <Busy label="Reading more commands…" /> : <View style={{ height: SPACE.xxl }} />)
        }
        onEndReachedThreshold={0.5}
        onEndReached={next}
        renderItem={({ item }) => <CommandCard command={item} zone={zone} />}
      />
    </View>
  );
}
