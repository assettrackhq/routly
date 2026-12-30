// The run one group command becomes: a single submission per open question, closed as soon as the
// server accepts it with a toast; a failed or lost answer stays in the window to try again.
import type {
  CommandTemplateCheck,
  CommandTemplateRun,
  GroupCommandTemplate,
} from '@routly/contract';
import { useEffect, useRef, useState } from 'react';
import { ApiError, api, say } from '@/api';
import { pollWhileVisible } from '@/api/poll';
import { POLL_MS } from '@/api/rhythm';
import { m } from '@/paraglide/messages.js';
import { receiptOf } from './GroupCommandReceipt';
import { commandTitle, readable } from './GroupCommandText';

export function useGroupCommandRun({
  group,
  template,
  onStale,
  onClose,
}: {
  group: { id: string; name: string };
  template: Omit<GroupCommandTemplate, 'canTake'>;
  /** A 409 means the menu's templates or counts may be old; read them again. */
  onStale?: () => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lost, setLost] = useState<CommandTemplateCheck | null>(null);
  const [questionId] = useState(() => crypto.randomUUID());
  const open = useRef(true);
  // The state guard reaches the button one render late; this one holds a second click back.
  const sending = useRef(false);
  const accepted = useRef(false);
  const stale = useRef(onStale);
  stale.current = onStale;
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  const named = (text: string) => `${commandTitle(template)}, ${group.name}: ${text}`;

  // The check may change while the answer is missing. Compare a recovered run with
  // the check that was submitted, and ignore late reads once a retry takes over.
  useEffect(() => {
    if (!lost) return;
    let live = true;
    let reading = false;
    const read = async () => {
      if (reading || sending.current || accepted.current) return;
      reading = true;
      try {
        const run = await api.get<CommandTemplateRun>(`/commands/templates/results/${questionId}`);
        if (!live || sending.current || accepted.current || !run) return;
        accepted.current = true;
        const receipt = receiptOf(run, lost);
        if (receipt.failed) say(receipt.text, { failed: true });
        else say(receipt.text);
        setLost(null);
        close.current();
      } catch {
        // A missing run can still be in flight. Send retries with the same id.
      } finally {
        reading = false;
      }
    };
    void read();
    const stop = pollWhileVisible(POLL_MS.live, read);
    return () => {
      live = false;
      stop();
    };
  }, [lost, questionId]);

  // After a lost answer this sends again under the same question id: the server answers a stored run
  // as it is, and one that was never stored is sent now, by the check on screen.
  const send = async (check: CommandTemplateCheck | null, excludedUnitIds: string[]) => {
    if (!check || busy || sending.current || accepted.current) return;
    sending.current = true;
    setBusy(true);
    setLost(null);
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
        ...(template.selection ? { selection: template.selection } : {}),
        id: questionId,
        checkedUnitIds,
        checkedReceiverIds: receivers.map((one) => one.unitId),
        expectedRemovals,
        // Left off when empty, so a send with nobody left out still reads the same to an older server.
        ...(excludedUnitIds.length ? { excludedUnitIds } : {}),
      });
      accepted.current = true;
      const receipt = receiptOf(answer, check);
      const text = open.current ? receipt.text : named(receipt.text);
      if (receipt.failed) say(text, { failed: true });
      else say(text);
      if (open.current) close.current();
    } catch (failed) {
      const failure = failed as Error;
      const lostAnswer = !(failure instanceof ApiError) || failure.status >= 500;
      const message = readable(
        failure.message,
        failure instanceof ApiError ? failure.code : undefined,
      );
      if (!lostAnswer) {
        if (open.current) {
          setError(message);
        } else say(named(message), { failed: true });
        if (failure instanceof ApiError && failure.status === 409) stale.current?.();
      } else if (open.current) {
        setLost(check);
        setError(null);
      } else {
        say(named(m.commands_error_lost()), { failed: true });
      }
    } finally {
      sending.current = false;
      if (open.current) setBusy(false);
    }
  };

  return { busy, error, lost: lost !== null, send };
}
