import type { CommandTemplate, CommandTemplateRun, UnitGroups, Units } from '@routly/contract';
import { useState } from 'react';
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
  const [reconfirm, setReconfirm] = useState<string | null>(null);
  const members = units?.vehicles ?? [];
  const choices = groups?.groups ?? [];
  const value = kind === 'unit' ? unitId : groupId;
  const unit = kind === 'unit' ? members.find((one) => one.id === unitId) : undefined;
  const warned = unit && fitsUnit(unit, template) ? unit : undefined;
  // A target admitted by the server can still refuse a queue its stale cache called ineligible.
  const questioning = warned || (kind === 'unit' && reconfirm === unitId);
  const { queue, error: queueError, refresh } = useQueue(questioning ? unitId : null);
  const next = { name: template.command, properties: template.properties ?? {} };
  const go = async () => {
    if (kind === 'unit' && questioning && !queue) return;
    setBusy(true);
    setError(null);
    try {
      const run = await api.post<CommandTemplateRun>(`/commands/templates/${template.id}/run`, {
        revision: targetRevision,
        ...(kind === 'unit'
          ? { kind, unitId, expectedRemovals: queue ? removalsNamed(queue, next) : [] }
          : { kind, groupId }),
      });
      const refusal = run.targets.find((target) => target.refusal !== null)?.refusal;
      if (kind === 'unit' && refusal) {
        setReconfirm(unitId);
        refresh();
        setError(refusal);
        return;
      }
      say(m.settings_command_receipt_run());
      onRun(run);
      onClose();
    } catch (e) {
      if (kind === 'unit') refresh();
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
            aria-label={m.settings_command_button_run()}
            title={m.settings_command_button_run()}
            disabled={!value || busy || (kind === 'unit' && questioning && queue === null)}
            onClick={go}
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
            onChange={(e) => {
              setReconfirm(null);
              if (kind === 'unit') setUnitId(e.currentTarget.value);
              else setGroupId(e.currentTarget.value);
            }}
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
        {questioning ? <QueueWarning queue={queue} error={queueError} next={next} /> : null}
      </div>
    </Modal>
  );
}
