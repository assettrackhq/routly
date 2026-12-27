import type {
  CommandTemplate,
  CommandTemplateGroupPreview,
  CommandTemplateRun,
  UnitCommand,
} from '@routly/contract';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiError, api } from '@/api';
import { Button } from '@/components/ui/button';
import { EmptyState, Skeletons } from '@/components/ui/feedback';
import { Check } from '@/components/ui/field';
import { Confirm, Modal } from '@/components/ui/modal';
import { Problem, Warning } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';
import { RunResults } from '@/screens/settings/CommandTemplates/results';
import { GroupConfirmation } from './GroupConfirmation';
import { previewSavedGroup, runSavedGroup } from './groupRun';

export type CommandTarget = CommandTemplateGroupPreview['units'][number];
type Stage = 'targets' | 'confirm' | 'results';

export function GroupSaved({
  template,
  groupId,
  onClose,
}: {
  template: CommandTemplate;
  groupId: string;
  onClose: () => void;
}) {
  const [stage, setStage] = useState<Stage>('targets');
  const [preview, setPreview] = useState<CommandTemplateGroupPreview | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [run, setRun] = useState<CommandTemplateRun | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [releasing, setReleasing] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a retry revision deliberately repeats the read.
  useEffect(() => {
    let live = true;
    setPreview(null);
    setError(null);
    previewSavedGroup(template.id, groupId)
      .then((next) => {
        if (!live) return;
        setPreview(next);
        setSelected(next.units.filter((one) => one.compatible).map((one) => one.unitId));
      })
      .catch((failed: Error) => {
        if (live) setError(failed.message);
      });
    return () => {
      live = false;
    };
  }, [template.id, groupId, revision]);

  const targets = useMemo(
    () => preview?.units.filter((one) => selected.includes(one.unitId)) ?? [],
    [preview, selected],
  );
  const retry = () => setRevision((current) => current + 1);
  const submit = useCallback(
    async (expectedRemovals: Record<string, string[]>) => {
      if (!preview || targets.length === 0) return;
      setBusy(true);
      setError(null);
      try {
        const submitted = await runSavedGroup(
          template.id,
          preview,
          expectedRemovals,
          targets.map((one) => one.unitId),
        );
        setRun(submitted);
        setStage('results');
      } catch (failed) {
        setError((failed as Error).message);
        if (failed instanceof ApiError && failed.status === 409) {
          setStage('targets');
          setRevision((current) => current + 1);
        }
      } finally {
        setBusy(false);
      }
    },
    [preview, targets, template.id],
  );

  if (stage === 'results' && run) {
    const removable = run.targets.flatMap((one) =>
      one.state === 'queued' && one.commandId
        ? [{ unitId: one.unitId, commandId: one.commandId }]
        : [],
    );
    const release = async () => {
      setBusy(true);
      setError(null);
      try {
        const settled = await Promise.allSettled(
          removable.map(async ({ unitId, commandId }) => {
            try {
              return await api.post<UnitCommand>(
                `/vehicles/${unitId}/commands/${commandId}/cancel`,
              );
            } catch (failed) {
              // Another dispatcher may have claimed this one; every other exact cancellation stands.
              if (failed instanceof ApiError && failed.status === 409) return null;
              throw failed;
            }
          }),
        );
        const cancelled = settled.flatMap((one) =>
          one.status === 'fulfilled' && one.value !== null ? [one.value] : [],
        );
        // Reflect only successful cancellations, in the same run window. Each server call still
        // rechecks that its named row is queued, so a sent row is never changed by this action.
        const failed = settled.find((one) => one.status === 'rejected');
        setRun((current) => {
          if (!current) return current;
          const released = new Map(cancelled.map((one) => [one.id, one]));
          return {
            ...current,
            targets: current.targets.map((one) => {
              const after = one.commandId ? released.get(one.commandId) : undefined;
              return after
                ? { ...one, commandId: after.id, state: after.state, error: after.error }
                : one;
            }),
          };
        });
        if (failed) throw failed.reason;
        setReleasing(false);
      } catch (failed) {
        setError((failed as Error).message);
      } finally {
        setBusy(false);
      }
    };
    return (
      <>
        <Modal open onClose={onClose} title={m.commands_link_group_results()}>
          <div className="grid gap-3">
            <RunResults
              run={run}
              initiallyOpen
              failedFirst
              settled={run.targets.flatMap((one) =>
                one.commandId && one.state === 'cancelled'
                  ? [{ commandId: one.commandId, state: one.state, error: one.error }]
                  : [],
              )}
            />
            <Problem error={releasing ? null : error} />
            {removable.length > 0 ? (
              <Button variant="outline" onClick={() => setReleasing(true)} disabled={busy}>
                {m.commands_button_remove_group_queue({ count: removable.length })}
              </Button>
            ) : null}
          </div>
        </Modal>
        <Confirm
          open={releasing}
          onClose={() => setReleasing(false)}
          onConfirm={() => void release()}
          busy={busy}
          danger
          title={m.commands_dialog_remove_group_queue({ count: removable.length })}
          body={`${m.commands_dialog_remove_group_queue_body()}${error ? `\n\n${error}` : ''}`}
          verb={error ? m.common_button_try_again() : m.common_button_remove()}
        />
      </>
    );
  }
  if (stage === 'confirm' && preview) {
    return (
      <GroupConfirmation
        template={template}
        preview={preview}
        targets={targets}
        busy={busy}
        error={error}
        onBack={() => setStage('targets')}
        onSend={(removals) => void submit(removals)}
        onClose={onClose}
      />
    );
  }
  if (!preview) {
    return (
      <Modal
        open
        onClose={onClose}
        title={template.name}
        footer={
          <>
            <Button variant="ghost" onClick={onClose} data-autofocus>
              {m.common_button_cancel()}
            </Button>
            {error ? <Button onClick={retry}>{m.common_button_try_again()}</Button> : null}
          </>
        }
      >
        {error ? <Problem error={error} /> : <Skeletons n={4} />}
      </Modal>
    );
  }
  const compatible = preview.units.filter((one) => one.compatible);
  const lists = [
    {
      title: m.commands_badge_delivery_now(),
      units: preview.units.filter((one) => one.delivery === 'now'),
    },
    {
      title: m.commands_badge_delivery_queued(),
      units: preview.units.filter((one) => one.delivery === 'queued'),
    },
    {
      title: m.settings_command_term_refused(),
      units: preview.units.filter((one) => !one.compatible),
    },
  ].filter((list) => list.units.length > 0);
  return (
    <Modal
      open
      onClose={onClose}
      title={m.commands_dialog_group_choose({ count: compatible.length, group: preview.group })}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} data-autofocus>
            {m.common_button_cancel()}
          </Button>
          <Button
            variant="primary"
            disabled={selected.length === 0}
            onClick={() => setStage('confirm')}
          >
            {m.commands_dialog_group_write({ count: selected.length })}
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        <p className="text-muted-foreground">
          {m.commands_dialog_group_targets({ name: template.name, count: preview.units.length })}
        </p>
        <Problem error={error} />
        {compatible.length === 0 ? (
          <EmptyState title={m.commands_empty_group_compatible()} />
        ) : null}
        {compatible.length > 0 ? (
          <Check
            label={m.commands_button_group_all({ count: compatible.length })}
            checked={selected.length === compatible.length}
            onChange={(checked) => setSelected(checked ? compatible.map((one) => one.unitId) : [])}
          />
        ) : null}
        <p className="text-label text-muted-foreground">
          {m.commands_dialog_group_selection({ count: selected.length })}
        </p>
        <div className="grid gap-3">
          {lists.map((list) => (
            <section key={list.title} aria-label={list.title} className="grid gap-1">
              <h3 className="text-label font-medium text-muted-foreground">{list.title}</h3>
              <ul className="grid gap-1">
                {list.units.map((one) => (
                  <li key={one.unitId} className="grid gap-1 rounded-md px-2 py-1.5">
                    <Check
                      disabled={!one.compatible}
                      checked={selected.includes(one.unitId)}
                      onChange={(checked) =>
                        setSelected((before) =>
                          checked
                            ? [...before, one.unitId]
                            : before.filter((id) => id !== one.unitId),
                        )
                      }
                      label={one.unitName}
                    />
                    {one.refusal ? <Warning>{one.refusal}</Warning> : null}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </Modal>
  );
}
