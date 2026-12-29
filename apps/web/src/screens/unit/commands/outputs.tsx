// Switching an output can stop a vehicle, so the dialog makes the person type the unit's name and
// says out loud when the vehicle is moving or will get the order later.
import { type ReactNode, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Row } from '@/components/ui/field/row';
import { Input } from '@/components/ui/field/text';
import { Modal } from '@/components/ui/modal';
import { Problem, Warning } from '@/components/ui/notice';
import { speed } from '@/format';
import { m } from '@/paraglide/messages.js';

/** Asks for the unit's name before an output switches. */
export function OutputDialog({
  name,
  connected,
  movingSpeed,
  index,
  on,
  busy,
  ready,
  error,
  onSend,
  onClose,
  children,
}: {
  name: string;
  /** False for an offline unit, which gets the order when it connects. */
  connected: boolean;
  /** The unit's current speed; a moving vehicle gets a warning. */
  movingSpeed: number;
  index: number;
  on: boolean;
  busy: boolean;
  /** False until what the question has to say is known. */
  ready: boolean;
  error: string | null;
  onSend: () => void;
  onClose: () => void;
  /** What else to know first, such as what a full queue drops. */
  children?: ReactNode;
}) {
  const [typed, setTyped] = useState('');
  const named = typed.trim() === name.trim();
  const moving = movingSpeed > 0;
  const say = { index: String(index), name };

  return (
    <Modal
      open
      onClose={onClose}
      title={on ? m.commands_dialog_output_on(say) : m.commands_dialog_output_off(say)}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} data-autofocus>
            {m.common_button_cancel()}
          </Button>
          <Button variant="danger" disabled={!named || busy || !ready} onClick={onSend}>
            {busy
              ? m.common_badge_working()
              : connected
                ? m.commands_button_send()
                : m.commands_button_queue()}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-body text-muted-foreground">{m.commands_dialog_output_body()}</p>
        {moving || !connected ? (
          <Warning>
            {moving
              ? m.commands_dialog_moving({ name, speed: speed(movingSpeed) })
              : m.commands_dialog_offline({ name })}
          </Warning>
        ) : null}
        {children}
        <Row label={m.commands_field_type_name({ name })}>
          <Input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && named && !busy && ready) onSend();
            }}
          />
        </Row>
        <Problem error={error} />
      </div>
    </Modal>
  );
}
