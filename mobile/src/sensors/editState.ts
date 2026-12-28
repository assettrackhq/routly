import { useEffect, useRef, useState } from 'react';
import type { SensorDef } from '@/api/schema';

export type EditSession = { unitId: string; sensorId: string; epoch: number };
export type CalibrationSave = EditSession & { read: number; write: number };
type Override = { sensor: SensorDef; unitId: string; write: number; read: number };

export function useSensorEdits(id: string, read: number, withdrawn: boolean) {
  const edits = useRef(0);
  const writes = useRef(0);
  const [editing, setEditing] = useState<EditSession | null>(null);
  const [updated, setUpdated] = useState<Record<string, Override>>({});
  const unit = useRef(id);
  const accepted = useRef<Record<string, { unitId: string; write: number }>>({});
  const blocked = useRef(0);
  if (unit.current !== id) {
    unit.current = id;
    blocked.current = writes.current;
  }
  if (withdrawn) blocked.current = writes.current;

  // Never render another unit's editor or override while the keyed readers reset in their effects.
  useEffect(() => {
    setEditing((held) => (held?.unitId === id ? held : null));
    setUpdated({});
  }, [id]);
  useEffect(() => {
    if (withdrawn) {
      setEditing(null);
      setUpdated({});
    }
  }, [withdrawn]);
  useEffect(() => {
    if (!read) return;
    setUpdated((held) => {
      const remaining = Object.fromEntries(
        Object.entries(held).filter(([, saved]) => saved.read >= read),
      );
      return Object.keys(remaining).length === Object.keys(held).length ? held : remaining;
    });
  }, [read]);

  return {
    editing: editing?.unitId === id ? editing : null,
    sensors: (sensors: readonly SensorDef[], unitId: string) =>
      sensors.map((sensor) => {
        const saved = updated[sensor.id];
        return saved?.unitId === unitId ? saved.sensor : sensor;
      }),
    edit: (sensorId: string) => setEditing({ unitId: id, sensorId, epoch: ++edits.current }),
    cancel: () => setEditing((held) => (held?.epoch === edits.current ? null : held)),
    onSaving: () => ++writes.current,
    onSaved: (save: CalibrationSave, answer: SensorDef) => {
      if (save.unitId !== id || save.write <= blocked.current) return;
      // A read retirement forgets the preview, never the write sequence already accepted.
      if ((accepted.current[answer.id]?.write ?? -1) >= save.write) return;
      accepted.current[answer.id] = { unitId: save.unitId, write: save.write };
      setUpdated((held) => {
        const previous = held[answer.id];
        return previous && previous.write > save.write
          ? held
          : {
              ...held,
              [answer.id]: {
                sensor: answer,
                unitId: save.unitId,
                write: save.write,
                read: save.read,
              },
            };
      });
      setEditing((held) =>
        held?.epoch === save.epoch && held.sensorId === save.sensorId ? null : held,
      );
    },
  };
}
