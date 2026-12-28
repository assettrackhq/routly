// One unit's raw messages: the day strip with what each day holds, the selected day's messages
// newest first with every field as sent, exact-time handoff to the replay, and CSV/JSON export of
// the unthinned series. The list is a FlatList so a large day scrolls without mounting every row.
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, View } from 'react-native';
import { ApiError } from '@/api/client';
import { readFailure } from '@/api/failure';
import { useLoad } from '@/api/hooks';
import type { Message, SensorSeries } from '@/api/schema';
import { useSession } from '@/api/session';
import { LIMITS } from '@/config/limits';
import { dayStamp, time } from '@/lib/format';
import { dayParam } from '@/navigation/params';
import { goTrackAt } from '@/navigation/routes';
import { DayStrip } from '@/telemetry/DayStrip';
import { exportFailure, shareTelemetrySeries, telemetrySeries } from '@/telemetry/export';
import { MessageRow } from '@/telemetry/MessageRow';
import {
  daySpan,
  type ExportFormat,
  narrowerWindows,
  stripQuery,
  type Window,
} from '@/telemetry/model';
import { GUTTER, SPACE } from '@/theme';
import { Busy, Button, Empty, Inset, Refusal, Row, RowDivider, Txt } from '@/ui';

interface PendingExport {
  series: SensorSeries;
  format: ExportFormat;
  window: Window;
}

