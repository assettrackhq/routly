import { useEffect, useState } from 'react';
import { useSend } from '@/api/hooks';
import type { Reach } from '@/api/schema';

/** A connected native Standard unit answers one camera probe; a saved Standard never does. */
export function useNativeReach(id: string, standard: boolean, connected: boolean) {
  const { send: ask } = useSend('post', '/v1/vehicles/{id}/reach');
  const [reach, setReach] = useState<Reach | null>(null);
  useEffect(() => {
    setReach(null);
    if (!connected || !standard) return;
    let live = true;
    void ask({ params: { id } }).then((r) => live && setReach(r));
    return () => {
      live = false;
    };
  }, [id, connected, ask, standard]);
  return reach;
}
