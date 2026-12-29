// The run one group command became: a single submission per open question, read back by the
// question id after a lost answer, followed until every unit settles, its queued commands
// removable while it polls.
import type {
  CommandTemplate,
  CommandTemplateCheck,
  CommandTemplateRun,
  UnitCommand,
} from '@routly/contract';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { ApiError, api, say, useLoad } from '@/api';
import { pollWhileVisible } from '@/api/poll';
import { POLL_MS } from '@/api/rhythm';
import { m } from '@/paraglide/messages.js';
import { commandsPath } from '@/screens/unit/commands/send';
import { receiptOf } from './GroupCommandReceipt';
import { readable } from './GroupCommandText';

/** A compatible unit the server has not reached yet has neither a state nor a refusal. */
const stillGoing = (run: CommandTemplateRun | null) =>
  run?.targets.some(
    (one) =>
      one.state === 'queued' ||
      one.state === 'sent' ||
      (one.compatible && one.state === null && one.refusal === null),
  ) ?? false;

/** Every unit has a refusal or a state past sending, so nothing more will arrive. */
const settledOf = (run: CommandTemplateRun | null) =>
  run
    ? run.targets.every(
        (one) =>
          one.refusal !== null ||
          (one.state !== null && one.state !== 'queued' && one.state !== 'sent'),
      )
    : false;

export function useGroupCommandRun({
  group,
  template,
  onStale,
  closeRef,
}: {
  group: { id: string; name: string };
  template: CommandTemplate;
  /** A 409 means the menu's templates or counts may be old; read them again. */
  onStale?: () => void;
  /** The close button, which takes the focus back after queued commands are removed. */
  closeRef: RefObject<HTMLButtonElement | null>;
}) {
  const [run, setRun] = useState<CommandTemplateRun | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lost, setLost] = useState(false);
  const [questionId] = useState(() => crypto.randomUUID());
  const open = useRef(true);
  // The state guard reaches the button one render late; this one holds a second click back.
  const sending = useRef(false);
  const stale = useRef(onStale);
  stale.current = onStale;

  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  // After a lost answer the run may not be readable yet; keep asking by the question id until it is.
  useEffect(() => {
    if (!lost || run) return;
    let live = true;
    let out = false;
    const read = () => {
      if (out) return;
      out = true;
      api.get<CommandTemplateRun>(`/commands/templates/results/${questionId}`).then(
        (found) => {
          out = false;
          if (live) setRun(found);
        },
        () => {
          out = false;
        },
      );
    };
    read();
    const stop = pollWhileVisible(POLL_MS.live, read);
    return () => {
      live = false;
      stop();
    };
  }, [lost, run, questionId]);

  const runId = run?.id ?? null;
  const active = stillGoing(run);
  const {
    data: fresh,
    error: freshError,
    reload: reloadRun,
  } = useLoad<CommandTemplateRun>(
    runId ? `/commands/templates/results/${runId}` : null,
    active ? POLL_MS.live : undefined,
  );
  useEffect(() => {
    if (fresh && fresh.id === runId) setRun(fresh);
  }, [fresh, runId]);

  const named = (text: string) => `${template.name}, ${group.name}: ${text}`;

  // After a lost answer this sends again under the same question id: the server answers a stored run
  // as it is, and one that was never stored is sent now, by the check on screen.
  const send = async (check: CommandTemplateCheck | null, excludedUnitIds: string[]) => {
    if (!check || busy || sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    const receivers = [...check.receivesNow, ...check.queued];
    const checkedUnits = [...receivers, ...check.refused];
    const checkedUnitIds = checkedUnits.map((one) => one.unitId);
    // The check lists a sent switch under replaced too, while the queue only compares waiting ones.
    const expectedRemovals = Object.fromEntries(
      checkedUnits.map((one) => [
        one.unitId,
        [...one.removed, ...one.replaced]
          .filter((command) => command.state === 'queued')
          .map((command) => command.id),
      ]),
    );
    try {
      const answer = await api.post<CommandTemplateRun>(`/commands/templates/${template.id}/run`, {
        kind: 'group',
        groupId: group.id,
        revision: template.revision,
        id: questionId,
        checkedUnitIds,
        checkedReceiverIds: receivers.map((one) => one.unitId),
        expectedRemovals,
        // Left off when empty, so a send with nobody left out still reads the same to an older server.
        ...(excludedUnitIds.length ? { excludedUnitIds } : {}),
      });
      const receipt = receiptOf(answer);
      const text = open.current ? receipt.text : named(receipt.text);
      if (receipt.failed) say(text, { failed: true });
      else say(text);
      if (open.current) {
        setRun(answer);
        setLost(false);
      }
    } catch (failed) {
      const failure = failed as Error;
      const lostAnswer = !(failure instanceof ApiError) || failure.status >= 500;
      const message = readable(
        failure.message,
        failure instanceof ApiError ? failure.code : undefined,
      );
      if (!lostAnswer) {
        if (open.current) setError(message);
        else say(named(message), { failed: true });
        if (failure instanceof ApiError && failure.status === 409) stale.current?.();
      } else if (open.current) {
        setLost(true);
        setError(null);
      } else {
        say(named(m.commands_error_lost()), { failed: true });
      }
    } finally {
      sending.current = false;
      if (open.current) setBusy(false);
    }
  };

  const queued = run
    ? run.targets.filter((one) => one.state === 'queued' && one.commandId !== null)
    : [];
  const removeQueued = async () => {
    if (!queued.length) return;
    setRemoving(true);
    setError(null);
    const done = await Promise.allSettled(
      queued.map((one) =>
        api.post<UnitCommand>(`${commandsPath(one.unitId)}/${one.commandId}/cancel`),
      ),
    );
    const cancelled = new Map<string, UnitCommand>();
    let failure: string | null = null;
    done.forEach((result, index) => {
      const one = queued[index]!;
      if (result.status === 'fulfilled') cancelled.set(one.commandId!, result.value);
      else if (!failure) failure = (result.reason as Error).message;
    });
    if (open.current) {
      if (cancelled.size) {
        setRun((current) =>
          current
            ? {
                ...current,
                targets: current.targets.map((one) => {
                  const after = one.commandId ? cancelled.get(one.commandId) : undefined;
                  return after ? { ...one, state: after.state, error: after.error } : one;
                }),
              }
            : current,
        );
        reloadRun();
      }
      if (failure) setError(failure);
      setRemoving(false);
      closeRef.current?.focus();
    }
  };

  return {
    run,
    freshError,
    busy,
    removing,
    error,
    lost,
    queued,
    settled: settledOf(run),
    send,
    removeQueued,
  };
}
