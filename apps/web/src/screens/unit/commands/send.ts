import { api, type Unit, useSend } from '@/api';
import { m } from '@/paraglide/messages.js';

export const commandsPath = (unitId: string) => `/vehicles/${unitId}/commands`;

/** Takes a queued command out; `done` asks the history again. */
export function useRemoval(unit: Unit, done: () => void) {
  const { send, busy, error } = useSend();
  return {
    busy,
    error,
    remove: async (id: string) => {
      await send(
        () => api.post(`${commandsPath(unit.id)}/${id}/cancel`),
        m.commands_receipt_removed(),
      );
      // A refusal means the row moved on since it was read, so the history is asked either way.
      done();
    },
  };
}