export default function MessagesScreen() {
  const { id, day: linkedDay } = useLocalSearchParams<{ id: string; day?: string }>();
  const { base, lost, readerTimezone } = useSession();
  const zone = readerTimezone ?? undefined;
  const today = dayStamp(0, zone);
  const initialDay = dayParam(linkedDay, [], today);
  const [day, setDay] = useState(initialDay);
  const [range, setRange] = useState<Window>(() => daySpan(initialDay, zone));
  const [exporting, setExporting] = useState<ExportFormat | null>(null);
  const [pending, setPending] = useState<PendingExport | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const control = useRef<AbortController | null>(null);
  const lastZone = useRef(zone);

  const cancelExport = useCallback(() => {
    control.current?.abort();
    control.current = null;
    setExporting(null);
  }, []);

  // A blurred route stays mounted under the next screen: focus cleanup retires the export episode
  // so a late read cannot update or open a share sheet over the screen now being looked at.
  useFocusEffect(
    useCallback(() => {
      setExporting(null);
      return () => {
        cancelExport();
        setPending(null);
        setExportError(null);
      };
    }, [cancelExport]),
  );

  useEffect(() => {
    const zoneChanged = lastZone.current !== zone;
    if (zoneChanged) lastZone.current = zone;
    const dayChanged = linkedDay !== undefined && linkedDay !== day;
    if (!zoneChanged && !dayChanged) return;
    const next = dayChanged ? dayParam(linkedDay, [], today) : day;
    cancelExport();
    if (dayChanged) setDay(next);
    setRange(daySpan(next, zone));
    setPending(null);
    setExportError(null);
  }, [linkedDay, day, today, zone, cancelExport]);

  const strip = useMemo(() => stripQuery(today, zone, LIMITS.telemetryDays), [today, zone]);
  const days = useLoad('/v1/vehicles/{id}/days', {
    params: { id },
    query: strip,
    resetOnKeyChange: true,
  });
  const messages = useLoad('/v1/vehicles/{id}/messages', {
    params: { id },
    query: { from: range.from, to: range.to },
    resetOnKeyChange: true,
  });

  const chooseDay = (next: string) => {
    cancelExport();
    setDay(next);
    setRange(daySpan(next, zone));
    setPending(null);
    setExportError(null);
    if (next !== linkedDay) router.setParams({ day: next });
  };

  const chooseRange = (next: Window) => {
    cancelExport();
    setRange(next);
    setPending(null);
    setExportError(null);
  };

  const share = async (series: SensorSeries, format: ExportFormat, window: Window) => {
    const mine = new AbortController();
    control.current?.abort();
    control.current = mine;
    setExporting(format);
    setExportError(null);
    try {
      await shareTelemetrySeries(id, window, series, format, mine.signal);
      if (!mine.signal.aborted) setPending(null);
    } catch (reason) {
      if (!mine.signal.aborted) {
        if (reason instanceof ApiError && reason.status === 401) lost();
        setExportError(exportFailure(reason));
      }
    } finally {
      if (control.current === mine) {
        control.current = null;
        setExporting(null);
      }
    }
  };

  const beginExport = async (format: ExportFormat) => {
    if (!base || exporting) return;
    const mine = new AbortController();
    control.current?.abort();
    control.current = mine;
    setExporting(format);
    setExportError(null);
    setPending(null);
    const window = range;
    try {
      const series = await telemetrySeries(base, id, window, mine.signal);
      if (mine.signal.aborted) return;
      if (series.truncated === true) {
        setPending({ series, format, window });
        return;
      }
      await shareTelemetrySeries(id, window, series, format, mine.signal);
    } catch (reason) {
      if (!mine.signal.aborted) {
        if (reason instanceof ApiError && reason.status === 401) lost();
        setExportError(exportFailure(reason));
      }
    } finally {
      if (control.current === mine) {
        control.current = null;
        setExporting(null);
      }
    }
  };

  const list = messages.pending ? [] : (messages.data?.messages ?? []);
  const openMessage = useCallback(
    (message: Message) => {
      router.push(goTrackAt(id, day, message.timestamp));
    },
    [id, day],
  );
  const parts = narrowerWindows(range);

  const header = (
    <View style={{ gap: SPACE.md }}>
      <Stack.Screen options={{ title: 'Messages' }} />
      <Inset gap={SPACE.xs}>
        <Txt face="title2" heading>
          Raw messages
        </Txt>
        <Txt face="footnote" tone="muted">
          Every field as the device sent it, newest first. Choose a message to open the replay at
          its exact time.
        </Txt>
      </Inset>
      {days.error ? (
        <Inset>
          <Refusal inset>{readFailure(days.error, days.cause)}</Refusal>
        </Inset>
      ) : null}
      <DayStrip days={days.data?.days ?? []} chosen={day} zone={zone} onChoose={chooseDay} />
      {messages.data?.more ? (
        <Inset gap={SPACE.sm}>
          <Refusal inset>
            This period holds more messages than one page. Choose a narrower period to see all of
            them.
          </Refusal>
          <Row gap={SPACE.sm} style={{ flexWrap: 'wrap' }}>
            {parts.map((part, index) => (
              <Button
                key={`${part.from}-${part.to}`}
                label={`${index === 0 ? 'First' : 'Second'} half ${time(part.from, zone)}–${time(part.to, zone)}`}
                kind="tinted"
                onPress={() => chooseRange(part)}
              />
            ))}
          </Row>
        </Inset>
      ) : null}
      <Inset gap={SPACE.sm}>
        <Txt face="section" tone="muted" heading>
          Export
        </Txt>
        <Txt face="footnote" tone="muted">
          {`Every message from ${time(range.from, zone)} to ${time(range.to, zone)}, with time, position, values, parameters and alarms.`}
        </Txt>
        <Row gap={SPACE.sm}>
          <Button
            label="Export CSV"
            kind="tinted"
            busy={exporting === 'csv'}
            disabled={!base || exporting !== null}
            onPress={() => void beginExport('csv')}
          />
          <Button
            label="Export JSON"
            kind="tinted"
            busy={exporting === 'json'}
            disabled={!base || exporting !== null}
            onPress={() => void beginExport('json')}
          />
        </Row>
        {exportError ? <Refusal inset>{exportError}</Refusal> : null}
        {pending ? (
          <View style={{ gap: SPACE.sm }}>
            <Refusal inset>
              {`This period holds more messages than the export cap. The ${pending.format.toUpperCase()} file is incomplete before sharing, and its name says so.`}
            </Refusal>
            <Row gap={SPACE.sm}>
              <Button
                label={`Share incomplete ${pending.format.toUpperCase()}`}
                busy={exporting === pending.format}
                disabled={exporting !== null}
                onPress={() => void share(pending.series, pending.format, pending.window)}
              />
              <Button
                label="Cancel export"
                kind="plain"
                onPress={() => {
                  cancelExport();
                  setPending(null);
                }}
              />
            </Row>
          </View>
        ) : null}
      </Inset>
      {messages.error && messages.data ? (
        <Inset>
          <Refusal inset>{readFailure(messages.error, messages.cause)}</Refusal>
          <Button label="Try again" kind="plain" onPress={messages.reload} />
        </Inset>
      ) : null}
    </View>
  );

  const empty = messages.pending ? (
    <Busy label="Asking the install for messages…" />
  ) : !messages.data ? (
    <Inset>
      <Refusal inset>{readFailure(messages.error, messages.cause)}</Refusal>
      <Button label="Try again" kind="plain" onPress={messages.reload} />
    </Inset>
  ) : (
    <Empty icon="list.bullet">No messages on this day.</Empty>
  );

  return (
    <View style={{ flex: 1 }}>
      <FlatList
        data={list}
        keyExtractor={(message, index) => `${message.timestamp}-${index}`}
        renderItem={({ item }) => <MessageRow message={item} zone={zone} onOpen={openMessage} />}
        ItemSeparatorComponent={RowDivider}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        contentContainerStyle={{ paddingVertical: GUTTER, paddingBottom: GUTTER }}
        contentInsetAdjustmentBehavior="automatic"
      />
    </View>
  );
}
