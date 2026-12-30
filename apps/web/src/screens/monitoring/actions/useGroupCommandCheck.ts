// The check before a template goes to a group: read as the question opens and again while it is
// open, so Send turns off when the server stops answering and back on when it answers again.
import type { CommandTemplateCheck, GroupCommandTemplate } from '@routly/contract';
import { useEffect, useRef, useState } from 'react';
import { ApiError, api } from '@/api';
import { pollWhileVisible } from '@/api/poll';
import { POLL_MS } from '@/api/rhythm';
import { readable } from './GroupCommandText';

export function useGroupCommandCheck({
  group,
  template,
  active,
  onStale,
}: {
  group: { id: string };
  template: Omit<GroupCommandTemplate, 'canTake'>;
  /** True while the question is asked: until a run is known, a lost answer included. */
  active: boolean;
  /** A 409 means the menu's templates or counts may be old; read them again. */
  onStale?: () => void;
}) {
  const [check, setCheck] = useState<CommandTemplateCheck | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const stale = useRef(onStale);
  stale.current = onStale;

  useEffect(() => {
    if (!active) return;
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
          ...(template.selection ? { selection: template.selection } : {}),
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
            setCheckError(
              readable(failed.message, failed instanceof ApiError ? failed.code : undefined),
            );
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
  }, [active, template.id, template.revision, template.selection, group.id]);

  return { check, checkError };
}
