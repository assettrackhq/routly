// Pulled lists real requests: filters use the server's groups/units, not local playback guesses.
import { useRef, useState } from 'react';
import { useAccess } from '@/api/access';
import { ApiError, call } from '@/api/client';
import { usePoll } from '@/api/hooks';
import type { SdRequest } from '@/api/schema';
import { useSession } from '@/api/session';
import { LIMITS } from '@/config/limits';
import { PULL_STATUS } from '@/domain/meta';
import { pullProgress, pullStateDetail } from '@/domain/pullRequest';
import { go } from '@/flows/go';
import { feel } from '@/lib/feel';
import { dateTime, time } from '@/lib/format';
import { usePaged, usePaging } from '@/lib/pages';
import { PullFilterFields } from '@/media/PullFilterFields';
import {
  firstPullMedia,
  type PullRequestFilters,
  pullFilterKey,
  pullRequestQuery,
} from '@/media/pulls';
import { to } from '@/navigation/routes';
import { ask, Busy, Button, Empty, Group, Inset, ListRow, Refusal } from '@/ui';

export function Pulled() {
  const { base, phase, lost, readerTimezone } = useSession();
  const { can } = useAccess();
  const [filters, setFilters] = useState<PullRequestFilters>({});
  const paging = usePaging(pullFilterKey(filters));
  const load = usePoll('/v1/sd/requests', {
    query: pullRequestQuery(filters, paging.page, LIMITS.pageSize),
  });
  const units = usePoll('/v1/vehicles');
  const groups = usePoll('/v1/unit-groups');
  const {
    rows: requests,
    more,
    reload,
    next,
  } = usePaged(
    paging,
    load,
    (answer) => answer.requests,
    (request) => request.id,
  );
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = useState<string | null>(null);
  const acting = useRef(false);
  const mayAct = can('sd.request');

  // A 409 names no state, so read the queue until the row is found: the page on screen first,
  // then every remaining page under the same filter, then the unfiltered queue for a row the
  // filter no longer holds. Newer pulls move an older pull later in the queue, so reading only
  // the page on screen can miss a row the list is still showing from an earlier page.
  const reread = async (id: string): Promise<SdRequest | null> => {
    const scopes: PullRequestFilters[] =
      pullFilterKey(filters) === pullFilterKey({}) ? [filters] : [filters, {}];
    try {
      for (const scope of scopes) {
        const seen = new Set<number>();
        let at = scope === filters ? paging.page : 1;
        let pages = Number.POSITIVE_INFINITY;
        while (at <= pages && !seen.has(at)) {
          seen.add(at);
          const answer = await call(base, 'get', '/v1/sd/requests', {
            query: pullRequestQuery(scope, at, LIMITS.pageSize),
          });
          const found = answer.requests.find((request) => request.id === id);
          if (found) return found;
          pages = Math.max(1, Math.ceil(answer.total / Math.max(1, answer.pageSize)));
          at = 1;
          while (at <= pages && seen.has(at)) at += 1;
        }
      }
      return null;
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) lost();
      return null;
    }
  };

  // One queue action at a time. The install decides the outcome: a 409 re-reads the row so the
  // phone names the state the server actually has rather than guessing.
  const act = async (
    request: SdRequest,
    signIn: string,
    send: (base: string) => Promise<unknown>,
    conflict: (fresh: SdRequest | null, reason: ApiError) => string,
    accepted?: () => void,
  ) => {
    if (acting.current) return;
    if (phase !== 'in' || !base) {
      setNotice(`Sign in to ${signIn}.`);
      feel.refused();
      return;
    }
    const signed = base;
    acting.current = true;
    setNotice(null);
    try {
      await send(signed);
      accepted?.();
      feel.done();
      reload();
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) return lost();
      feel.refused();
      if (reason instanceof ApiError && reason.status === 409) {
        setNotice(conflict(await reread(request.id), reason));
        reload();
      } else {
        setNotice(reason instanceof Error ? reason.message : String(reason));
      }
    } finally {
      acting.current = false;
    }
  };

  const retryPull = (request: SdRequest) =>
    act(
      request,
      'retry a pull',
      (base) => call(base, 'post', '/v1/sd/requests/{id}/retry', { params: { id: request.id } }),
      (fresh, reason) =>
        fresh
          ? `This pull is already ${PULL_STATUS[fresh.status].label.toLowerCase()}. ${pullStateDetail(fresh)}`
          : reason.message,
    );

  const cancelPull = (request: SdRequest) =>
    act(
      request,
      'cancel a pull',
      (base) => call(base, 'delete', '/v1/sd/requests/{id}', { params: { id: request.id } }),
      (fresh) =>
        `The camera is already sending this pull, so it cannot be cancelled.${
          fresh ? ` ${pullStateDetail(fresh)}` : ''
        }`,
      () => setRemoved((held) => new Set(held).add(request.id)),
    );

  const choose = (request: SdRequest) => {
    const first = firstPullMedia(request);
    const picks = [
      ...(first
        ? [{ label: 'Watch', run: go({ pathname: '/media/[id]', params: { id: first } }) }]
        : []),
      ...(mayAct && request.status === 'failed'
        ? [{ label: 'Try again', run: () => void retryPull(request) }]
        : []),
      ...(mayAct
        ? [
            {
              label: request.status === 'done' ? 'Remove from the list' : 'Cancel the pull',
              destructive: true,
              run: () => void cancelPull(request),
            },
          ]
        : []),
    ];
    ask(
      request.vehicleName,
      picks,
      (at) => (at === null ? undefined : picks[at]?.run()),
      pullStateDetail(request),
    );
  };

  if (load.loading) return <Busy />;
  const refusal = load.error ?? notice;
  const shown = requests.filter((request) => !removed.has(request.id));
  return (
    <>
      {mayAct ? (
        <Group>
          <ListRow
            title="Request a pull"
            subtitle="Choose a unit, channels, a period, mode and quality."
            icon="sdcard.fill"
            iconTone="info"
            onPress={go(to('pull'))}
          />
        </Group>
      ) : null}
      <PullFilterFields
        filters={filters}
        change={setFilters}
        units={units.data}
        groups={groups.data}
      />
      <Refusal inset>{refusal}</Refusal>
      <Refusal inset>{units.error}</Refusal>
      <Refusal inset>{groups.error}</Refusal>
      <Group note="A camera that is offline is asked again as soon as it dials in. Status comes from the install; this phone does not keep a pull going in the background.">
        {refusal || shown.length > 0 ? null : (
          <Empty icon="sdcard">No pulls match these filters.</Empty>
        )}
        {shown.map((request) => {
          const state = PULL_STATUS[request.status];
          const progress = pullProgress(request.progress);
          return (
            <ListRow
              key={request.id}
              title={request.vehicleName}
              subtitle={`${dateTime(request.from, readerTimezone ?? undefined)}–${time(request.to, readerTimezone ?? undefined)} · ch ${request.channels.join(', ')} · ${pullStateDetail(request)}`}
              subtitleTone={request.status === 'failed' ? 'danger' : undefined}
              lines={2}
              icon={state.icon}
              iconTone={state.tone}
              value={request.status === 'running' ? `${Math.round(progress * 100)}%` : state.label}
              progress={request.status === 'running' ? progress : undefined}
              onPress={() => choose(request)}
            />
          );
        })}
        {more ? (
          <Inset>
            <Button label="Load more" kind="plain" onPress={next} />
          </Inset>
        ) : null}
      </Group>
    </>
  );
}
