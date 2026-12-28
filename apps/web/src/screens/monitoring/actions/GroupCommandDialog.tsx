// The check before a template goes to a group, and what became of each unit after it did. The
// check is read again while the question is open, the run carries one id per question so a lost
// answer can be read back, and an output switch asks for the group's name like one unit does.
import type {
  CommandTemplate,
  CommandTemplateCheck,
  CommandTemplateRun,
  UnitCommand,
} from '@routly/contract';
import { useEffect, useRef, useState } from 'react';
import { ApiError, api, say, useLoad } from '@/api';
import { pollWhileVisible } from '@/api/poll';
import { POLL_MS } from '@/api/rhythm';
import { Button } from '@/components/ui/button';
import { Skeletons } from '@/components/ui/feedback';
import { Modal } from '@/components/ui/modal';
import { Problem, Warning } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';
import { OutputDialog } from '@/screens/unit/commands/outputs';
import { commandsPath } from '@/screens/unit/commands/send';
import { GroupCommandCheck } from './GroupCommandCheck';
import { CommandFacts } from './GroupCommandFacts';
import { receiptOf } from './GroupCommandReceipt';
import { GroupCommandStatus } from './GroupCommandStatus';

const changedTemplate = 'this template was changed; read its new revision';
const readable = (text: string) =>
  text === changedTemplate ? m.commands_error_template_changed() : text;

export function GroupCommandDialog({
  group,
  template,
  onClose,
  onStale,
}: {
  group: { id: string; name: string };
  template: CommandTemplate;
  onClose: () => void;
  /** A 409 means the menu's templates or counts may be old; read them again. */
  onStale?: () => void;
}) {
  const [check, setCheck] = useState<CommandTemplateCheck | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [run, setRun] = useState<CommandTemplateRun | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lost, setLost] = useState(false);
  const [questionId] = useState(() => crypto.randomUUID());
  const open = useRef(true);
  const stale = useRef(onStale);
  stale.current = onStale;
  const closeRef = useRef<HTMLButtonElement>(null);
  const hadRun = useRef(false);

  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  useEffect(() => {
    if (!run || hadRun.current) return;
    hadRun.current = true;
    closeRef.current?.focus();
  }, [run]);

  const asking = run === null && !lost;
  useEffect(() => {
    if (!asking) return;
    let live = true;
    let out = false;
    const read = () => {
      if (out) return;
      out = true;
      api
        .post<CommandTemplateCheck>(`/commands/templates/${template.id}/check`, {
          kind: 'group',
          groupId: group.id,
          revision: template.revision,
        })
        .then(
          (answer) => {
            out = false;
            if (!live) return;
            setCheck(answer);
            setCheckError(null);
          },
          (failed: Error) => {
            out = false;
            if (!live) return;
            setCheck(null);
            setCheckError(readable(failed.message));
            if (failed instanceof ApiError && failed.status === 409) stale.current?.();
          },
        );
    };
    read();
    const stop = pollWhileVisible(POLL_MS.live, read);
    return () => {
      live = false;
      stop();
    };
  }, [asking, template.id, template.revision, group.id]);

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
  // A compatible unit the server has not reached yet has neither a state nor a refusal.
  const active =
    run?.targets.some(
      (one) =>
        one.state === 'queued' ||
        one.state === 'sent' ||
        (one.compatible && one.state === null && one.refusal === null),
    ) ?? false;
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

  const send = async () => {
    if (!check || busy || lost) return;
    setBusy(true);
    setError(null);
    const checkedUnits = [...check.receivesNow, ...check.queued, ...check.refused];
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
        expectedRemovals,
      });
      const receipt = receiptOf(answer);
      const text = open.current ? receipt.text : named(receipt.text);
      if (receipt.failed) say(text, { failed: true });
      else say(text);
      if (open.current) setRun(answer);
    } catch (failed) {
      const failure = failed as Error;
      const lostAnswer = !(failure instanceof ApiError) || failure.status >= 500;
      const message = readable(failure.message);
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

  const sends = check ? check.receivesNow.length + check.queued.length : 0;
  const sendLabel = check ? m.commands_button_send_to({ count: sends }) : m.commands_button_send();
  const settled = run
    ? run.targets.every(
        (one) =>
          one.refusal !== null ||
          (one.state !== null && one.state !== 'queued' && one.state !== 'sent'),
      )
    : false;
  const title = run
    ? m.commands_title_group_sent({ command: template.name, group: group.name })
    : m.commands_dialog_group_title({ command: template.name, group: group.name });
  const lostText = m.commands_error_lost();

  if (!run && template.command === 'output.set') {
    const properties = template.properties as { index: number; on: boolean };
    const say = { command: template.name, group: group.name, index: String(properties.index) };
    return (
      <OutputDialog
        name={group.name}
        title={
          properties.on
            ? m.commands_dialog_group_output_on(say)
            : m.commands_dialog_group_output_off(say)
        }
        index={properties.index}
        on={properties.on}
        verb={sendLabel}
        busy={busy}
        ready={Boolean(check) && sends > 0 && !lost}
        error={error}
        onSend={() => void send()}
        onClose={onClose}
      >
        {lost ? <Problem error={lostText} /> : checkError ? <Problem error={checkError} /> : null}
        {check ? (
          <GroupCommandCheck check={check} />
        ) : !lost && !checkError ? (
          <Skeletons n={3} className="h-10" />
        ) : null}
      </OutputDialog>
    );
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      footer={
        run ? (
          <>
            <Button ref={closeRef} variant="ghost" onClick={onClose} data-autofocus>
              {m.common_button_close()}
            </Button>
            {queued.length ? (
              <Button variant="outline" disabled={removing} onClick={() => void removeQueued()}>
                {removing
                  ? m.common_badge_working()
                  : m.commands_button_remove_queued({ count: queued.length })}
              </Button>
            ) : null}
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose} data-autofocus>
              {m.common_button_cancel()}
            </Button>
            <Button
              variant="primary"
              disabled={!check || sends === 0 || busy || lost}
              onClick={() => void send()}
            >
              {busy ? m.common_badge_working() : sendLabel}
            </Button>
          </>
        )
      }
    >
      <div className="grid gap-3 text-body">
        {run ? (
          <>
            <CommandFacts template={template} />
            {lost && !settled ? <Warning>{lostText}</Warning> : null}
            <Problem error={error ?? (freshError ? readable(freshError) : null)} />
            <GroupCommandStatus run={run} />
          </>
        ) : (
          <>
            <CommandFacts template={template} />
            {lost ? (
              <Problem error={lostText} />
            ) : checkError ? (
              <Problem error={checkError} />
            ) : !check ? (
              <Skeletons n={3} className="h-10" />
            ) : (
              <GroupCommandCheck check={check} />
            )}
            <Problem error={error} />
          </>
        )}
      </div>
    </Modal>
  );
}
