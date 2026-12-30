// The driver filter picker for tachograph files: server search and paging over the contract's
// driver list, so a driver past the first page can still narrow the file list.
import { useEffect, useState } from 'react';
import { Modal, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiError } from '@/api/client';
import { usePoll } from '@/api/hooks';
import type { Driver } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { useDebounced } from '@/lib/debounced';
import { usePaged, usePaging } from '@/lib/pages';
import { GUTTER, SPACE, useTheme } from '@/theme';
import { Busy, Button, Empty, Group, ListRow, Refusal, Search } from '@/ui';

export interface PickedDriver {
  id: string;
  name: string;
}

export function DriverPicker({
  visible,
  chosenId,
  onClose,
  onChoose,
  allowNone = true,
}: {
  visible: boolean;
  chosenId: string | null;
  onClose: () => void;
  onChoose: (driver: PickedDriver | null) => void;
  /** A filter needs "Any driver"; assigning a file needs one chosen driver. */
  allowNone?: boolean;
}) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const [needle, setNeedle] = useState('');
  const q = useDebounced(needle, LIMITS.searchPauseMs).trim() || undefined;
  const paging = usePaging(q ?? '');
  const load = usePoll('/v1/drivers', {
    query: {
      ...(q ? { q } : {}),
      page: String(paging.page),
      pageSize: String(LIMITS.pageSize),
    },
    skip: !visible,
    resetOnKeyChange: true,
    dropOnRefusal: true,
  });
  const { rows, more, pulling, next } = usePaged(
    paging,
    load,
    (answer) => answer.drivers.map((row) => row.driver),
    (driver) => driver.id,
  );

  useEffect(() => {
    if (chosenId !== null && load.cause instanceof ApiError && load.cause.status === 403) {
      onChoose(null);
    }
  }, [chosenId, load.cause, onChoose]);

  const pick = (driver: PickedDriver | null) => {
    onChoose(driver);
    onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>
        <ScrollView
          style={{
            backgroundColor: c.background,
            borderTopLeftRadius: 24,
            borderTopRightRadius: 24,
            maxHeight: '90%',
          }}
          contentContainerStyle={{
            padding: GUTTER,
            paddingBottom: SPACE.xxl + insets.bottom,
            gap: SPACE.md,
          }}
          keyboardShouldPersistTaps="handled"
        >
          <Search value={needle} onChangeText={setNeedle} placeholder="Search drivers" />
          {load.error ? <Refusal>{load.error}</Refusal> : null}
          <Group
            title="Driver"
            note="Search by name or employee number. Every driver on the install can be reached."
          >
            {allowNone ? (
              <ListRow
                title="Any driver"
                selected={chosenId === null}
                onPress={() => pick(null)}
                chevron={false}
              />
            ) : null}
            {rows.map((driver: Driver) => (
              <ListRow
                key={driver.id}
                title={driver.name}
                subtitle={driver.employeeNumber ?? undefined}
                selected={chosenId === driver.id}
                onPress={() => pick({ id: driver.id, name: driver.name })}
                chevron={false}
              />
            ))}
            {load.loading ? <Busy label="Asking the install for its drivers…" /> : null}
            {!load.loading && !load.error && rows.length === 0 ? (
              <Empty icon="magnifyingglass">
                {q ? 'No driver matches this search.' : 'No drivers on this install yet.'}
              </Empty>
            ) : null}
            {more ? (
              <Button label="Load more drivers" kind="tinted" busy={pulling} onPress={next} />
            ) : null}
          </Group>
          <Button label="Cancel" kind="plain" onPress={onClose} />
        </ScrollView>
      </View>
    </Modal>
  );
}
