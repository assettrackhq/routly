import type { CommandTemplate, CommandTemplateRun } from '@routly/contract';
import { useState } from 'react';
import type { UnitGroups, Units } from '@/api';
import { ApiError, api, say, useLoad } from '@/api';
import { Button } from '@/components/ui/button';
import { Row } from '@/components/ui/field/row';
import { Select } from '@/components/ui/field/select';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';
import { QueueWarning, removalsNamed, useQueue } from '@/screens/unit/commands/QueueWarning';
import { fitsUnit } from '@/screens/unit/commands/templates';

export function RunTemplate({
  template,
  revision,
  onClose,
  onRun,
}: {
  template: CommandTemplate;
  revision: number;
  onClose: () => void;
  onRun: (run: CommandTemplateRun) => void;
}) {
  const { data: units, error: unitError } = useLoad<Units>('/vehicles');
  const { data: groups, error: groupError } = useLoad<UnitGroups>('/unit-groups');
  const [kind, setKind] = useState<'unit' | 'group'>('unit');
  const [unitId, setUnitId] = useState('');
  const [groupId, setGroupId] = useState('');
  const [targetRevision] = useState(revision);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const members = units?.vehicles ?? [];
  const choices = groups?.groups ?? [];
  const value = kind === 'unit' ? unitId : groupId;
  const unit = kind === 'unit' ? members.find((one) => one.id === unitId) : undefined;
  const warned = unit && fitsUnit(unit, template) ? unit : undefined;
  const { queue, error: queueError, refresh } = useQueue(warned ? warned.id : null);
  const next = { name: template.command, properties: template.properties ?? {} };
  const go = async () => {
    if (warned && !queue) return;
    setBusy(true);
    setError(null);
    try {
      const run = await api.post<CommandTemplateRun>(`/commands/templates/${template.id}/run`, {
        revision: targetRevision,
        ...(kind === 'unit'
          ? { kind, unitId, expectedRemovals: queue ? removalsNamed(queue, next) : [] }
          : { kind, groupId }),
      });
      const refusal = run.targets.find((target) => target.error !== null)?.error;
      if (kind === 'unit' && refusal) {
        onRun(run);
        if (warned) refresh();
        setError(refusal);
        return;
      }
      say(m.settings_command_receipt_run());
      onRun(run);
      onClose();
    } catch (e) {
      if (warned) refresh();
      setError(e instanceof ApiError ? e.message : m.settings_command_error_run());
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={m.settings_command_dialog_run_title()}
      hint={m.settings_command_run_tip()}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {m.common_button_cancel()}
          </Button>
          <Button
            variant="primary"
            disabled={!value || busy || (warned !== undefined && queue === null)}
            onClick={go}
            aria-label={m.settings_command_button_run()}
            title={m.settings_command_button_run()}
          >
            {m.settings_command_button_run()}
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        <Problem error={unitError || groupError || error} />
        <Row label={m.settings_command_select_target()}>
          <Select value={kind} onChange={(e) => setKind(e.currentTarget.value as 'unit' | 'group')}>
            <option value="unit">{m.settings_command_select_unit()}</option>
            <option value="group">{m.settings_command_select_group()}</option>
          </Select>
        </Row>
        <Row
          label={
            kind === 'unit' ? m.settings_command_select_unit() : m.settings_command_select_group()
          }
        >
          <Select
            value={value}
            onChange={(e) =>
              kind === 'unit' ? setUnitId(e.currentTarget.value) : setGroupId(e.currentTarget.value)
            }
          >
            <option value="">{m.settings_command_select_target()}</option>
            {kind === 'unit'
              ? members.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                    {u.model ? ` (${u.model})` : ''}
                  </option>
                ))
              : choices.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
          </Select>
        </Row>
        {warned ? <QueueWarning queue={queue} error={queueError} next={next} /> : null}
      </div>
    </Modal>
  );
}
